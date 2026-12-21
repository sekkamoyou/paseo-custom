import { findSvgIconProblem, type RpcInput } from "@getpaseo/plugin";
import { execFile } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import {
  access,
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  agentRenameRpc,
  projectCreateRpc,
  projectDeleteRpc,
  projectDirectoriesListRpc,
  projectDirectoryPickRpc,
  projectIconClearRpc,
  projectIconRpc,
  projectIconSetRpc,
  projectIconsBatchRpc,
  projectRenameRpc,
} from "../shared/rpc";

const execFileAsync = promisify(execFile);

const MAX_ICON_BYTES = 512 * 1024;
export const CUSTOM_ICON_MAX_PX = 64;
export const MAX_CUSTOM_ICON_SOURCE_BYTES = 10 * 1024 * 1024;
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

const CUSTOM_ICON_EXTENSION_MAP: Record<
  string,
  { readonly ext: string; readonly isSvg: boolean }
> = {
  ".svg": { ext: "svg", isSvg: true },
  ".png": { ext: "png", isSvg: false },
  ".jpg": { ext: "jpg", isSvg: false },
  ".jpeg": { ext: "jpeg", isSvg: false },
  ".webp": { ext: "webp", isSvg: false },
  ".ico": { ext: "ico", isSvg: false },
  ".gif": { ext: "gif", isSvg: false },
  ".heic": { ext: "heic", isSvg: false },
  ".heif": { ext: "heif", isSvg: false },
  ".bmp": { ext: "bmp", isSvg: false },
  ".tiff": { ext: "tiff", isSvg: false },
  ".tif": { ext: "tif", isSvg: false },
};

const DATA_URI_IMAGE_MAP: Record<
  string,
  { readonly ext: string; readonly isSvg: boolean }
> = {
  "image/svg+xml": { ext: "svg", isSvg: true },
  "image/png": { ext: "png", isSvg: false },
  "image/jpeg": { ext: "jpg", isSvg: false },
  "image/jpg": { ext: "jpg", isSvg: false },
  "image/webp": { ext: "webp", isSvg: false },
  "image/x-icon": { ext: "ico", isSvg: false },
  "image/vnd.microsoft.icon": { ext: "ico", isSvg: false },
  "image/gif": { ext: "gif", isSvg: false },
  "image/heic": { ext: "heic", isSvg: false },
  "image/heif": { ext: "heif", isSvg: false },
  "image/bmp": { ext: "bmp", isSvg: false },
  "image/tiff": { ext: "tiff", isSvg: false },
};

function getPaseoHome(): string {
  return process.env.PASEO_HOME || path.join(homedir(), ".paseo");
}

function getPluginProjectIconsDir(): string {
  return path.join(
    getPaseoHome(),
    "plugin-settings",
    "section-sidebar",
    "project-icons",
  );
}

function isValidCustomIconProjectId(projectId: string): boolean {
  return (
    projectId.length > 0 &&
    projectId !== "." &&
    /^[a-zA-Z0-9._-]+$/.test(projectId) &&
    !projectId.includes("..") &&
    !projectId.includes("/") &&
    !projectId.includes("\\")
  );
}

