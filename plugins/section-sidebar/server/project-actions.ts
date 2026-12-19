import { findSvgIconProblem, type RpcInput } from "@getpaseo/plugin";
import { execFile } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { access, readFile, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  agentRenameRpc,
  projectCreateRpc,
  projectDeleteRpc,
  projectIconRpc,
  projectRenameRpc,
} from "../shared/rpc";

const execFileAsync = promisify(execFile);

const MAX_ICON_BYTES = 512 * 1024;
const MAX_HTML_BYTES = 256 * 1024;
const MAX_BFS_DEPTH = 4;
const MAX_BFS_DIRS = 300;

const MIME_BY_EXT: Record<string, string> = {
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
};

const ICON_FILENAME_PRIORITY = [
  "favicon.svg",
  "favicon.png",
  "apple-touch-icon.png",
  "icon.svg",
  "icon.png",
  "app-icon.svg",
  "app-icon.png",
  "favicon.ico",
  "icon.ico",
  "favicon.webp",
  "icon.webp",
  "logo.svg",
  "logo.png",
] as const;

const ICON_PRIORITY_MAP = new Map<string, number>(
  ICON_FILENAME_PRIORITY.map((name, index) => [name, index]),
);

const HTML_ENTRY_PATHS = [
  "index.html",
  "public/index.html",
  "web/index.html",
  "client/index.html",
  "frontend/index.html",
  "src/index.html",
  "app/index.html",
];

const MANIFEST_ENTRY_PATHS = [
  "manifest.json",
  "site.webmanifest",
  "public/manifest.json",
  "public/site.webmanifest",
  "web/public/manifest.json",
  "app.json",
];

const DIRECT_ICON_DIRS = [
  "",
  "public",
  "static",
  "assets",
  "assets/images",
  "app",
  "src/app",
  "src/assets",
  "src/public",
  "web/public",
  "web/src/app",
  "client/public",
  "frontend/public",
  "resources",
  "build",
];

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  "dist",
  "out",
  "target",
  "vendor",
  "__pycache__",
  ".venv",
  "data",
  "tmp",
  "temp",
  "coverage",
]);

function isPathInsideRoot(rootPath: string, candidatePath: string): boolean {
  const resolvedRoot = path.resolve(rootPath);
  const resolvedCandidate = path.resolve(candidatePath);
  return (
    resolvedCandidate === resolvedRoot ||
    resolvedCandidate.startsWith(`${resolvedRoot}${path.sep}`)
  );
}

interface ResolvedIconPayload {
  dataUri: string | null;
  svg: string | null;
}

const EMPTY_ICON: ResolvedIconPayload = { dataUri: null, svg: null };

async function readIconAsset(filePath: string): Promise<ResolvedIconPayload | null> {
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_BY_EXT[ext];
  if (!mime) {
    return null;
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile() || info.size === 0 || info.size > MAX_ICON_BYTES) {
      return null;
    }
    const bytes = await readFile(filePath);
    const dataUri = `data:${mime};base64,${bytes.toString("base64")}`;
    let svg: string | null = null;
    if (ext === ".svg") {
      const text = bytes
        .toString("utf8")
        .replace(/^\uFEFF/, "")
        .replace(/^\s*<\?xml[\s\S]*?\?>\s*/i, "")
        .trim();
      if (text && findSvgIconProblem(text) === null) {
        svg = text;
      }
    }
    return { dataUri, svg };
  } catch {
    return null;
  }
}

async function findCustomPaseoIcon(projectId: string): Promise<ResolvedIconPayload | null> {
  const paseoHome = process.env.PASEO_HOME || path.join(homedir(), ".paseo");
  const customDirs = [
    path.join(paseoHome, "projects", "icons"),
    path.join(paseoHome, "project-icons"),
  ];
  for (const dir of customDirs) {
    for (const ext of Object.keys(MIME_BY_EXT)) {
      const candidate = path.join(dir, `${projectId}${ext}`);
      const asset = await readIconAsset(candidate);
      if (asset) {
        return asset;
      }
    }
  }
  return null;
}

