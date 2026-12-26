import type { PaseoApi } from "@getpaseo/client";
import {
  existsSync,
  promises as fs,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type {
  DetectedHtmlFile,
  DetectedLocalhostLink,
} from "../shared/contracts";
import { extractLinksFromText } from "../shared/preview-logic";

const HTML_FILE_PATTERN = /\.(?:html|htm)$/i;
const MAX_RECENT_AGENTS = 8;
const MAX_RECENT_HOST_AGENTS = 5;
const MAX_FALLBACK_HOST_AGENTS = 10;
const MAX_HOST_LIST_LIMIT = 10;
const MAX_TIMELINE_TURNS = 20;
const MAX_WORKSPACE_HTML_FILES = 20;
const MAX_ITEM_TEXT_CHARS = 12_000;
const MAX_TOOL_FIELD_CHARS = 4_000;
const MAX_FALLBACK_WORKSPACE_DEPTH = 4;
const MAX_TEMP_DEPTH2_PROBES = 1_500;
const SPECIAL_WORKSPACE_DIRS = ["dist", "build", "public", "docs", "out"];
const IGNORED_DIRS = new Set(["node_modules", ".git", ".next"]);

const TOOL_SKIP_KEYS = new Set([
  "type",
  "status",
  "callid",
  "id",
  "icon",
  "timestamp",
  "createdat",
  "updatedat",
]);

export interface DetectedWorkspaceLinks {
  workspacePath: string | null;
  htmlFiles: DetectedHtmlFile[];
  localhostLinks: DetectedLocalhostLink[];
}

export interface DetectAgentLinksResult {
  htmlFiles: DetectedHtmlFile[];
  localhostLinks: DetectedLocalhostLink[];
}

export interface MissingHtmlResolution {
  path: string | null;
  error: string | null;
}

interface AgentSummary {
  id: string;
  cwd: string | null;
  background: boolean;
}

interface TimelineScanResult {
  entries: unknown[];
  agentCwd: string | null;
}

interface PathCandidate {
  path: string;
  mtimeMs: number;
}

interface RequestedHtmlName {
  relativePath: string;
  basenameLower: string;
  suffixLower: string;
}

export async function resolveWorkspaceDirectory(
  paseo: PaseoApi,
  workspaceId: string,
): Promise<string | null> {
  try {
    const handle = paseo.workspaces.ref(workspaceId);
    let workspace = null;
    try {
      workspace = await handle.refresh();
    } catch {
      workspace = null;
    }
    if (!workspace) {
      try {
        workspace = handle.current();
      } catch {
        workspace = null;
      }
    }
    const directory =
      workspace?.workspaceDirectory?.trim() ||
      workspace?.projectRootPath?.trim() ||
      handle.directory?.trim() ||
      "";
    return directory || null;
  } catch {
    return null;
  }
}

function isExistingHtmlFile(filePath: string): boolean {
  if (!filePath || !HTML_FILE_PATTERN.test(filePath)) return false;
  try {
    return existsSync(filePath) && statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function parseLocalhostUrl(
  rawUrl: string,
): { host: string; port: number } | null {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const host = url.hostname.toLowerCase();
    if (host !== "localhost" && host !== "127.0.0.1") return null;
    const port = url.port
      ? Number(url.port)
      : url.protocol === "https:"
        ? 443
        : 80;
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return { host, port };
  } catch {
    return null;
  }
}

function toLocalhostLink(url: string): DetectedLocalhostLink | null {
  const parsed = parseLocalhostUrl(url);
  if (!parsed) return null;
  return {
    url,
    host: parsed.host,
    port: parsed.port,
    source: "chat",
  };
}

function scanWorkspaceHtmlFiles(rootDir: string): string[] {
  const found: string[] = [];
  const seenFiles = new Set<string>();
  const visitedDirs = new Set<string>();

  const addFile = (fullPath: string) => {
    if (found.length >= MAX_WORKSPACE_HTML_FILES) return;
    if (!HTML_FILE_PATTERN.test(fullPath)) return;
    if (seenFiles.has(fullPath)) return;
    try {
      if (!statSync(fullPath).isFile()) return;
    } catch {
      return;
    }
    seenFiles.add(fullPath);
    found.push(fullPath);
  };

  const scanDir = (dir: string, depth: number) => {
    if (found.length >= MAX_WORKSPACE_HTML_FILES) return;
    let dirKey = dir;
    try {
      dirKey = realpathSync(dir);
    } catch {
      return;
    }
    if (visitedDirs.has(dirKey)) return;
    visitedDirs.add(dirKey);

    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));

    const subdirs: string[] = [];
    for (const entry of entries) {
      if (found.length >= MAX_WORKSPACE_HTML_FILES) break;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) subdirs.push(fullPath);
        continue;
      }
      if (entry.isFile() && HTML_FILE_PATTERN.test(entry.name)) {
        addFile(fullPath);
      }
    }
    if (depth >= 2) return;
    for (const subdir of subdirs) {
      if (found.length >= MAX_WORKSPACE_HTML_FILES) break;
      scanDir(subdir, depth + 1);
    }
  };

  scanDir(rootDir, 0);
  for (const name of SPECIAL_WORKSPACE_DIRS) {
    if (found.length >= MAX_WORKSPACE_HTML_FILES) break;
    const specialDir = path.join(rootDir, name);
    try {
      if (statSync(specialDir).isDirectory()) {
        scanDir(specialDir, 0);
      }
    } catch {
      // Missing special folder; ignore.
    }
  }
  return found.sort((left, right) => left.localeCompare(right));
}