const ICON_FILENAME_PRIORITY = [
  "favicon.svg",
  "favicon.png",
  "apple-touch-icon.png",
  "icon.svg",
  "icon.png",
  "icon-192.png",
  "icon-128.png",
  "icon-96.png",
  "icon-72.png",
  "icon-512.png",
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

export interface ResolvedIconPayload {
  dataUri: string | null;
  svg: string | null;
}

const EMPTY_ICON: ResolvedIconPayload = { dataUri: null, svg: null };

const SAFE_SVG_STYLE_PROPERTIES = new Set([
  "fill",
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-dasharray",
  "stroke-dashoffset",
  "opacity",
  "fill-opacity",
  "stroke-opacity",
  "fill-rule",
  "clip-rule",
  "clip-path",
  "mask",
  "filter",
  "display",
  "visibility",
]);

function stripLeadingSvgProlog(rawSvg: string): string {
  let text = rawSvg.replace(/^\uFEFF/, "");
  let previous = "";
  while (text !== previous) {
    previous = text;
    text = text
      .replace(/^\s*<\?xml[\s\S]*?\?>\s*/i, "")
      .replace(/^\s*<!DOCTYPE\b(?:[^\[\]>]|\[[\s\S]*?\])*>\s*/i, "")
      .replace(/^\s*<!--[\s\S]*?-->\s*/, "");
  }
  return text.trim();
}

function extractSvgStyleBlocks(svg: string): { svg: string; cssBlocks: string[] } {
  const cssBlocks: string[] = [];
  let cleaned = svg.replace(
    /<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi,
    (_match, css: string) => {
      cssBlocks.push(css);
      return "";
    },
  );
  cleaned = cleaned.replace(/<style\b[^>]*\/>/gi, "");
  return { svg: cleaned, cssBlocks };
}

function findMatchingBraceEnd(text: string, openBraceIndex: number): number {
  let depth = 0;
  let quote: string | null = null;
  let escaped = false;
  for (let index = openBraceIndex; index < text.length; index += 1) {
    const char = text[index]!;
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return -1;
}

function scanCssForDelimiter(
  css: string,
  start: number,
  delimiters: string,
): number {
  let quote: string | null = null;
  let escaped = false;
  for (let index = start; index < css.length; index += 1) {
    const char = css[index]!;
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (delimiters.includes(char)) {
      return index;
    }
  }
  return -1;
}

function parseSvgCssDeclarations(declarationsText: string): Record<string, string> {
  const declarations: Record<string, string> = {};
  for (const rawDeclaration of declarationsText.split(";")) {
    const declaration = rawDeclaration.trim();
    if (!declaration) {
      continue;
    }
    const colonIndex = declaration.indexOf(":");
    if (colonIndex <= 0) {
      continue;
    }
    const property = declaration.slice(0, colonIndex).trim().toLowerCase();
    if (!SAFE_SVG_STYLE_PROPERTIES.has(property)) {
      continue;
    }
    const value = declaration
      .slice(colonIndex + 1)
      .replace(/!important\b/gi, "")
      .trim();
    if (!value) {
      continue;
    }
    declarations[property] = value;
  }
  return declarations;
}

function parseCssClassRules(
  cssText: string,
  classRules: Map<string, Record<string, string>>,
): void {
  const css = cssText
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  let index = 0;
  while (index < css.length) {
    while (index < css.length && /[\s;]/.test(css[index]!)) {
      index += 1;
    }
    if (index >= css.length) {
      break;
    }
    const char = css[index]!;
    if (char === "}") {
      index += 1;
      continue;
    }
    if (char === "@") {
      const delimiterIndex = scanCssForDelimiter(css, index + 1, "{;");
      if (delimiterIndex === -1) {
        break;
      }
      if (css[delimiterIndex] === ";") {
        index = delimiterIndex + 1;
        continue;
      }
      const blockEnd = findMatchingBraceEnd(css, delimiterIndex);
      if (blockEnd === -1) {
        break;
      }
      index = blockEnd + 1;
      continue;
    }

    const braceIndex = scanCssForDelimiter(css, index, "{}");
    if (braceIndex === -1) {
      break;
    }
    if (css[braceIndex] === "}") {
      index = braceIndex + 1;
      continue;
    }
    const blockEnd = findMatchingBraceEnd(css, braceIndex);
    if (blockEnd === -1) {
      break;
    }
    const selectorText = css.slice(index, braceIndex).trim();
    const declarations = parseSvgCssDeclarations(
      css.slice(braceIndex + 1, blockEnd),
    );
    index = blockEnd + 1;
    if (!selectorText || Object.keys(declarations).length === 0) {
      continue;
    }
    for (const rawSelector of selectorText.split(",")) {
      const match = rawSelector
        .trim()
        .match(/^(?:[a-zA-Z][a-zA-Z0-9_-]*)?\.([a-zA-Z_-][a-zA-Z0-9_-]*)$/);
      const className = match?.[1];
      if (!className) {
        continue;
      }
      const existing = classRules.get(className) ?? {};
      classRules.set(className, { ...existing, ...declarations });
    }
  }
}

function inlineSvgClassStyles(
  svg: string,
  classRules: ReadonlyMap<string, Record<string, string>>,
): string {
  if (classRules.size === 0) {
    return svg;
  }
  return svg.replace(/<[a-zA-Z][^>]*>/g, (tag) => {
    const classMatch = tag.match(
      /(?:^|\s)class\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
    );
    if (!classMatch) {
      return tag;
    }
    const classNames = (classMatch[1] ?? classMatch[2] ?? "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (classNames.length === 0) {
      return tag;
    }
    const merged = new Map<string, string>();
    for (const className of classNames) {
      const declarations = classRules.get(className);
      if (!declarations) {
        continue;
      }
      for (const [property, value] of Object.entries(declarations)) {
        merged.set(property, value);
      }
    }
    if (merged.size === 0) {
      return tag;
    }
    const additions: string[] = [];
    for (const [property, value] of merged) {
      if (new RegExp(`\\b${property}\\s*=`, "i").test(tag)) {
        continue;
      }
      additions.push(`${property}="${value.replace(/"/g, "&quot;")}"`);
    }
    if (additions.length === 0) {
      return tag;
    }
    const ending = tag.match(/\s*\/?\s*>$/);
    if (!ending) {
      return tag;
    }
    const insertAt = tag.length - ending[0].length;
    return `${tag.slice(0, insertAt)} ${additions.join(" ")}${tag.slice(insertAt)}`;
  });
}

function ensureRootSvgDimensions(svg: string): string {
  const rootMatch = svg.match(/^<svg\b[^>]*>/i);
  if (!rootMatch) {
    return svg;
  }
  const rootTag = rootMatch[0];
  const viewBoxMatch = rootTag.match(
    /\bviewBox\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
  );
  if (!viewBoxMatch) {
    return svg;
  }
  const parts = (viewBoxMatch[1] ?? viewBoxMatch[2] ?? "")
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean);
  if (parts.length !== 4) {
    return svg;
  }
  const widthToken = parts[2]!;
  const heightToken = parts[3]!;
  const width = Number(widthToken);
  const height = Number(heightToken);
  if (
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(height) ||
    height <= 0
  ) {
    return svg;
  }
  const additions: string[] = [];
  if (!/(?:^|\s)width\s*=/i.test(rootTag)) {
    additions.push(`width="${widthToken}"`);
  }
  if (!/(?:^|\s)height\s*=/i.test(rootTag)) {
    additions.push(`height="${heightToken}"`);
  }
  if (additions.length === 0) {
    return svg;
  }
  const ending = rootTag.match(/\s*\/?\s*>$/);
  if (!ending) {
    return svg;
  }
  const insertAt = rootTag.length - ending[0].length;
  const nextRootTag = `${rootTag.slice(0, insertAt)} ${additions.join(" ")}${rootTag.slice(insertAt)}`;
  return `${nextRootTag}${svg.slice(rootTag.length)}`;
}

function stripObsoleteRootSvgStyle(svg: string): string {
  const rootMatch = svg.match(/^<svg\b[^>]*>/i);
  if (!rootMatch) {
    return svg;
  }
  const rootTag = rootMatch[0];
  const styleMatch = rootTag.match(
    /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
  );
  if (!styleMatch) {
    return svg;
  }
  const styleValue = styleMatch[1] ?? styleMatch[2] ?? "";
  const declarations = styleValue
    .split(";")
    .map((declaration) => declaration.trim())
    .filter(Boolean);
  if (declarations.length === 0) {
    return svg;
  }
  const onlyEnableBackground = declarations.every((declaration) => {
    const colonIndex = declaration.indexOf(":");
    if (colonIndex <= 0) {
      return false;
    }
    return (
      declaration.slice(0, colonIndex).trim().toLowerCase() ===
      "enable-background"
    );
  });
  if (!onlyEnableBackground) {
    return svg;
  }
  const nextRootTag = rootTag.replace(styleMatch[0], "");
  return `${nextRootTag}${svg.slice(rootTag.length)}`;
}

/**
 * Normalizes SVG icon markup so Paseo's strict `findSvgIconProblem` validator
 * accepts real-world exports: strips prolog/comments and inlines safe CSS class
 * presentation properties. Returns null when the SVG is still invalid.
 */
export function prepareSvgForPluginIcon(rawSvg: string): string | null {
  if (typeof rawSvg !== "string" || !rawSvg.trim()) {
    return null;
  }
  const stripped = stripLeadingSvgProlog(rawSvg);
  const { svg, cssBlocks } = extractSvgStyleBlocks(stripped);
  let processed = svg.trim();
  if (cssBlocks.length > 0) {
    const classRules = new Map<string, Record<string, string>>();
    for (const cssText of cssBlocks) {
      parseCssClassRules(cssText, classRules);
    }
    processed = inlineSvgClassStyles(processed, classRules).trim();
  }
  processed = ensureRootSvgDimensions(processed);
  processed = stripObsoleteRootSvgStyle(processed);
  if (!processed || findSvgIconProblem(processed) !== null) {
    return null;
  }
  return processed;
}

export function isMobileRenderable(asset: ResolvedIconPayload): boolean {
  if (asset.svg !== null) {
    return true;
  }
  return (
    asset.dataUri !== null &&
    !asset.dataUri.startsWith("data:image/svg+xml")
  );
}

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
      svg = prepareSvgForPluginIcon(bytes.toString("utf8"));
    }
    return { dataUri, svg };
  } catch {
    return null;
  }
}

