import {
  execCommand,
  spawnProcess,
  terminateProcess,
} from "@getpaseo/plugin/server";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { homedir } from "node:os";
import path from "node:path";
import type {
  RemotePreviewSettingsValues,
  TunnelInfo,
  TunnelProvider,
} from "../shared/contracts";
import { DEFAULT_REMOTE_PREVIEW_SETTINGS } from "../shared/contracts";
import {
  getMimeTypeForPath,
  normalizeInputFilePath,
  parseCloudflaredTunnelUrl,
  parseTailscaleServePorts,
  pickFreeServePort,
} from "../shared/preview-logic";

export interface StaticServerHandle {
  url: string;
  port: number;
  rootDir: string;
  close(): Promise<void>;
}

export interface StartTunnelInput {
  kind: "port" | "folder";
  target: string;
  workspacePath?: string;
}

export interface StartTunnelResult {
  ok: boolean;
  tunnel: TunnelInfo | null;
  error: string | null;
}

export interface StopTunnelResult {
  ok: boolean;
  error: string | null;
}

interface LocalTarget {
  host: string;
  port: number;
}

interface StartedTunnel {
  provider: TunnelProvider;
  url: string;
  isPrivate: boolean;
  child: ChildProcessWithoutNullStreams;
  servePort?: number;
  cleanupExtra?: () => Promise<void>;
}

interface ManagedTunnel {
  info: TunnelInfo;
  child: ChildProcessWithoutNullStreams;
  servePort?: number;
  cleanupExtra?: () => Promise<void>;
  staticServer: StaticServerHandle | null;
  stopped: boolean;
  exitListener: (() => void) | null;
}

const TAILSCALE_TIMEOUT_MS = 15_000;
const CLOUDFLARED_TIMEOUT_MS = 20_000;
const MAX_OUTPUT_CHARS = 16_384;

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}

function formatExecFailure(error: unknown, binary: string): string {
  if (error instanceof Error) {
    const withStderr = error as Error & { stderr?: string; code?: string };
    const detail =
      typeof withStderr.stderr === "string" && withStderr.stderr.trim()
        ? withStderr.stderr.trim()
        : error.message;
    return `${binary}: ${detail.slice(0, 300)}`;
  }
  return `${binary}: ${String(error)}`;
}

function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function parsePortTarget(raw: string): LocalTarget {
  const value = (raw ?? "").trim();
  if (!value) throw new Error("Enter a port or localhost URL.");
  if (/^\d{1,5}$/.test(value)) {
    const port = Number(value);
    if (!isValidPort(port)) {
      throw new Error("Port must be between 1 and 65535.");
    }
    return { host: "localhost", port };
  }
  let candidate = value;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    if (/^(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(candidate)) {
      candidate = `http://${candidate}`;
    }
  }
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error("Enter a port number or a localhost URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only localhost HTTP URLs are supported.");
  }
  const host = url.hostname.toLowerCase();
  if (host !== "localhost" && host !== "127.0.0.1") {
    throw new Error("Only localhost or 127.0.0.1 targets are supported.");
  }
  const port = url.port
    ? Number(url.port)
    : url.protocol === "https:"
      ? 443
      : 80;
  if (!isValidPort(port)) {
    throw new Error("Port must be between 1 and 65535.");
  }
  return { host, port };
}

function isInsideRoot(root: string, candidate: string): boolean {
  if (candidate === root) return true;
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  return candidate.startsWith(prefix);
}