function toolFieldPriority(key: string): number {
  const lower = key.toLowerCase();
  if (
    lower === "filepath" ||
    lower === "file_path" ||
    lower === "path" ||
    lower === "filepaths" ||
    lower === "command" ||
    lower === "cwd" ||
    lower === "query" ||
    lower === "url"
  ) {
    return 0;
  }
  if (lower === "detail" || lower === "details") return 1;
  if (lower === "text" || lower === "result" || lower === "output") {
    return 2;
  }
  if (lower === "args" || lower === "input") return 3;
  if (
    lower === "content" ||
    lower === "oldstring" ||
    lower === "newstring" ||
    lower === "unifieddiff" ||
    lower === "log"
  ) {
    return 4;
  }
  return 5;
}

function extractToolItemText(item: Record<string, unknown>): string | null {
  const parts: string[] = [];
  let remaining = MAX_ITEM_TEXT_CHARS;
  const seen = new Set<unknown>();

  const append = (text: string) => {
    if (remaining <= 0) return;
    const limit = Math.min(remaining, MAX_TOOL_FIELD_CHARS);
    const slice = text.length > limit ? text.slice(0, limit) : text;
    const trimmed = slice.trim();
    if (!trimmed) return;
    const accepted = trimmed.slice(0, remaining);
    if (!accepted) return;
    parts.push(accepted);
    remaining -= accepted.length;
  };

  const visit = (value: unknown, depth: number): void => {
    if (remaining <= 0 || value == null || depth > 4) return;
    if (typeof value === "string") {
      append(value);
      return;
    }
    if (typeof value !== "object") return;
    if (seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const entry of value.slice(0, 60)) {
        if (remaining <= 0) break;
        visit(entry, depth + 1);
      }
      return;
    }
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort(
      (left, right) => toolFieldPriority(left) - toolFieldPriority(right),
    );
    for (const key of keys) {
      if (remaining <= 0) break;
      if (TOOL_SKIP_KEYS.has(key.toLowerCase())) continue;
      visit(record[key], depth + 1);
    }
  };

  visit(item, 0);
  const joined = parts.join("\n").trim();
  return joined || null;
}

function extractItemText(item: unknown): string | null {
  if (!item || typeof item !== "object") return null;
  const record = item as Record<string, unknown>;
  if (record.type === "user_message" || record.type === "assistant_message") {
    if (typeof record.text !== "string") return null;
    const text = record.text;
    if (!text.trim()) return null;
    return text.slice(0, MAX_ITEM_TEXT_CHARS);
  }
  if (record.type === "tool_call" || record.type === "tool_result") {
    return extractToolItemText(record);
  }
  return null;
}

function extractLinksFromEntries(
  entries: readonly unknown[],
  homeDir: string,
  workspacePath: string | undefined,
): { htmlPaths: string[]; localhostUrls: string[] } {
  const htmlPaths: string[] = [];
  const localhostUrls: string[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const item =
      record.item && typeof record.item === "object"
        ? record.item
        : record;
    const text = extractItemText(item);
    if (!text) continue;
    const links = extractLinksFromText(text, homeDir, workspacePath);
    for (const filePath of links.htmlPaths) htmlPaths.push(filePath);
    for (const url of links.localhostUrls) localhostUrls.push(url);
  }
  return { htmlPaths, localhostUrls };
}