interface IconSearchCollector {
  mobile: ResolvedIconPayload | null;
  fallback: ResolvedIconPayload | null;
}

function recordIconCandidate(
  collector: IconSearchCollector,
  asset: ResolvedIconPayload | null,
): ResolvedIconPayload | null {
  if (!asset) {
    return null;
  }
  if (isMobileRenderable(asset)) {
    collector.mobile = asset;
    return asset;
  }
  if (!collector.fallback) {
    collector.fallback = asset;
  }
  return null;
}

async function findCustomPaseoIcon(
  projectId: string,
  collector: IconSearchCollector,
): Promise<ResolvedIconPayload | null> {
  const paseoHome = getPaseoHome();
  const customDirs = [
    getPluginProjectIconsDir(),
    path.join(paseoHome, "projects", "icons"),
    path.join(paseoHome, "project-icons"),
  ];
  for (const dir of customDirs) {
    for (const ext of Object.keys(MIME_BY_EXT)) {
      const candidate = path.join(dir, `${projectId}${ext}`);
      const asset = await readIconAsset(candidate);
      const mobile = recordIconCandidate(collector, asset);
      if (mobile) {
        return mobile;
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
  collector: IconSearchCollector,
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
    const mobile = recordIconCandidate(collector, asset);
    if (mobile) {
      return mobile;
    }
  }
  return null;
}

async function findIconFromHtmlOrManifest(
  rootPath: string,
  collector: IconSearchCollector,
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
        const asset = await resolveAssetHref(
          rootPath,
          htmlDir,
          href,
          collector,
        );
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
        const asset = await resolveAssetHref(
          rootPath,
          manifestDir,
          src,
          collector,
        );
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

async function findIconInDirectory(
  dir: string,
  collector: IconSearchCollector,
): Promise<ResolvedIconPayload | null> {
  for (const filename of ICON_FILENAME_PRIORITY) {
    const candidate = path.join(dir, filename);
    const asset = await readIconAsset(candidate);
    const mobile = recordIconCandidate(collector, asset);
    if (mobile) {
      return mobile;
    }
  }
  return null;
}

async function findIconByBfs(
  rootPath: string,
  collector: IconSearchCollector,
): Promise<ResolvedIconPayload | null> {
  const queue: Array<{ dir: string; depth: number }> = [{ dir: rootPath, depth: 0 }];
  let visitedDirs = 0;
  const candidates: Array<{ filePath: string; score: number }> = [];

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
          candidates.push({
            filePath: path.join(current.dir, entry.name),
            score,
          });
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

  candidates.sort((a, b) => {
    if (a.score !== b.score) {
      return a.score - b.score;
    }
    return a.filePath.localeCompare(b.filePath);
  });

  for (const candidate of candidates) {
    const asset = await readIconAsset(candidate.filePath);
    const mobile = recordIconCandidate(collector, asset);
    if (mobile) {
      return mobile;
    }
  }
  return null;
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

const PROJECT_ICON_CACHE_TTL_MS = 60_000;
const EMPTY_PROJECT_ICON_CACHE_TTL_MS = 15_000;
const PROJECT_ICON_CACHE_MAX_ENTRIES = 200;

interface ProjectIconCacheEntry {
  readonly icon: ResolvedIconPayload;
  readonly expiresAt: number;
}

const projectIconCache = new Map<string, ProjectIconCacheEntry>();

function isIconPayloadEmpty(icon: ResolvedIconPayload): boolean {
  return icon.dataUri === null && icon.svg === null;
}

function readCachedProjectIcon(cacheKey: string): ResolvedIconPayload | null {
  const entry = projectIconCache.get(cacheKey);
  if (!entry) {
    return null;
  }
  if (entry.expiresAt <= Date.now()) {
    projectIconCache.delete(cacheKey);
    return null;
  }
  // Touch so recently used entries survive eviction.
  projectIconCache.delete(cacheKey);
  projectIconCache.set(cacheKey, entry);
  return entry.icon;
}

function writeCachedProjectIcon(
  cacheKey: string,
  icon: ResolvedIconPayload,
): void {
  const now = Date.now();
  projectIconCache.delete(cacheKey);
  for (const [key, entry] of projectIconCache) {
    if (entry.expiresAt <= now) {
      projectIconCache.delete(key);
    }
  }
  while (projectIconCache.size >= PROJECT_ICON_CACHE_MAX_ENTRIES) {
    const oldestKey = projectIconCache.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    projectIconCache.delete(oldestKey);
  }
  const ttl = isIconPayloadEmpty(icon)
    ? EMPTY_PROJECT_ICON_CACHE_TTL_MS
    : PROJECT_ICON_CACHE_TTL_MS;
  projectIconCache.set(cacheKey, { icon, expiresAt: now + ttl });
}

export function invalidateProjectIconCache(projectId: string): void {
  const prefix = `${projectId}\u0000`;
  for (const key of [...projectIconCache.keys()]) {
    if (key.startsWith(prefix)) {
      projectIconCache.delete(key);
    }
  }
}

async function resolveProjectIcon({
  projectId,
  rootPath,
  hostId,
}: RpcInput<typeof projectIconRpc>): Promise<ResolvedIconPayload> {
  const ownership = await isOwnedByLocalDaemon(projectId, hostId);
  if (!ownership.local) {
    return EMPTY_ICON;
  }
  const resolvedRoot = ownership.rootPath ?? rootPath;
  const collector: IconSearchCollector = { mobile: null, fallback: null };

  const custom = await findCustomPaseoIcon(projectId, collector);
  if (custom) {
    return custom;
  }

  const fromHtml = await findIconFromHtmlOrManifest(resolvedRoot, collector);
  if (fromHtml) {
    return fromHtml;
  }

  for (const relDir of DIRECT_ICON_DIRS) {
    const dir = relDir ? path.join(resolvedRoot, relDir) : resolvedRoot;
    const found = await findIconInDirectory(dir, collector);
    if (found) {
      return found;
    }
  }

  const bfsFound = await findIconByBfs(resolvedRoot, collector);
  if (bfsFound) {
    return bfsFound;
  }
  return collector.fallback ?? EMPTY_ICON;
}

export async function getProjectIcon({
  projectId,
  rootPath,
  hostId,
}: RpcInput<typeof projectIconRpc>): Promise<ResolvedIconPayload> {
  const cacheKey = `${projectId}\0${rootPath}\0${hostId ?? ""}`;
  const cached = readCachedProjectIcon(cacheKey);
  if (cached) {
    return cached;
  }
  const icon = await resolveProjectIcon({ projectId, rootPath, hostId });
  writeCachedProjectIcon(cacheKey, icon);
  return icon;
}

const MAX_BATCH_ICON_RESPONSE_BYTES = 350 * 1024;

export async function getProjectIconsBatch({
  projects,
}: RpcInput<typeof projectIconsBatchRpc>): Promise<{
  icons: Record<string, { dataUri: string | null; svg: string | null }>;
}> {
  const icons: Record<string, { dataUri: string | null; svg: string | null }> = {};
  let totalBytes = 0;

  for (const project of projects) {
    if (Object.prototype.hasOwnProperty.call(icons, project.projectId)) {
      continue;
    }
    const resolved = await getProjectIcon(project);
    const entry = { dataUri: resolved.dataUri, svg: resolved.svg };
    const entryBytes =
      Buffer.byteLength(JSON.stringify(entry), "utf8") +
      Buffer.byteLength(project.projectId, "utf8") +
      8;
    if (totalBytes + entryBytes > MAX_BATCH_ICON_RESPONSE_BYTES) {
      continue;
    }
    totalBytes += entryBytes;
    icons[project.projectId] = entry;
  }

  return { icons };
}

type CustomIconSourceReadResult =
  | {
      readonly ok: true;
      readonly bytes: Buffer;
      readonly ext: string;
      readonly isSvg: boolean;
    }
  | { readonly ok: false; readonly error: string };

async function readCustomIconSource(input: {
  readonly dataUri?: string;
  readonly sourcePath?: string;
}): Promise<CustomIconSourceReadResult> {
  const trimmedDataUri = input.dataUri?.trim() ?? "";
  if (trimmedDataUri) {
    const match = trimmedDataUri.match(
      /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/i,
    );
    if (!match?.[1] || !match[2]) {
      return { ok: false, error: "IMAGE_TOO_LARGE_OR_UNSUPPORTED" };
    }
    const metadata = DATA_URI_IMAGE_MAP[match[1].toLowerCase()];
    if (!metadata) {
      return { ok: false, error: "IMAGE_TOO_LARGE_OR_UNSUPPORTED" };
    }
    const base64 = match[2].replace(/\s+/g, "");
    const bytes = Buffer.from(base64, "base64");
    if (
      bytes.byteLength === 0 ||
      bytes.byteLength > MAX_CUSTOM_ICON_SOURCE_BYTES
    ) {
      return { ok: false, error: "IMAGE_TOO_LARGE_OR_UNSUPPORTED" };
    }
    return { ok: true, bytes, ...metadata };
  }

  const trimmedSourcePath = input.sourcePath?.trim() ?? "";
  if (!trimmedSourcePath) {
    return { ok: false, error: "EMPTY_IMAGE_SOURCE" };
  }
  const resolvedPath = expandLocalTildePath(trimmedSourcePath, false);
  const extension = path.extname(resolvedPath).toLowerCase();
  const metadata = CUSTOM_ICON_EXTENSION_MAP[extension];
  if (!metadata) {
    return { ok: false, error: "IMAGE_TOO_LARGE_OR_UNSUPPORTED" };
  }
  try {
    const info = await stat(resolvedPath);
    if (
      !info.isFile() ||
      info.size === 0 ||
      info.size > MAX_CUSTOM_ICON_SOURCE_BYTES
    ) {
      return { ok: false, error: "IMAGE_TOO_LARGE_OR_UNSUPPORTED" };
    }
    const bytes = await readFile(resolvedPath);
    if (
      bytes.byteLength === 0 ||
      bytes.byteLength > MAX_CUSTOM_ICON_SOURCE_BYTES
    ) {
      return { ok: false, error: "IMAGE_TOO_LARGE_OR_UNSUPPORTED" };
    }
    return { ok: true, bytes, ...metadata };
  } catch {
    return { ok: false, error: "IMAGE_TOO_LARGE_OR_UNSUPPORTED" };
  }
}

async function removeCustomProjectIconFiles(projectId: string): Promise<void> {
  const dir = getPluginProjectIconsDir();
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return;
  }
  const prefix = `${projectId}.`;
  await Promise.all(
    entries
      .filter((entry) => entry.startsWith(prefix))
      .map((entry) =>
        unlink(path.join(dir, entry)).catch(() => undefined),
      ),
  );
}

export async function setProjectCustomIconImage({
  projectId,
  hostId,
  sourcePath,
  dataUri,
}: RpcInput<typeof projectIconSetRpc>): Promise<{
  ok: boolean;
  revision: string | null;
  error: string | null;
}> {
  if (!isValidCustomIconProjectId(projectId)) {
    return { ok: false, revision: null, error: "INVALID_PROJECT_ID" };
  }
  const ownership = await isOwnedByLocalDaemon(projectId, hostId);
  if (!ownership.local) {
    return { ok: false, revision: null, error: "REMOTE_UNSUPPORTED" };
  }
  const source = await readCustomIconSource({ sourcePath, dataUri });
  if (!source.ok) {
    return { ok: false, revision: null, error: source.error };
  }

  const iconDir = getPluginProjectIconsDir();
  await mkdir(iconDir, { recursive: true });

  if (source.isSvg) {
    const prepared = prepareSvgForPluginIcon(source.bytes.toString("utf8"));
    if (prepared === null) {
      return { ok: false, revision: null, error: "INVALID_SVG" };
    }
    await removeCustomProjectIconFiles(projectId);
    await writeFile(
      path.join(iconDir, `${projectId}.svg`),
      Buffer.from(prepared, "utf8"),
    );
    invalidateProjectIconCache(projectId);
    return { ok: true, revision: String(Date.now()), error: null };
  }

  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const tempInputPath = path.join(
    iconDir,
    `.${projectId}.source-${stamp}.${source.ext}`,
  );
  const tempSipsOutputPath = path.join(
    iconDir,
    `.${projectId}.sips-${stamp}.png`,
  );
  let tempFinalPath: string | null = null;

  try {
    await writeFile(tempInputPath, source.bytes);
    let finalBytes: Buffer | null = null;
    let finalExt: string | null = null;

    if (process.platform === "darwin") {
      try {
        await execFileAsync(
          "/usr/bin/sips",
          [
            "-Z",
            String(CUSTOM_ICON_MAX_PX),
            "-s",
            "format",
            "png",
            tempInputPath,
            "--out",
            tempSipsOutputPath,
          ],
          { timeout: 10_000 },
        );
        const outputInfo = await stat(tempSipsOutputPath);
        if (
          outputInfo.isFile() &&
          outputInfo.size > 0 &&
          outputInfo.size <= MAX_ICON_BYTES
        ) {
          const sipsBytes = await readFile(tempSipsOutputPath);
          if (
            sipsBytes.byteLength > 0 &&
            sipsBytes.byteLength <= MAX_ICON_BYTES
          ) {
            finalBytes = sipsBytes;
            finalExt = "png";
          }
        }
      } catch {
        // sips unavailable or failed for this format; fall back below.
      }
    }

    if (!finalBytes || !finalExt) {
      const fallbackExt = source.isSvg ? null : source.ext;
      const fallbackMime = fallbackExt ? MIME_BY_EXT[`.${fallbackExt}`] : null;
      if (
        !fallbackExt ||
        !fallbackMime ||
        source.bytes.byteLength > MAX_ICON_BYTES
      ) {
        return {
          ok: false,
          revision: null,
          error: "IMAGE_TOO_LARGE_OR_UNSUPPORTED",
        };
      }
      finalBytes = source.bytes;
      finalExt = fallbackExt;
    }

    tempFinalPath = path.join(
      iconDir,
      `.${projectId}.final-${stamp}.${finalExt}`,
    );
    await writeFile(tempFinalPath, finalBytes);
    await removeCustomProjectIconFiles(projectId);
    await rename(
      tempFinalPath,
      path.join(iconDir, `${projectId}.${finalExt}`),
    );
    tempFinalPath = null;
    invalidateProjectIconCache(projectId);
    return { ok: true, revision: String(Date.now()), error: null };
  } catch {
    return {
      ok: false,
      revision: null,
      error: "IMAGE_TOO_LARGE_OR_UNSUPPORTED",
    };
  } finally {
    await Promise.all(
      [tempInputPath, tempSipsOutputPath, tempFinalPath]
        .filter((value): value is string => Boolean(value))
        .map((filePath) => unlink(filePath).catch(() => undefined)),
    );
  }
}

export async function clearProjectCustomIconImage({
  projectId,
  hostId,
}: RpcInput<typeof projectIconClearRpc>): Promise<{
  ok: boolean;
  error: string | null;
}> {
  if (!isValidCustomIconProjectId(projectId)) {
    return { ok: false, error: "INVALID_PROJECT_ID" };
  }
  const ownership = await isOwnedByLocalDaemon(projectId, hostId);
  if (!ownership.local) {
    return { ok: false, error: "REMOTE_UNSUPPORTED" };
  }
  await removeCustomProjectIconFiles(projectId);
  invalidateProjectIconCache(projectId);
  return { ok: true, error: null };
}

export async function listProjectDirectories({
  path: rawPath,
  hostId,
  showHidden,
}: RpcInput<typeof projectDirectoriesListRpc>): Promise<{
  ok: boolean;
  currentPath: string | null;
  parentPath: string | null;
  homePath: string | null;
  entries: Array<{ name: string; path: string; isGitRepo: boolean }>;
  truncated: boolean;
  remoteUnsupported: boolean;
  error: string | null;
}> {
  const localServerId = await getLocalServerId();
  if (hostId && localServerId && hostId !== localServerId) {
    return {
      ok: false,
      currentPath: null,
      parentPath: null,
      homePath: null,
      entries: [],
      truncated: false,
      remoteUnsupported: true,
      error: "REMOTE_UNSUPPORTED",
    };
  }

  const homePath = homedir();
  const trimmed = typeof rawPath === "string" ? rawPath.trim() : "";
  const candidate = trimmed
    ? path.resolve(expandLocalTildePath(trimmed, false))
    : homePath;

  const resolveDirectory = async (target: string): Promise<string | null> => {
    try {
      const info = await stat(target);
      return info.isDirectory() ? target : null;
    } catch {
      return null;
    }
  };

  let resolvedDir = await resolveDirectory(candidate);
  if (!resolvedDir) {
    const parent = path.dirname(candidate);
    if (parent !== candidate) {
      resolvedDir = await resolveDirectory(parent);
    }
  }
  if (!resolvedDir) {
    return {
      ok: false,
      currentPath: null,
      parentPath: null,
      homePath,
      entries: [],
      truncated: false,
      remoteUnsupported: false,
      error: "NOT_A_DIRECTORY",
    };
  }

  let rawEntries;
  try {
    rawEntries = await readdir(resolvedDir, { withFileTypes: true });
  } catch {
    return {
      ok: false,
      currentPath: null,
      parentPath: null,
      homePath,
      entries: [],
      truncated: false,
      remoteUnsupported: false,
      error: "NOT_A_DIRECTORY",
    };
  }

  const directories: Array<{ name: string; path: string }> = [];
  for (const entry of rawEntries) {
    if (!showHidden && entry.name.startsWith(".")) {
      continue;
    }
    const entryPath = path.join(resolvedDir, entry.name);
    let isDirectory = entry.isDirectory();
    if (!isDirectory && entry.isSymbolicLink()) {
      try {
        const info = await stat(entryPath);
        isDirectory = info.isDirectory();
      } catch {
        isDirectory = false;
      }
    }
    if (!isDirectory) {
      continue;
    }
    directories.push({ name: entry.name, path: entryPath });
  }

  directories.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
  const truncated = directories.length > 200;
  const capped = directories.slice(0, 200);
  const entries = await Promise.all(
    capped.map(async (entry) => ({
      name: entry.name,
      path: entry.path,
      isGitRepo: await access(path.join(entry.path, ".git"))
        .then(() => true)
        .catch(() => false),
    })),
  );
  const parentDirectory = path.dirname(resolvedDir);
  const parentPath = parentDirectory !== resolvedDir ? parentDirectory : null;

  return {
    ok: true,
    currentPath: resolvedDir,
    parentPath,
    homePath,
    entries,
    truncated,
    remoteUnsupported: false,
    error: null,
  };
}

const OS_FOLDER_PICKER_TIMEOUT_MS = 5 * 60 * 1000;

const MACOS_PICK_FOLDER_SCRIPT = `on run argv
  set promptText to item 1 of argv
  activate
  if (count of argv) >= 2 then
    set defaultDir to POSIX file (item 2 of argv)
    POSIX path of (choose folder with prompt promptText default location defaultDir)
  else
    POSIX path of (choose folder with prompt promptText)
  end if
end run`;

export function normalizePickedDirectoryPath(rawPath: string): string | null {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return null;
  }
  if (/^\/+$/.test(trimmed)) {
    return "/";
  }
  if (/^[a-zA-Z]:[\\/]$/.test(trimmed)) {
    return trimmed;
  }
  const looksLikeWindowsPath =
    process.platform === "win32" ||
    /^[a-zA-Z]:/.test(trimmed) ||
    trimmed.startsWith("\\\\");
  const stripped = looksLikeWindowsPath
    ? trimmed.replace(/[\\/]+$/, "")
    : trimmed.replace(/\/+$/, "");
  if (!stripped) {
    return null;
  }
  if (/^[a-zA-Z]:$/.test(stripped)) {
    return `${stripped}\\`;
  }
  return stripped;
}

export function isOsascriptCancelError(err: unknown): boolean {
  if (!err) {
    return false;
  }
  const record =
    typeof err === "object"
      ? (err as { stderr?: unknown; message?: unknown })
      : null;
  const parts: string[] = [];
  if (record && typeof record.stderr === "string") {
    parts.push(record.stderr);
  } else if (Buffer.isBuffer(record?.stderr)) {
    parts.push(record.stderr.toString("utf8"));
  }
  if (record && typeof record.message === "string") {
    parts.push(record.message);
  }
  if (err instanceof Error) {
    parts.push(err.message);
  } else if (typeof err === "string") {
    parts.push(err);
  }
  const text = parts.join("\n").toLowerCase();
  return text.includes("-128") || text.includes("user canceled");
}

function extractExecStdout(result: unknown): string {
  if (typeof result === "string") {
    return result;
  }
  if (result && typeof result === "object" && "stdout" in result) {
    const stdout = (result as { stdout?: unknown }).stdout;
    if (typeof stdout === "string") {
      return stdout;
    }
    if (Buffer.isBuffer(stdout)) {
      return stdout.toString("utf8");
    }
  }
  return "";
}

function isExecEnoent(err: unknown): boolean {
  if (!err || typeof err !== "object") {
    return false;
  }
  const record = err as { code?: unknown; message?: unknown };
  return (
    record.code === "ENOENT" ||
    (typeof record.message === "string" && record.message.includes("ENOENT"))
  );
}

function isExecCancelExitCode(err: unknown): boolean {
  if (!err || typeof err !== "object") {
    return false;
  }
  const code = (err as { code?: unknown }).code;
  return code === 1 || code === "1";
}

export async function pickProjectDirectory({
  initialPath,
  hostId,
  prompt,
}: RpcInput<typeof projectDirectoryPickRpc>): Promise<{
  ok: boolean;
  path: string | null;
  cancelled: boolean;
  remoteUnsupported: boolean;
  unsupported: boolean;
  error: string | null;
}> {
  const localServerId = await getLocalServerId();
  if (hostId && localServerId && hostId !== localServerId) {
    return {
      ok: false,
      path: null,
      cancelled: false,
      remoteUnsupported: true,
      unsupported: false,
      error: "REMOTE_UNSUPPORTED",
    };
  }

  const promptText =
    typeof prompt === "string" && prompt.trim().length > 0
      ? prompt.trim()
      : "Choose project folder";

  let defaultDir: string | null = null;
  const trimmedInitialPath =
    typeof initialPath === "string" ? initialPath.trim() : "";
  if (trimmedInitialPath) {
    const candidate = path.resolve(
      expandLocalTildePath(trimmedInitialPath, false),
    );
    const resolveDirectory = async (target: string): Promise<string | null> => {
      try {
        const info = await stat(target);
        return info.isDirectory() ? target : null;
      } catch {
        return null;
      }
    };
    defaultDir = await resolveDirectory(candidate);
    if (!defaultDir) {
      const parent = path.dirname(candidate);
      if (parent !== candidate) {
        defaultDir = await resolveDirectory(parent);
      }
    }
  }

  if (process.platform === "darwin") {
    try {
      const result = await execFileAsync(
        "osascript",
        [
          "-e",
          MACOS_PICK_FOLDER_SCRIPT,
          promptText,
          ...(defaultDir ? [defaultDir] : []),
        ],
        { timeout: OS_FOLDER_PICKER_TIMEOUT_MS },
      );
      const picked = normalizePickedDirectoryPath(extractExecStdout(result));
      if (!picked) {
        return {
          ok: false,
          path: null,
          cancelled: false,
          remoteUnsupported: false,
          unsupported: true,
          error: "OS_PICKER_UNAVAILABLE",
        };
      }
      return {
        ok: true,
        path: picked,
        cancelled: false,
        remoteUnsupported: false,
        unsupported: false,
        error: null,
      };
    } catch (err) {
      if (isOsascriptCancelError(err)) {
        return {
          ok: false,
          path: null,
          cancelled: true,
          remoteUnsupported: false,
          unsupported: false,
          error: null,
        };
      }
      return {
        ok: false,
        path: null,
        cancelled: false,
        remoteUnsupported: false,
        unsupported: true,
        error: sanitizeCliError(err, "OS_PICKER_UNAVAILABLE"),
      };
    }
  }

  if (process.platform === "win32") {
    const powershellScript = [
      "Add-Type -AssemblyName System.Windows.Forms",
      "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog",
      "if ($env:PASEO_PICK_PROMPT) { $dialog.Description = $env:PASEO_PICK_PROMPT }",
      "if ($env:PASEO_PICK_INITIAL_DIR) { $dialog.SelectedPath = $env:PASEO_PICK_INITIAL_DIR }",
      "if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }",
    ].join("; ");
    try {
      const result = await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-STA", "-Command", powershellScript],
        {
          timeout: OS_FOLDER_PICKER_TIMEOUT_MS,
          env: {
            ...process.env,
            PASEO_PICK_INITIAL_DIR: defaultDir ?? "",
            PASEO_PICK_PROMPT: promptText,
          },
        },
      );
      const picked = normalizePickedDirectoryPath(extractExecStdout(result));
      if (!picked) {
        return {
          ok: false,
          path: null,
          cancelled: true,
          remoteUnsupported: false,
          unsupported: false,
          error: null,
        };
      }
      return {
        ok: true,
        path: picked,
        cancelled: false,
        remoteUnsupported: false,
        unsupported: false,
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        path: null,
        cancelled: false,
        remoteUnsupported: false,
        unsupported: true,
        error: sanitizeCliError(err, "OS_PICKER_UNAVAILABLE"),
      };
    }
  }

  if (process.platform === "linux") {
    const zenityArgs = [
      "--file-selection",
      "--directory",
      ...(defaultDir ? [`--filename=${defaultDir}/`] : []),
      ...(promptText ? ["--title", promptText] : []),
    ];
    const kdialogArgs = [
      "--getexistingdirectory",
      ...(defaultDir ? [defaultDir] : []),
      ...(promptText ? ["--title", promptText] : []),
    ];

    const runLinuxPicker = async (
      bin: string,
      args: string[],
    ): Promise<{
      ok: boolean;
      path: string | null;
      cancelled: boolean;
      remoteUnsupported: boolean;
      unsupported: boolean;
      error: string | null;
    }> => {
      const result = await execFileAsync(bin, args, {
        timeout: OS_FOLDER_PICKER_TIMEOUT_MS,
      });
      const picked = normalizePickedDirectoryPath(extractExecStdout(result));
      if (!picked) {
        return {
          ok: false,
          path: null,
          cancelled: true,
          remoteUnsupported: false,
          unsupported: false,
          error: null,
        };
      }
      return {
        ok: true,
        path: picked,
        cancelled: false,
        remoteUnsupported: false,
        unsupported: false,
        error: null,
      };
    };

    try {
      return await runLinuxPicker("zenity", zenityArgs);
    } catch (err) {
      if (isExecCancelExitCode(err)) {
        return {
          ok: false,
          path: null,
          cancelled: true,
          remoteUnsupported: false,
          unsupported: false,
          error: null,
        };
      }
      const zenityEnoent = isExecEnoent(err);
      try {
        return await runLinuxPicker("kdialog", kdialogArgs);
      } catch (kdErr) {
        if (isExecCancelExitCode(kdErr)) {
          return {
            ok: false,
            path: null,
            cancelled: true,
            remoteUnsupported: false,
            unsupported: false,
            error: null,
          };
        }
        if (zenityEnoent && isExecEnoent(kdErr)) {
          return {
            ok: false,
            path: null,
            cancelled: false,
            remoteUnsupported: false,
            unsupported: true,
            error: "OS_PICKER_UNAVAILABLE",
          };
        }
        return {
          ok: false,
          path: null,
          cancelled: false,
          remoteUnsupported: false,
          unsupported: true,
          error: sanitizeCliError(kdErr, "OS_PICKER_UNAVAILABLE"),
        };
      }
    }
  }

  return {
    ok: false,
    path: null,
    cancelled: false,
    remoteUnsupported: false,
    unsupported: true,
    error: "OS_PICKER_UNAVAILABLE",
  };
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