function extractHtmlIconHrefs(html: string): string[] {
  const hrefs: string[] = [];
  const linkTags = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const tag of linkTags) {
    const relMatch = tag.match(/\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rel = (relMatch?.[1] ?? relMatch?.[2] ?? relMatch?.[3] ?? "").toLowerCase();
    if (!rel.includes("icon")) {
      continue;
    }
    const hrefMatch = tag.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawHref = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? "").trim();
    if (
      !rawHref ||
      rawHref.startsWith("data:") ||
      rawHref.startsWith("http://") ||
      rawHref.startsWith("https://") ||
      rawHref.startsWith("//")
    ) {
      continue;
    }
    const cleanHref = rawHref.split(/[?#]/)[0]?.trim() ?? "";
    if (cleanHref) {
      hrefs.push(cleanHref);
    }
  }
  return hrefs;
}

async function resolveAssetHref(
  rootPath: string,
  baseDir: string,
  href: string,
): Promise<ResolvedIconPayload | null> {
  const stripped = href.replace(/^\/+/, "");
  const candidateBases = href.startsWith("/")
    ? [
        baseDir,
        path.join(baseDir, "public"),
        path.join(baseDir, "static"),
        path.join(rootPath, "public"),
        path.join(rootPath, "static"),
        rootPath,
      ]
    : [baseDir, path.join(baseDir, "public"), rootPath];

  for (const dir of candidateBases) {
    const candidate = path.resolve(dir, stripped);
    if (!isPathInsideRoot(rootPath, candidate)) {
      continue;
    }
    const asset = await readIconAsset(candidate);
    if (asset) {
      return asset;
    }
  }
  return null;
}

async function findIconFromHtmlOrManifest(
  rootPath: string,
): Promise<ResolvedIconPayload | null> {
  for (const relHtml of HTML_ENTRY_PATHS) {
    const htmlPath = path.join(rootPath, relHtml);
    try {
      const info = await stat(htmlPath);
      if (!info.isFile() || info.size === 0 || info.size > MAX_HTML_BYTES) {
        continue;
      }
      const html = await readFile(htmlPath, "utf8");
      const hrefs = extractHtmlIconHrefs(html);
      const htmlDir = path.dirname(htmlPath);
      for (const href of hrefs) {
        const asset = await resolveAssetHref(rootPath, htmlDir, href);
        if (asset) {
          return asset;
        }
      }
    } catch {
      // HTML entry does not exist.
    }
  }

  for (const relManifest of MANIFEST_ENTRY_PATHS) {
    const manifestPath = path.join(rootPath, relManifest);
    try {
      const info = await stat(manifestPath);
      if (!info.isFile() || info.size === 0 || info.size > MAX_HTML_BYTES) {
        continue;
      }
      const parsed = JSON.parse(await readFile(manifestPath, "utf8")) as {
        icons?: Array<{ src?: string }>;
        expo?: { icon?: string };
      };
      const manifestDir = path.dirname(manifestPath);
      const srcs: string[] = [];
      if (typeof parsed.expo?.icon === "string") {
        srcs.push(parsed.expo.icon);
      }
      if (Array.isArray(parsed.icons)) {
        for (const entry of parsed.icons) {
          if (typeof entry?.src === "string") {
            srcs.push(entry.src);
          }
        }
      }
      for (const src of srcs) {
        const asset = await resolveAssetHref(rootPath, manifestDir, src);
        if (asset) {
          return asset;
        }
      }
    } catch {
      // Manifest does not exist or is invalid JSON.
    }
  }

  return null;
}

async function findIconInDirectory(dir: string): Promise<ResolvedIconPayload | null> {
  for (const filename of ICON_FILENAME_PRIORITY) {
    const candidate = path.join(dir, filename);
    const asset = await readIconAsset(candidate);
    if (asset) {
      return asset;
    }
  }
  return null;
}

async function findIconByBfs(rootPath: string): Promise<ResolvedIconPayload | null> {
  const queue: Array<{ dir: string; depth: number }> = [{ dir: rootPath, depth: 0 }];
  let visitedDirs = 0;
  let bestCandidate: { filePath: string; score: number } | null = null;

  while (queue.length > 0 && visitedDirs < MAX_BFS_DIRS) {
    const current = queue.shift();
    if (!current) {
      break;
    }
    visitedDirs += 1;

    let entries;
    try {
      entries = await readdir(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        const priority = ICON_PRIORITY_MAP.get(lower);
        if (priority !== undefined) {
          // Lower score wins: prioritize exact icon filename and shallower depth.
          const score = priority * 10 + current.depth;
          if (!bestCandidate || score < bestCandidate.score) {
            bestCandidate = {
              filePath: path.join(current.dir, entry.name),
              score,
            };
          }
        }
      } else if (
        entry.isDirectory() &&
        current.depth < MAX_BFS_DEPTH &&
        !entry.name.startsWith(".") &&
        !IGNORED_DIRS.has(entry.name)
      ) {
        queue.push({
          dir: path.join(current.dir, entry.name),
          depth: current.depth + 1,
        });
      }
    }
  }

  if (!bestCandidate) {
    return null;
  }
  return readIconAsset(bestCandidate.filePath);
}

let cachedLocalServerId: string | null | undefined;

async function getLocalServerId(): Promise<string | null> {
  if (cachedLocalServerId !== undefined) {
    return cachedLocalServerId;
  }
  const paseoHome = process.env.PASEO_HOME || path.join(homedir(), ".paseo");
  try {
    const raw = (await readFile(path.join(paseoHome, "server-id"), "utf8")).trim();
    cachedLocalServerId = raw || null;
  } catch {
    cachedLocalServerId = null;
  }
  return cachedLocalServerId;
}

interface LocalProjectRecord {
  projectId: string;
  rootPath: string;
}

async function findLocalProjectRecord(
  projectId: string,
): Promise<LocalProjectRecord | null> {
  const paseoHome = process.env.PASEO_HOME || path.join(homedir(), ".paseo");
  try {
    const raw = await readFile(path.join(paseoHome, "projects", "projects.json"), "utf8");
    const list = JSON.parse(raw) as Array<{
      projectId?: string;
      rootPath?: string;
      archivedAt?: string | null;
    }>;
    if (!Array.isArray(list)) {
      return null;
    }
    const found = list.find(
      (item) => item?.projectId === projectId && typeof item.rootPath === "string",
    );
    return found && found.rootPath
      ? { projectId: found.projectId!, rootPath: found.rootPath }
      : null;
  } catch {
    return null;
  }
}

async function isOwnedByLocalDaemon(
  projectId: string,
  hostId?: string,
): Promise<{ local: boolean; rootPath?: string }> {
  // Primary check: look up projectId directly in this daemon's registry so
  // relay clients (e.g. Android/iOS) work regardless of client-side hostId aliases.
  const record = await findLocalProjectRecord(projectId);
  if (record) {
    return { local: true, rootPath: record.rootPath };
  }
  const localServerId = await getLocalServerId();
  if (hostId && localServerId && hostId !== localServerId) {
    return { local: false };
  }
  return { local: true };
}

export async function getProjectIcon({
  projectId,
  rootPath,
  hostId,
}: RpcInput<typeof projectIconRpc>): Promise<ResolvedIconPayload> {
  const ownership = await isOwnedByLocalDaemon(projectId, hostId);
  if (!ownership.local) {
    return EMPTY_ICON;
  }
  const resolvedRoot = ownership.rootPath ?? rootPath;

  const custom = await findCustomPaseoIcon(projectId);
  if (custom) {
    return custom;
  }

  const fromHtml = await findIconFromHtmlOrManifest(resolvedRoot);
  if (fromHtml) {
    return fromHtml;
  }

  for (const relDir of DIRECT_ICON_DIRS) {
    const dir = relDir ? path.join(resolvedRoot, relDir) : resolvedRoot;
    const found = await findIconInDirectory(dir);
    if (found) {
      return found;
    }
  }

  const bfsFound = await findIconByBfs(resolvedRoot);
  return bfsFound ?? EMPTY_ICON;
}

async function resolvePaseoBinary(): Promise<string> {
  const candidates = [
    process.env.PASEO_CLI_BIN,
    "/opt/homebrew/bin/paseo",
    "/Applications/Paseo.app/Contents/Resources/bin/paseo",
    "/usr/local/bin/paseo",
  ].filter((value): value is string => Boolean(value));

  for (const candidate of candidates) {
    try {
      await access(candidate, fsConstants.X_OK);
      return candidate;
    } catch {
      // Try next candidate.
    }
  }
  return "paseo";
}

async function findRemoteHostConnection(hostId?: string): Promise<string | null> {
  if (!hostId) {
    return null;
  }
  const paseoHome = process.env.PASEO_HOME || path.join(homedir(), ".paseo");
  try {
    const raw = await readFile(path.join(paseoHome, "hosts.json"), "utf8");
    const list = JSON.parse(raw) as Array<{
      serverId?: string;
      registrationId?: string;
      connection?: string;
      enabled?: boolean;
    }>;
    if (!Array.isArray(list)) {
      return null;
    }
    const found = list.find(
      (item) =>
        item &&
        item.enabled !== false &&
        typeof item.connection === "string" &&
        item.connection.trim().length > 0 &&
        (item.serverId === hostId || item.registrationId === hostId),
    );
    return found?.connection?.trim() ?? null;
  } catch {
    return null;
  }
}

async function resolveProjectCliHostArgs(
  projectId: string,
  hostId?: string,
): Promise<
  { supported: true; hostArgs: string[]; isRemote: boolean } | { supported: false }
> {
  const ownership = await isOwnedByLocalDaemon(projectId, hostId);
  if (ownership.local) {
    return { supported: true, hostArgs: [], isRemote: false };
  }
  const remoteConnection = await findRemoteHostConnection(hostId);
  if (remoteConnection) {
    return { supported: true, hostArgs: ["--host", remoteConnection], isRemote: true };
  }
  return { supported: false };
}

export async function resolveHostCliArgs(
  hostId?: string,
): Promise<
  { supported: true; hostArgs: string[]; isRemote: boolean } | { supported: false }
> {
  const localServerId = await getLocalServerId();
  if (!hostId || !localServerId || hostId === localServerId) {
    return { supported: true, hostArgs: [], isRemote: false };
  }
  const remoteConnection = await findRemoteHostConnection(hostId);
  if (remoteConnection) {
    return { supported: true, hostArgs: ["--host", remoteConnection], isRemote: true };
  }
  return { supported: false };
}

function extractJsonErrorMessage(raw: string): string | null {
  if (!raw) {
    return null;
  }
  const parsed = extractJsonObject(raw);
  if (!parsed) {
    return null;
  }
  const errorField = parsed.error;
  if (errorField && typeof errorField === "object" && !Array.isArray(errorField)) {
    const nestedMessage = (errorField as Record<string, unknown>).message;
    if (typeof nestedMessage === "string" && nestedMessage.trim()) {
      return nestedMessage.trim();
    }
  }
  if (typeof errorField === "string" && errorField.trim()) {
    return errorField.trim();
  }
  if (typeof parsed.message === "string" && parsed.message.trim()) {
    return parsed.message.trim();
  }
  return null;
}

export function sanitizeCliError(err: unknown, fallback: string): string {
  const execErr = err as { stderr?: string; stdout?: string; message?: string } | null;
  const rawStderr = typeof execErr?.stderr === "string" ? execErr.stderr.trim() : "";
  const rawStdout = typeof execErr?.stdout === "string" ? execErr.stdout.trim() : "";
  let candidate = extractJsonErrorMessage(rawStderr);
  if (!candidate && !rawStderr && rawStdout) {
    candidate = extractJsonErrorMessage(rawStdout);
  }
  if (!candidate) {
    candidate =
      rawStderr
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean) ??
      (err instanceof Error ? err.message : "");
  }
  if (!candidate) {
    return fallback;
  }
  const sanitized = candidate
    .replace(/--host\s+\S+/g, "--host <redacted>")
    .replace(/(?:https?|wss?|paseo|relay):\/\/\S+/gi, "<redacted>")
    .trim();
  return sanitized || fallback;
}