async function fetchAgentTimeline(
  paseo: PaseoApi,
  agentId: string,
): Promise<TimelineScanResult> {
  try {
    const payload = await paseo.agents.ref(agentId).timeline.refetch({
      direction: "tail",
      limit: MAX_TIMELINE_TURNS,
      wholeTurns: true,
    });
    const entries = Array.isArray(payload?.entries)
      ? (payload.entries as unknown[])
      : [];
    const agent = payload?.agent as { cwd?: unknown } | null | undefined;
    const agentCwd =
      agent && typeof agent.cwd === "string" && agent.cwd.trim()
        ? agent.cwd
        : null;
    return { entries, agentCwd };
  } catch {
    return { entries: [], agentCwd: null };
  }
}

function extractEntryListAgents(entries: unknown): AgentSummary[] {
  if (!Array.isArray(entries)) return [];
  const agents: AgentSummary[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const rawAgent =
      record.agent && typeof record.agent === "object"
        ? (record.agent as Record<string, unknown>)
        : record;
    const id = typeof rawAgent.id === "string" ? rawAgent.id : "";
    if (!id) continue;
    const cwd =
      typeof rawAgent.cwd === "string" && rawAgent.cwd.trim()
        ? rawAgent.cwd
        : null;
    agents.push({
      id,
      cwd,
      background: rawAgent.background === true,
    });
  }
  return agents;
}

async function listWorkspaceAgents(
  paseo: PaseoApi,
  workspaceId: string,
): Promise<AgentSummary[]> {
  try {
    const list = await paseo.agents.list({
      filter: {
        workspaceId,
        excludeSubagents: true,
        includeArchived: true,
      },
      sort: [{ key: "updated_at", direction: "desc" }],
      page: { limit: MAX_RECENT_AGENTS },
    });
    return extractEntryListAgents(list?.entries)
      .filter((agent) => !agent.background)
      .slice(0, MAX_RECENT_AGENTS);
  } catch {
    return [];
  }
}

async function listHostRecentAgents(
  paseo: PaseoApi,
): Promise<AgentSummary[]> {
  try {
    const list = await paseo.agents.list({
      filter: {
        excludeSubagents: true,
        includeArchived: true,
      },
      sort: [{ key: "updated_at", direction: "desc" }],
      page: { limit: MAX_HOST_LIST_LIMIT },
    });
    return extractEntryListAgents(list?.entries).filter(
      (agent) => !agent.background,
    );
  } catch {
    return [];
  }
}

async function addAgentLinks(
  paseo: PaseoApi,
  agentId: string,
  homeDir: string,
  workspacePath: string | undefined,
  options: {
    includeLocalhost: boolean;
    addHtml: (filePath: string) => void;
    addLocalhost: (url: string) => void;
  },
): Promise<void> {
  const { entries } = await fetchAgentTimeline(paseo, agentId);
  const links = extractLinksFromEntries(entries, homeDir, workspacePath);
  for (const filePath of links.htmlPaths) options.addHtml(filePath);
  if (options.includeLocalhost) {
    for (const url of links.localhostUrls) options.addLocalhost(url);
  }
}

export async function detectWorkspaceLinks(
  paseo: PaseoApi,
  workspaceId: string,
): Promise<DetectedWorkspaceLinks> {
  const homeDir = homedir();
  let workspacePath = await resolveWorkspaceDirectory(paseo, workspaceId);

  const htmlFiles: DetectedHtmlFile[] = [];
  const chatHtmlSeen = new Set<string>();
  const localhostLinks: DetectedLocalhostLink[] = [];
  const localhostSeen = new Set<string>();
  const processedAgentIds = new Set<string>();

  const addChatHtml = (filePath: string) => {
    if (chatHtmlSeen.has(filePath)) return;
    if (!isExistingHtmlFile(filePath)) return;
    chatHtmlSeen.add(filePath);
    htmlFiles.push({
      path: filePath,
      name: path.basename(filePath),
      source: "chat",
    });
  };

  const addLocalhost = (url: string) => {
    if (localhostSeen.has(url)) return;
    const link = toLocalhostLink(url);
    if (!link) return;
    localhostSeen.add(url);
    localhostLinks.push(link);
  };

  const workspaceAgents = await listWorkspaceAgents(paseo, workspaceId);
  const agentCwds: string[] = [];
  for (const agent of workspaceAgents) {
    processedAgentIds.add(agent.id);
    if (agent.cwd) agentCwds.push(agent.cwd);
    await addAgentLinks(
      paseo,
      agent.id,
      homeDir,
      workspacePath ?? undefined,
      {
        includeLocalhost: true,
        addHtml: addChatHtml,
        addLocalhost,
      },
    );
  }

  if (!workspacePath && agentCwds.length > 0) {
    workspacePath = agentCwds[0] ?? null;
  }

  const recentHostAgents = (await listHostRecentAgents(paseo))
    .filter((agent) => !processedAgentIds.has(agent.id))
    .slice(0, MAX_RECENT_HOST_AGENTS);
  for (const agent of recentHostAgents) {
    processedAgentIds.add(agent.id);
    await addAgentLinks(
      paseo,
      agent.id,
      homeDir,
      agent.cwd ?? workspacePath ?? undefined,
      {
        includeLocalhost: false,
        addHtml: addChatHtml,
        addLocalhost,
      },
    );
  }

  if (workspacePath) {
    const workspaceFiles = scanWorkspaceHtmlFiles(workspacePath);
    for (const filePath of workspaceFiles) {
      if (chatHtmlSeen.has(filePath)) continue;
      chatHtmlSeen.add(filePath);
      htmlFiles.push({
        path: filePath,
        name: path.basename(filePath),
        source: "workspace",
      });
    }
  }

  return { workspacePath, htmlFiles, localhostLinks };
}

