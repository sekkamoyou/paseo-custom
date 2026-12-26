import { describe, expect, test } from "bun:test";
import { request } from "node:http";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  TunnelManager,
  startStaticServer,
} from "../server/tunnel-manager";
import { DEFAULT_REMOTE_PREVIEW_SETTINGS } from "../shared/contracts";

function httpRequest(
  baseUrl: string,
  requestPath: string,
  method = "GET",
): Promise<{ status: number; body: string; contentType: string | undefined }> {
  const parsed = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: requestPath,
        method,
      },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          body += chunk;
        });
        response.on("end", () => {
          resolve({
            status: response.statusCode ?? 0,
            body,
            contentType: response.headers["content-type"],
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

async function withTempRoot(
  files: Record<string, string | Uint8Array>,
  run: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), "remote-preview-static-"));
  try {
    for (const [relativePath, content] of Object.entries(files)) {
      const fullPath = path.join(dir, relativePath);
      await mkdir(path.dirname(fullPath), { recursive: true });
      await writeFile(fullPath, content);
    }
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("startStaticServer", () => {
  test("serves folder files with MIME types and index.html", async () => {
    await withTempRoot(
      {
        "site/index.html": "<h1>Home</h1>",
        "site/sub/page.html": "<h1>Page</h1>",
        "site/logo.png": Buffer.from([137, 80, 78, 71]),
      },
      async (dir) => {
        const server = await startStaticServer(path.join(dir, "site"));
        try {
          expect(server.url.startsWith("http://127.0.0.1:")).toBe(true);
          expect(server.rootDir).toBe(await realpath(path.join(dir, "site")));

          const index = await httpRequest(server.url, "/");
          expect(index.status).toBe(200);
          expect(index.contentType).toBe("text/html");
          expect(index.body).toBe("<h1>Home</h1>");

          const page = await httpRequest(server.url, "/sub/page.html");
          expect(page.status).toBe(200);
          expect(page.body).toBe("<h1>Page</h1>");

          const logo = await httpRequest(server.url, "/logo.png");
          expect(logo.status).toBe(200);
          expect(logo.contentType).toBe("image/png");

          const missing = await httpRequest(server.url, "/missing.html");
          expect(missing.status).toBe(404);
        } finally {
          await server.close();
        }
      },
    );
  });

  test("blocks path traversal attempts and disallowed methods", async () => {
    await withTempRoot(
      {
        "root/index.html": "inside",
        "secret.txt": "outside-secret",
      },
      async (dir) => {
        const server = await startStaticServer(path.join(dir, "root"));
        try {
          for (const attempt of [
            "/../secret.txt",
            "/%2e%2e/secret.txt",
            "/..%2fsecret.txt",
            "/%2e%2e%2fsecret.txt",
            "/sub/../../secret.txt",
          ]) {
            const response = await httpRequest(server.url, attempt);
            expect({ attempt, blocked: [403, 404].includes(response.status) }).toEqual({
              attempt,
              blocked: true,
            });
            expect(response.body).not.toContain("outside-secret");
          }

          const post = await httpRequest(server.url, "/", "POST");
          expect(post.status).toBe(405);

          const head = await httpRequest(server.url, "/", "HEAD");
          expect(head.status).toBe(200);
          expect(head.body).toBe("");
        } finally {
          await server.close();
        }
      },
    );
  });

  test("rejects missing and non-folder paths", async () => {
    await withTempRoot({ "root/file.txt": "x" }, async (dir) => {
      await expect(
        startStaticServer(path.join(dir, "missing")),
      ).rejects.toThrow();
      await expect(
        startStaticServer(path.join(dir, "root/file.txt")),
      ).rejects.toThrow();
    });
  });
});

describe("TunnelManager", () => {
  test("starts empty, validates input, and stops gracefully", async () => {
    const manager = new TunnelManager();
    expect(manager.getStatus()).toEqual([]);
    expect(await manager.stopTunnel("missing")).toEqual({
      ok: false,
      error: "Tunnel not found.",
    });
    expect(
      await manager.startTunnel({ kind: "port", target: "not a port" }),
    ).toMatchObject({ ok: false, tunnel: null });
    expect(
      await manager.startTunnel({ kind: "folder", target: "/definitely/missing/folder" }),
    ).toEqual({ ok: false, tunnel: null, error: "Folder not found." });
    await manager.disposeAll();
    expect(manager.getStatus()).toEqual([]);
    expect(
      await manager.startTunnel({ kind: "port", target: "3000" }),
    ).toEqual({
      ok: false,
      tunnel: null,
      error: "Tunnel manager is shutting down.",
    });
  });

  test("starts Tailscale Serve on the first free port and stops it", async () => {
    await withTempRoot({}, async (dir) => {
      const logPath = path.join(dir, "tailscale.log");
      const scriptPath = path.join(dir, "fake-tailscale");
      await writeFile(
        scriptPath,
        `#!/bin/sh
echo "$@" >> "${logPath}"
case "$1" in
  status)
    echo '{"BackendState":"Running","Self":{"DNSName":"testbox.tailnet.ts.net."}}'
    exit 0
    ;;
  serve)
    if [ "$2" = "status" ]; then
      echo '{"TCP":{"8443":{"HTTPS":true}},"Web":{"testbox.tailnet.ts.net:8443":{}}}'
      exit 0
    fi
    if [ "$3" = "off" ]; then
      exit 0
    fi
    port=$(printf '%s' "$2" | sed 's/--https=//')
    echo "Available within your tailnet: https://testbox.tailnet.ts.net:$port/"
    exec sleep 60
    ;;
esac
exit 1
`,
      );
      await chmod(scriptPath, 0o755);

      const manager = new TunnelManager();
      manager.setSettings({
        ...DEFAULT_REMOTE_PREVIEW_SETTINGS,
        preferredTunnelProvider: "tailscale-serve",
        tailscaleBinaryPath: scriptPath,
      });
      try {
        const result = await manager.startTunnel({
          kind: "port",
          target: "http://localhost:3000/view",
        });
        expect(result.ok).toBe(true);
        expect(result.error).toBeNull();
        expect(result.tunnel).toMatchObject({
          provider: "tailscale-serve",
          kind: "port",
          url: "https://testbox.tailnet.ts.net:8444",
          localUrl: "http://localhost:3000",
          localPort: 3000,
          isPrivate: true,
          targetLabel: "http://localhost:3000/view",
          folderPath: null,
        });
        expect(manager.getStatus()).toHaveLength(1);
        const id = result.tunnel?.id ?? "";
        expect(id.length).toBeGreaterThan(0);

        const log = await readFile(logPath, "utf8");
        expect(log).toContain("status --json");
        expect(log).toContain("serve status --json");
        expect(log).toContain(
          "serve --https=8444 http://localhost:3000",
        );

        expect(await manager.stopTunnel(id)).toEqual({
          ok: true,
          error: null,
        });
        expect(manager.getStatus()).toEqual([]);
        const stopLog = await readFile(logPath, "utf8");
        expect(stopLog).toContain("serve --https=8444 off");
      } finally {
        await manager.disposeAll();
      }
    });
  });

  test("starts Cloudflare Quick Tunnel, exposes a static folder, and cleans up", async () => {
    await withTempRoot(
      {
        "site/index.html": "<h1>Static folder</h1>",
      },
      async (dir) => {
        const logPath = path.join(dir, "cloudflared.log");
        const pidPath = path.join(dir, "cloudflared.pid");
        const scriptPath = path.join(dir, "fake-cloudflared");
        await writeFile(
          scriptPath,
          `#!/bin/sh
echo "$@" >> "${logPath}"
if [ "$1" = "--version" ]; then
  echo "cloudflared version 2026.1.0"
  exit 0
fi
if [ "$1" = "tunnel" ]; then
  echo $$ > "${pidPath}"
  echo "INF Requesting new quick Tunnel on trycloudflare.com..."
  echo "INF | https://api.trycloudflare.com |"
  echo "INF | https://demo-words-42.trycloudflare.com |"
  exec sleep 60
fi
exit 1
`,
        );
        await chmod(scriptPath, 0o755);

        const manager = new TunnelManager();
        manager.setSettings({
          ...DEFAULT_REMOTE_PREVIEW_SETTINGS,
          preferredTunnelProvider: "cloudflared",
          cloudflaredBinaryPath: scriptPath,
        });
        try {
          const result = await manager.startTunnel({
            kind: "folder",
            target: "./site",
            workspacePath: dir,
          });
          expect(result.ok).toBe(true);
          expect(result.error).toBeNull();
          const realSite = await realpath(path.join(dir, "site"));
          expect(result.tunnel).toMatchObject({
            provider: "cloudflared",
            kind: "folder",
            url: "https://demo-words-42.trycloudflare.com",
            isPrivate: false,
            folderPath: realSite,
          });
          const tunnel = result.tunnel!;
          expect(tunnel.localUrl.startsWith("http://127.0.0.1:")).toBe(true);
          expect(tunnel.targetLabel).toBe(realSite);

          const log = await readFile(logPath, "utf8");
          expect(log).toContain("--version");
          expect(log).toContain(
            `tunnel --url http://127.0.0.1:${tunnel.localPort} --no-autoupdate`,
          );

          const served = await httpRequest(tunnel.localUrl, "/index.html");
          expect(served.status).toBe(200);
          expect(served.body).toBe("<h1>Static folder</h1>");

          const pid = Number((await readFile(pidPath, "utf8")).trim());
          expect(pid).toBeGreaterThan(0);

          await manager.disposeAll();
          expect(manager.getStatus()).toEqual([]);
          await expect(httpRequest(tunnel.localUrl, "/index.html")).rejects.toThrow();
          await waitForProcessExit(pid);
        } finally {
          await manager.disposeAll();
        }
      },
    );
  });
});

async function waitForProcessExit(pid: number): Promise<void> {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Process ${pid} did not exit.`);
}