export function expandLocalTildePath(
  rawPath: string,
  isRemote: boolean,
  homeDir: string = homedir(),
): string {
  if (isRemote) {
    return rawPath;
  }
  if (rawPath === "~") {
    return homeDir;
  }
  if (rawPath.startsWith("~/")) {
    return path.join(homeDir, rawPath.slice(2));
  }
  return rawPath;
}

function tryParseJsonObject(candidate: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(candidate);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function extractJsonObject(stdout: string): Record<string, unknown> | null {
  const trimmed = stdout.trim();
  if (!trimmed) {
    return null;
  }
  const direct = tryParseJsonObject(trimmed);
  if (direct) {
    return direct;
  }

  // Scan balanced objects so leading/trailing CLI log lines do not break parsing.
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index];
    if (start === -1) {
      if (char === "{") {
        start = index;
        depth = 1;
        inString = false;
        escaped = false;
      }
      continue;
    }
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        const parsed = tryParseJsonObject(trimmed.slice(start, index + 1));
        if (parsed) {
          return parsed;
        }
        start = -1;
      }
    }
  }
  return null;
}

export function parseProjectCreateOutput(stdout: string): {
  projectId: string;
  displayName: string | null;
  rootPath: string | null;
} | null {
  const parsed = extractJsonObject(stdout);
  if (!parsed) {
    return null;
  }
  const nestedProject =
    parsed.project && typeof parsed.project === "object" && !Array.isArray(parsed.project)
      ? (parsed.project as Record<string, unknown>)
      : null;
  const sources = nestedProject ? [nestedProject, parsed] : [parsed];

  const pickString = (keys: readonly string[]): string | null => {
    for (const source of sources) {
      for (const key of keys) {
        const value = source[key];
        if (typeof value === "string" && value.trim().length > 0) {
          return value;
        }
      }
    }
    return null;
  };

  const projectId = pickString(["projectId", "id"])?.trim() ?? "";
  if (!projectId) {
    return null;
  }
  return {
    projectId,
    displayName: pickString(["name", "displayName"]),
    rootPath: pickString(["path", "rootPath"]),
  };
}