export async function detectAgentLinks(
  paseo: PaseoApi,
  agentId: string,
  workspaceId: string,
): Promise<DetectAgentLinksResult> {
  const homeDir = homedir();
  let workspacePath = await resolveWorkspaceDirectory(paseo, workspaceId);
  const { entries, agentCwd } = await fetchAgentTimeline(paseo, agentId);
  if (!workspacePath && agentCwd) workspacePath = agentCwd;
  const links = extractLinksFromEntries(
    entries,
    homeDir,
    workspacePath ?? undefined,
  );

  const htmlFiles: DetectedHtmlFile[] = [];
  const htmlSeen = new Set<string>();
  for (const filePath of links.htmlPaths) {
    if (htmlSeen.has(filePath)) continue;
    if (!isExistingHtmlFile(filePath)) continue;
    htmlSeen.add(filePath);
    htmlFiles.push({
      path: filePath,
      name: path.basename(filePath),
      source: "chat",
    });
  }

  const localhostLinks: DetectedLocalhostLink[] = [];
  const localhostSeen = new Set<string>();
  for (const url of links.localhostUrls) {
    if (localhostSeen.has(url)) continue;
    const link = toLocalhostLink(url);
    if (!link) continue;
    localhostSeen.add(url);
    localhostLinks.push(link);
  }

  return { htmlFiles, localhostLinks };
}