function sendText(
  response: ServerResponse,
  statusCode: number,
  message: string,
): void {
  response.statusCode = statusCode;
  response.setHeader("Content-Type", "text/plain; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.end(message);
}

function handleStaticRequest(
  request: IncomingMessage,
  response: ServerResponse,
  rootDir: string,
): void {
  void (async () => {
    const method = (request.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      response.setHeader("Allow", "GET, HEAD");
      sendText(response, 405, "Method Not Allowed");
      return;
    }
    const rawUrl = request.url ?? "/";
    const rawPath = rawUrl.split("?")[0] ?? "/";
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(rawPath);
    } catch {
      sendText(response, 400, "Bad Request");
      return;
    }
    if (decodedPath.includes("\0")) {
      sendText(response, 400, "Bad Request");
      return;
    }
    const relative = decodedPath.replace(/^\/+/, "");
    let resolved = path.resolve(rootDir, relative);
    if (!isInsideRoot(rootDir, resolved)) {
      sendText(response, 403, "Forbidden");
      return;
    }
    let stats;
    try {
      stats = await fs.stat(resolved);
    } catch {
      sendText(response, 404, "Not Found");
      return;
    }
    if (stats.isDirectory()) {
      resolved = path.resolve(resolved, "index.html");
      if (!isInsideRoot(rootDir, resolved)) {
        sendText(response, 403, "Forbidden");
        return;
      }
      try {
        stats = await fs.stat(resolved);
      } catch {
        sendText(response, 404, "Not Found");
        return;
      }
    }
    if (!stats.isFile()) {
      sendText(response, 404, "Not Found");
      return;
    }
    let realPath: string;
    try {
      realPath = await fs.realpath(resolved);
    } catch {
      sendText(response, 404, "Not Found");
      return;
    }
    if (!isInsideRoot(rootDir, realPath)) {
      sendText(response, 403, "Forbidden");
      return;
    }
    response.statusCode = 200;
    response.setHeader("Content-Type", getMimeTypeForPath(realPath));
    response.setHeader("Content-Length", String(stats.size));
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (method === "HEAD") {
      response.end();
      return;
    }
    const stream = createReadStream(realPath);
    stream.on("error", () => {
      if (!response.headersSent) {
        sendText(response, 500, "Internal Server Error");
      } else {
        response.destroy();
      }
    });
    stream.pipe(response);
  })().catch(() => {
    if (!response.headersSent) {
      sendText(response, 500, "Internal Server Error");
    } else {
      response.destroy();
    }
  });
}

export async function startStaticServer(
  folderPath: string,
): Promise<StaticServerHandle> {
  const resolved = path.resolve(folderPath);
  let stats;
  try {
    stats = await fs.stat(resolved);
  } catch {
    throw new Error("Folder not found.");
  }
  if (!stats.isDirectory()) throw new Error("Path is not a folder.");
  const rootDir = await fs.realpath(resolved);

  const server: Server = createServer((request, response) => {
    handleStaticRequest(request, response, rootDir);
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(0, "127.0.0.1");
  });

  const address = server.address();
  if (!address || typeof address === "string" || !isValidPort(address.port)) {
    server.close();
    throw new Error("Could not determine the local static server port.");
  }
  const port = address.port;
  let closed = false;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    rootDir,
    close: async () => {
      if (closed) return;
      closed = true;
      server.closeIdleConnections?.();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => {
        try {
          server.close(() => resolve());
        } catch {
          resolve();
        }
      });
    },
  };
}

export class TunnelManager {
  private settings: RemotePreviewSettingsValues = {
    ...DEFAULT_REMOTE_PREVIEW_SETTINGS,
  };
  private readonly tunnels = new Map<string, ManagedTunnel>();
  private readonly activeStarts = new Set<Promise<StartTunnelResult>>();
  private readonly abortController = new AbortController();
  private disposed = false;

  setSettings(settings: RemotePreviewSettingsValues): void {
    this.settings = settings;
  }

  getStatus(): TunnelInfo[] {
    return [...this.tunnels.values()].map((entry) => ({ ...entry.info }));
  }

  private providerOrder(): TunnelProvider[] {
    const preferred = this.settings.preferredTunnelProvider;
    if (preferred === "tailscale-serve") {
      return ["tailscale-serve", "cloudflared"];
    }
    if (preferred === "cloudflared") {
      return ["cloudflared", "tailscale-serve"];
    }
    return ["tailscale-serve", "cloudflared"];
  }