export async function createProject({
  path: rawPath,
  hostId,
}: RpcInput<typeof projectCreateRpc>): Promise<{
  ok: boolean;
  projectId: string | null;
  displayName: string | null;
  rootPath: string | null;
  error: string | null;
}> {
  const target = await resolveHostCliArgs(hostId);
  if (!target.supported) {
    return {
      ok: false,
      projectId: null,
      displayName: null,
      rootPath: null,
      error: "REMOTE_UNSUPPORTED",
    };
  }

  const trimmed = typeof rawPath === "string" ? rawPath.trim() : "";
  if (!trimmed) {
    return {
      ok: false,
      projectId: null,
      displayName: null,
      rootPath: null,
      error: "EMPTY_PATH",
    };
  }

  const resolvedPath = expandLocalTildePath(trimmed, target.isRemote);
  const bin = await resolvePaseoBinary();
  try {
    const result = (await execFileAsync(
      bin,
      ["project", "create", "--json", ...target.hostArgs, "--", resolvedPath],
      { timeout: target.isRemote ? 25_000 : 15_000 },
    )) as { stdout?: string | Buffer } | string;
    const stdout =
      typeof result === "string"
        ? result
        : typeof result?.stdout === "string"
          ? result.stdout
          : Buffer.isBuffer(result?.stdout)
            ? result.stdout.toString("utf8")
            : "";
    const parsed = parseProjectCreateOutput(stdout);
    if (!parsed) {
      return {
        ok: false,
        projectId: null,
        displayName: null,
        rootPath: null,
        error: "INVALID_RESPONSE",
      };
    }
    return {
      ok: true,
      projectId: parsed.projectId,
      displayName: parsed.displayName,
      rootPath: parsed.rootPath,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      projectId: null,
      displayName: null,
      rootPath: null,
      error: sanitizeCliError(err, "Failed to create project."),
    };
  }
}