function stripWrappingQuotes(value: string): string {
  return value.trim().replace(/^[`"']+|[`"']+$/g, "");
}

function isExplicitAbsoluteInput(rawInput: string): boolean {
  const value = stripWrappingQuotes(rawInput);
  if (!value) return true;
  if (value.startsWith("/") || value.startsWith("\\")) return true;
  if (/^[A-Za-z]:[\\/]/.test(value)) return true;
  if (value.startsWith("~")) return true;
  if (/^file:/i.test(value)) return true;
  return false;
}

function getRequestedHtmlName(rawInput: string): RequestedHtmlName | null {
  let value = stripWrappingQuotes(rawInput);
  let end = value.length;
  const queryIndex = value.indexOf("?");
  const hashIndex = value.indexOf("#");
  if (queryIndex >= 0 && queryIndex < end) end = queryIndex;
  if (hashIndex >= 0 && hashIndex < end) end = hashIndex;
  value = value.slice(0, end);
  try {
    value = decodeURIComponent(value);
  } catch {
    // Keep the raw value when it is not valid percent-encoding.
  }
  value = value.replace(/\\/g, "/");
  const safeSegments = value
    .split("/")
    .filter((segment) => segment && segment !== "." && segment !== "..");
  const relativePath = safeSegments.join("/");
  const lower = relativePath.toLowerCase();
  if (!lower || !HTML_FILE_PATTERN.test(lower)) return null;
  const basenameLower = lower.split("/").pop() ?? lower;
  return { relativePath, basenameLower, suffixLower: lower };
}

function matchesRequestedHtml(
  candidatePath: string,
  requested: RequestedHtmlName,
): boolean {
  const normalized = candidatePath.replace(/\\/g, "/").toLowerCase();
  const base = normalized.split("/").pop() ?? "";
  if (!HTML_FILE_PATTERN.test(base)) return false;
  if (base === requested.basenameLower) return true;
  if (normalized === requested.suffixLower) return true;
  if (
    requested.suffixLower &&
    normalized.endsWith(`/${requested.suffixLower}`)
  ) {
    return true;
  }
  return false;
}

async function statCandidate(
  filePath: string,
): Promise<PathCandidate | null> {
  try {
    const stats = await fs.stat(filePath);
    if (!stats.isFile()) return null;
    return { path: filePath, mtimeMs: stats.mtimeMs };
  } catch {
    return null;
  }
}

async function collectMatchingCandidates(
  paths: readonly string[],
  requested: RequestedHtmlName,
): Promise<PathCandidate[]> {
  const candidates: PathCandidate[] = [];
  const seen = new Set<string>();
  for (const filePath of paths) {
    if (seen.has(filePath)) continue;
    if (!matchesRequestedHtml(filePath, requested)) continue;
    seen.add(filePath);
    const candidate = await statCandidate(filePath);
    if (candidate) candidates.push(candidate);
  }
  return candidates;
}

function pickNewestCandidate(
  candidates: readonly PathCandidate[],
): PathCandidate | null {
  if (candidates.length === 0) return null;
  return [...candidates].sort(
    (left, right) =>
      right.mtimeMs - left.mtimeMs || left.path.localeCompare(right.path),
  )[0] ?? null;
}

async function collectRecentChatHtmlPaths(
  paseo: PaseoApi,
  workspaceId: string | undefined,
  workspacePath: string | null,
  homeDir: string,
): Promise<string[]> {
  const paths: string[] = [];
  const seen = new Set<string>();
  const processedAgentIds = new Set<string>();

  const addPath = (filePath: string) => {
    if (seen.has(filePath)) return;
    if (!isExistingHtmlFile(filePath)) return;
    seen.add(filePath);
    paths.push(filePath);
  };

  if (workspaceId) {
    const workspaceAgents = await listWorkspaceAgents(paseo, workspaceId);
    for (const agent of workspaceAgents) {
      processedAgentIds.add(agent.id);
      await addAgentLinks(
        paseo,
        agent.id,
        homeDir,
        workspacePath ?? undefined,
        {
          includeLocalhost: false,
          addHtml: addPath,
          addLocalhost: () => {},
        },
      );
    }
  }

  const recentHostAgents = (await listHostRecentAgents(paseo))
    .filter((agent) => !processedAgentIds.has(agent.id))
    .slice(0, MAX_FALLBACK_HOST_AGENTS);
  for (const agent of recentHostAgents) {
    processedAgentIds.add(agent.id);
    await addAgentLinks(
      paseo,
      agent.id,
      homeDir,
      agent.cwd ?? workspacePath ?? undefined,
      {
        includeLocalhost: false,
        addHtml: addPath,
        addLocalhost: () => {},
      },
    );
  }

  return paths;
}

async function scanWorkspaceRecursive(
  rootDir: string,
  requested: RequestedHtmlName,
): Promise<PathCandidate[]> {
  const candidates: PathCandidate[] = [];
  const visitedDirs = new Set<string>();

  const scanDir = async (dir: string, depth: number): Promise<void> => {
    let dirKey = dir;
    try {
      dirKey = await fs.realpath(dir);
    } catch {
      return;
    }
    if (visitedDirs.has(dirKey)) return;
    visitedDirs.add(dirKey);

    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    const subdirs: string[] = [];
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) subdirs.push(fullPath);
        continue;
      }
      if (!entry.isFile() || !HTML_FILE_PATTERN.test(entry.name)) continue;
      if (!matchesRequestedHtml(fullPath, requested)) continue;
      const candidate = await statCandidate(fullPath);
      if (candidate) candidates.push(candidate);
    }
    if (depth >= MAX_FALLBACK_WORKSPACE_DEPTH) return;
    for (const subdir of subdirs) {
      await scanDir(subdir, depth + 1);
    }
  };

  await scanDir(rootDir, 0);
  return candidates;
}