  private async waitForTailscaleReady(
    binary: string,
    child: ChildProcessWithoutNullStreams,
    dnsName: string,
    servePort: number,
    signal: AbortSignal,
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let output = "";
      let settled = false;
      let pollTimer: ReturnType<typeof setInterval> | null = null;

      const onAbort = () => {
        finish(new Error("Tunnel start was canceled."));
      };

      const cleanup = () => {
        clearTimeout(timeoutTimer);
        if (pollTimer) clearInterval(pollTimer);
        pollTimer = null;
        signal.removeEventListener("abort", onAbort);
        child.stdout.off("data", onData);
        child.stderr.off("data", onData);
        child.off("error", onError);
        child.off("exit", onExit);
      };

      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) {
          reject(error);
          return;
        }
        child.stdout.resume();
        child.stderr.resume();
        resolve();
      };

      const checkOutput = (): boolean => {
        const lower = output.toLowerCase();
        const dnsLower = dnsName.toLowerCase();
        if (
          lower.includes(`https://${dnsLower}`) ||
          lower.includes("available within your tailnet")
        ) {
          finish();
          return true;
        }
        return false;
      };

      const onData = (chunk: Buffer | string) => {
        output += String(chunk);
        if (output.length > MAX_OUTPUT_CHARS) {
          output = output.slice(-MAX_OUTPUT_CHARS);
        }
        checkOutput();
      };

      const onError = (error: Error) => {
        finish(
          new Error(`Failed to start Tailscale Serve: ${error.message}`),
        );
      };

      const onExit = (
        code: number | null,
        signal: NodeJS.Signals | null,
      ) => {
        if (settled) return;
        const detail = output.trim() ? `: ${output.trim().slice(0, 300)}` : "";
        const status =
          code !== null
            ? `code ${code}`
            : signal
              ? `signal ${signal}`
              : "unknown status";
        finish(
          new Error(
            `Tailscale Serve exited before it was ready (${status})${detail}`,
          ),
        );
      };

      const timeoutTimer = setTimeout(() => {
        finish(
          new Error(
            `Timed out waiting for Tailscale Serve on port ${servePort}.`,
          ),
        );
      }, TAILSCALE_TIMEOUT_MS);

      signal.addEventListener("abort", onAbort, { once: true });
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      child.once("error", onError);
      child.once("exit", onExit);

      pollTimer = setInterval(() => {
        if (settled) return;
        void execCommand(binary, ["serve", "status", "--json"], {
          timeout: 3000,
        })
          .then((result) => {
            if (settled) return;
            const ports = parseTailscaleServePorts(result.stdout);
            if (ports.includes(servePort)) finish();
          })
          .catch(() => {});
      }, 500);

      if (signal.aborted) {
        onAbort();
        return;
      }
      checkOutput();
    });
  }

  private async startTailscaleServe(
    target: LocalTarget,
  ): Promise<StartedTunnel> {
    const binary = this.settings.tailscaleBinaryPath.trim() || "tailscale";
    let statusRaw: string;
    try {
      const result = await execCommand(binary, ["status", "--json"], {
        timeout: 8000,
      });
      statusRaw = result.stdout;
    } catch (error) {
      throw new Error(
        `Tailscale is not available (${formatExecFailure(error, binary)}).`,
      );
    }
    let status: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(statusRaw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("invalid status");
      }
      status = parsed as Record<string, unknown>;
    } catch {
      throw new Error("Could not read Tailscale status.");
    }
    const backendState =
      typeof status.BackendState === "string"
        ? status.BackendState
        : "unknown";
    if (backendState !== "Running") {
      throw new Error(`Tailscale is not running (state: ${backendState}).`);
    }
    const self =
      status.Self && typeof status.Self === "object"
        ? (status.Self as Record<string, unknown>)
        : null;
    const rawDnsName =
      self && typeof self.DNSName === "string" ? self.DNSName.trim() : "";
    if (!rawDnsName) {
      throw new Error("Tailscale MagicDNS name is unavailable.");
    }
    const dnsName = rawDnsName.replace(/\.$/, "");

    let occupiedPorts: number[] = [];
    try {
      const serveStatus = await execCommand(
        binary,
        ["serve", "status", "--json"],
        { timeout: 8000 },
      );
      occupiedPorts = parseTailscaleServePorts(serveStatus.stdout);
    } catch {
      occupiedPorts = [];
    }
    const servePort = pickFreeServePort(occupiedPorts);
    if (servePort === null) {
      throw new Error("No free Tailscale Serve HTTPS port is available.");
    }

    const child = spawnProcess(
      binary,
      [
        "serve",
        `--https=${servePort}`,
        `http://${target.host}:${target.port}`,
      ],
      { shell: false, stdio: "pipe" },
    );
    try {
      await this.waitForTailscaleReady(
        binary,
        child,
        dnsName,
        servePort,
        this.abortController.signal,
      );
    } catch (error) {
      await terminateProcess(child).catch(() => {});
      throw error;
    }
    return {
      provider: "tailscale-serve",
      url: `https://${dnsName}:${servePort}`,
      isPrivate: true,
      child,
      servePort,
      cleanupExtra: async () => {
        try {
          await execCommand(
            binary,
            ["serve", `--https=${servePort}`, "off"],
            { timeout: 5000 },
          );
        } catch {
          // Best-effort cleanup of the Tailscale Serve configuration.
        }
      },
    };
  }

  private waitForCloudflaredUrl(
    child: ChildProcessWithoutNullStreams,
    signal: AbortSignal,
  ): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      let output = "";
      let settled = false;

      const onAbort = () => {
        finish(new Error("Tunnel start was canceled."));
      };

      const cleanup = () => {
        clearTimeout(timeoutTimer);
        signal.removeEventListener("abort", onAbort);
        child.stdout.off("data", onData);
        child.stderr.off("data", onData);
        child.off("error", onError);
        child.off("exit", onExit);
      };

      const finish = (error: Error | null, url?: string) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) {
          reject(error);
          return;
        }
        child.stdout.resume();
        child.stderr.resume();
        resolve(url ?? "");
      };

      const onData = (chunk: Buffer | string) => {
        output += String(chunk);
        if (output.length > MAX_OUTPUT_CHARS) {
          output = output.slice(-MAX_OUTPUT_CHARS);
        }
        const url = parseCloudflaredTunnelUrl(output);
        if (url) finish(null, url);
      };

      const onError = (error: Error) => {
        finish(new Error(`Failed to start cloudflared: ${error.message}`));
      };

      const onExit = (
        code: number | null,
        signal: NodeJS.Signals | null,
      ) => {
        const detail = output.trim() ? `: ${output.trim().slice(0, 300)}` : "";
        const status =
          code !== null
            ? `code ${code}`
            : signal
              ? `signal ${signal}`
              : "unknown status";
        finish(
          new Error(
            `cloudflared exited before it was ready (${status})${detail}`,
          ),
        );
      };

      const timeoutTimer = setTimeout(() => {
        finish(
          new Error("Timed out waiting for a Cloudflare Quick Tunnel URL."),
        );
      }, CLOUDFLARED_TIMEOUT_MS);

      signal.addEventListener("abort", onAbort, { once: true });
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      child.once("error", onError);
      child.once("exit", onExit);
      if (signal.aborted) onAbort();
    });
  }

  private async startCloudflared(target: LocalTarget): Promise<StartedTunnel> {
    const binary = this.settings.cloudflaredBinaryPath.trim() || "cloudflared";
    try {
      await execCommand(binary, ["--version"], { timeout: 6000 });
    } catch (error) {
      throw new Error(
        `cloudflared is not available (${formatExecFailure(error, binary)}).`,
      );
    }
    const child = spawnProcess(
      binary,
      [
        "tunnel",
        "--url",
        `http://${target.host}:${target.port}`,
        "--no-autoupdate",
      ],
      { shell: false, stdio: "pipe" },
    );
    try {
      const url = await this.waitForCloudflaredUrl(
        child,
        this.abortController.signal,
      );
      if (!url) throw new Error("cloudflared did not report a tunnel URL.");
      return {
        provider: "cloudflared",
        url,
        isPrivate: false,
        child,
      };
    } catch (error) {
      await terminateProcess(child).catch(() => {});
      throw error;
    }
  }

  private attachExitCleanup(entry: ManagedTunnel): void {
    if (entry.child.exitCode !== null || entry.child.signalCode !== null) {
      void this.cleanupExited(entry);
      return;
    }
    const listener = () => {
      void this.cleanupExited(entry);
    };
    entry.exitListener = listener;
    entry.child.once("exit", listener);
  }

  private async cleanupExited(entry: ManagedTunnel): Promise<void> {
    if (entry.stopped) return;
    entry.stopped = true;
    if (this.tunnels.get(entry.info.id) === entry) {
      this.tunnels.delete(entry.info.id);
    }
    try {
      await entry.cleanupExtra?.();
    } catch {
      // Ignore cleanup failures after an unexpected exit.
    }
    try {
      await entry.staticServer?.close();
    } catch {
      // Ignore static server close failures.
    }
  }

  startTunnel(input: StartTunnelInput): Promise<StartTunnelResult> {
    if (this.disposed) {
      return Promise.resolve({
        ok: false,
        tunnel: null,
        error: "Tunnel manager is shutting down.",
      });
    }
    const promise = this.startTunnelInternal(input);
    this.activeStarts.add(promise);
    void promise.then(
      () => this.activeStarts.delete(promise),
      () => this.activeStarts.delete(promise),
    );
    return promise;
  }

  private async startTunnelInternal(
    input: StartTunnelInput,
  ): Promise<StartTunnelResult> {
    let staticServer: StaticServerHandle | null = null;
    try {
      let target: LocalTarget;
      let folderPath: string | null = null;
      if (input.kind === "folder") {
        const resolved = normalizeInputFilePath(
          input.target,
          homedir(),
          input.workspacePath,
        );
        if (!resolved) {
          return { ok: false, tunnel: null, error: "Enter a folder path." };
        }
        let stats;
        try {
          stats = await fs.stat(resolved);
        } catch {
          return { ok: false, tunnel: null, error: "Folder not found." };
        }
        if (!stats.isDirectory()) {
          return { ok: false, tunnel: null, error: "Path is not a folder." };
        }
        staticServer = await startStaticServer(resolved);
        folderPath = staticServer.rootDir;
        target = { host: "127.0.0.1", port: staticServer.port };
      } else {
        target = parsePortTarget(input.target);
      }

      const failures: string[] = [];
      for (const provider of this.providerOrder()) {
        if (this.disposed) {
          throw new Error("Tunnel manager is shutting down.");
        }
        try {
          const started =
            provider === "tailscale-serve"
              ? await this.startTailscaleServe(target)
              : await this.startCloudflared(target);
          if (this.disposed) {
            await terminateProcess(started.child).catch(() => {});
            await started.cleanupExtra?.().catch(() => {});
            throw new Error("Tunnel manager is shutting down.");
          }
          const localUrl = `http://${target.host}:${target.port}`;
          const info: TunnelInfo = {
            id: randomUUID(),
            provider: started.provider,
            kind: input.kind,
            url: started.url,
            localUrl,
            localPort: target.port,
            isPrivate: started.isPrivate,
            targetLabel:
              input.kind === "folder" ? folderPath ?? input.target : input.target,
            folderPath,
            createdAt: new Date().toISOString(),
          };
          const entry: ManagedTunnel = {
            info,
            child: started.child,
            servePort: started.servePort,
            cleanupExtra: started.cleanupExtra,
            staticServer,
            stopped: false,
            exitListener: null,
          };
          staticServer = null;
          this.tunnels.set(info.id, entry);
          this.attachExitCleanup(entry);
          return { ok: true, tunnel: info, error: null };
        } catch (error) {
          failures.push(
            `${providerLabel(provider)}: ${errorMessage(error)}`,
          );
        }
      }
      return {
        ok: false,
        tunnel: null,
        error: failures.join(" · ") || "No tunnel provider is available.",
      };
    } catch (error) {
      return { ok: false, tunnel: null, error: errorMessage(error) };
    } finally {
      if (staticServer) {
        try {
          await staticServer.close();
        } catch {
          // Ignore close failures.
        }
      }
    }
  }

  async stopTunnel(id: string): Promise<StopTunnelResult> {
    const entry = this.tunnels.get(id);
    if (!entry) {
      return { ok: false, error: "Tunnel not found." };
    }
    entry.stopped = true;
    this.tunnels.delete(id);
    if (entry.exitListener) {
      entry.child.off("exit", entry.exitListener);
      entry.exitListener = null;
    }
    try {
      await terminateProcess(entry.child);
    } catch {
      // The child may already be gone.
    }
    try {
      await entry.cleanupExtra?.();
    } catch {
      // Ignore cleanup failures.
    }
    try {
      await entry.staticServer?.close();
    } catch {
      // Ignore static server close failures.
    }
    return { ok: true, error: null };
  }

  async disposeAll(): Promise<void> {
    this.disposed = true;
    this.abortController.abort();
    const pending = [...this.activeStarts];
    if (pending.length > 0) {
      await Promise.allSettled(pending);
    }
    const entries = [...this.tunnels.values()];
    this.tunnels.clear();
    await Promise.allSettled(
      entries.map(async (entry) => {
        if (entry.stopped) {
          try {
            await entry.staticServer?.close();
          } catch {
            // Ignore close failures.
          }
          return;
        }
        entry.stopped = true;
        if (entry.exitListener) {
          entry.child.off("exit", entry.exitListener);
          entry.exitListener = null;
        }
        try {
          await terminateProcess(entry.child);
        } catch {
          // The child may already be gone.
        }
        try {
          await entry.cleanupExtra?.();
        } catch {
          // Ignore cleanup failures.
        }
        try {
          await entry.staticServer?.close();
        } catch {
          // Ignore close failures.
        }
      }),
    );
  }
}

function providerLabel(provider: TunnelProvider): string {
  return provider === "tailscale-serve" ? "Tailscale Serve" : "Cloudflare Quick Tunnel";
}