export async function renameProject({
  projectId,
  customName,
  hostId,
}: RpcInput<typeof projectRenameRpc>): Promise<{ ok: boolean; error: string | null }> {
  const target = await resolveProjectCliHostArgs(projectId, hostId);
  if (!target.supported) {
    return {
      ok: false,
      error: "REMOTE_UNSUPPORTED",
    };
  }

  const bin = await resolvePaseoBinary();
  const trimmed = customName?.trim() ?? "";
  const args = trimmed
    ? ["project", "rename", ...target.hostArgs, projectId, trimmed]
    : ["project", "rename", ...target.hostArgs, projectId, "--reset"];

  try {
    await execFileAsync(bin, args, { timeout: target.isRemote ? 20_000 : 10_000 });
    return { ok: true, error: null };
  } catch (err) {
    return {
      ok: false,
      error: sanitizeCliError(err, "Failed to rename project."),
    };
  }
}

export async function deleteProject({
  projectId,
  hostId,
}: RpcInput<typeof projectDeleteRpc>): Promise<{ ok: boolean; error: string | null }> {
  const target = await resolveProjectCliHostArgs(projectId, hostId);
  if (!target.supported) {
    return {
      ok: false,
      error: "REMOTE_UNSUPPORTED",
    };
  }

  const bin = await resolvePaseoBinary();
  try {
    await execFileAsync(bin, ["project", "delete", ...target.hostArgs, projectId], {
      timeout: target.isRemote ? 25_000 : 15_000,
    });
    return { ok: true, error: null };
  } catch (err) {
    return {
      ok: false,
      error: sanitizeCliError(err, "Failed to remove project."),
    };
  }
}

export async function renameAgent({
  agentId,
  name,
  hostId,
}: RpcInput<typeof agentRenameRpc>): Promise<{ ok: boolean; error: string | null }> {
  const target = await resolveHostCliArgs(hostId);
  if (!target.supported) {
    return {
      ok: false,
      error: "REMOTE_UNSUPPORTED",
    };
  }

  const trimmed = name.trim();
  if (!trimmed) {
    return { ok: false, error: "EMPTY_NAME" };
  }

  const bin = await resolvePaseoBinary();
  try {
    await execFileAsync(
      bin,
      ["agent", "update", ...target.hostArgs, agentId, "--name", trimmed],
      {
        timeout: target.isRemote ? 20_000 : 10_000,
      },
    );
    return { ok: true, error: null };
  } catch (err) {
    return {
      ok: false,
      error: sanitizeCliError(err, "Failed to rename session."),
    };
  }
}