async function scanTempDirectoryMatches(
  requested: RequestedHtmlName,
): Promise<PathCandidate[]> {
  const roots = [tmpdir()];
  if (process.platform !== "win32") roots.push("/tmp");

  const candidates: PathCandidate[] = [];
  const seenCandidates = new Set<string>();
  const seenRoots = new Set<string>();

  const addCandidate = async (filePath: string) => {
    const key = path.resolve(filePath);
    if (seenCandidates.has(key)) return;
    const candidate = await statCandidate(filePath);
    if (!candidate) return;
    seenCandidates.add(key);
    candidates.push(candidate);
  };

  for (const root of roots) {
    let rootKey = root;
    try {
      rootKey = await fs.realpath(root);
    } catch {
      // Keep raw root for dedupe.
    }
    if (seenRoots.has(rootKey)) continue;
    seenRoots.add(rootKey);

    // Depth 0: check the requested relative path directly in the temp root.
    await addCandidate(path.join(root, requested.relativePath));

    let topEntries;
    try {
      topEntries = await fs.readdir(root, { withFileTypes: true });
    } catch {
      continue;
    }
    topEntries.sort((left, right) => left.name.localeCompare(right.name));

    const topDirs: string[] = [];
    for (const entry of topEntries) {
      if (!entry.isDirectory() || IGNORED_DIRS.has(entry.name)) continue;
      const subdir = path.join(root, entry.name);
      topDirs.push(subdir);
      // Depth 1: probe every top-level folder directly, regardless of sibling size.
      await addCandidate(path.join(subdir, requested.relativePath));
    }

    // Depth 2: breadth-first pass over depth-1 subdirectories with a generous cap.
    let probes = 0;
    for (const subdir of topDirs) {
      if (probes >= MAX_TEMP_DEPTH2_PROBES) break;
      probes += 1;
      let childEntries;
      try {
        childEntries = await fs.readdir(subdir, { withFileTypes: true });
      } catch {
        continue;
      }
      childEntries.sort((left, right) => left.name.localeCompare(right.name));
      for (const child of childEntries) {
        if (!child.isDirectory() || IGNORED_DIRS.has(child.name)) continue;
        if (probes >= MAX_TEMP_DEPTH2_PROBES) break;
        probes += 1;
        await addCandidate(
          path.join(subdir, child.name, requested.relativePath),
        );
      }
    }
  }
  return candidates;
}

function missingHtmlError(resolvedPath: string): string {
  return `Could not find the HTML file. Checked path: ${resolvedPath}. Try a full path or a filename found in recent chats, the workspace, or temp folders.`;
}

export async function resolveMissingHtmlPath(
  rawInput: string,
  resolvedPath: string,
  paseo: PaseoApi,
  workspaceId?: string,
  workspacePath?: string,
): Promise<MissingHtmlResolution> {
  const trimmedRaw = (rawInput ?? "").trim();
  const checkedPath = resolvedPath || trimmedRaw;
  const fail = (): MissingHtmlResolution => ({
    path: null,
    error: missingHtmlError(checkedPath),
  });
  if (!trimmedRaw) return fail();

  try {
    if (resolvedPath) {
      try {
        const stats = await fs.stat(resolvedPath);
        if (stats.isFile()) {
          return { path: resolvedPath, error: null };
        }
        return fail();
      } catch {
        // Missing at the direct location; try fallback resolution.
      }
    }

    if (isExplicitAbsoluteInput(trimmedRaw)) return fail();
    const requested = getRequestedHtmlName(trimmedRaw);
    if (!requested) return fail();

    const homeDir = homedir();
    let effectiveWorkspacePath = workspacePath?.trim()
      ? path.resolve(workspacePath)
      : null;
    if (!effectiveWorkspacePath && workspaceId) {
      effectiveWorkspacePath = await resolveWorkspaceDirectory(
        paseo,
        workspaceId,
      );
    }

    // 1. Recent workspace chats plus up to 10 recent host agents.
    const chatPaths = await collectRecentChatHtmlPaths(
      paseo,
      workspaceId,
      effectiveWorkspacePath,
      homeDir,
    );
    const chatBest = pickNewestCandidate(
      await collectMatchingCandidates(chatPaths, requested),
    );
    if (chatBest) return { path: chatBest.path, error: null };

    // 2. Recursive workspace search (depth 4, skipping build tool cache dirs).
    if (effectiveWorkspacePath) {
      const workspaceBest = pickNewestCandidate(
        await scanWorkspaceRecursive(effectiveWorkspacePath, requested),
      );
      if (workspaceBest) {
        return { path: workspaceBest.path, error: null };
      }
    }

    // 3. Shallow OS temp directory scan.
    const tempBest = pickNewestCandidate(
      await scanTempDirectoryMatches(requested),
    );
    if (tempBest) return { path: tempBest.path, error: null };

    return fail();
  } catch {
    return fail();
  }
}
