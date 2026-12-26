import { existsSync, promises as fs } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import {
  buildNavigationBridgeScript,
  buildRuntimeAssetBridgeScript,
  decodeHtmlEntities,
  extractExternalOrigin,
  extractHtmlTitle,
  getMimeTypeForPath,
  normalizeInputFilePath,
} from "../shared/preview-logic";

export interface BundleHtmlOptions {
  maxAssetBytes?: number;
  maxTotalBytes?: number;
  workspacePath?: string;
}

export interface SkippedAsset {
  ref: string;
  reason: string;
}

export interface LocalHtmlAssetResult {
  ok: boolean;
  mimeType: string;
  base64: string;
  byteLength: number;
  error: string | null;
}

export interface BundleHtmlResult {
  html: string;
  title: string;
  mtimeMs: number;
  byteLength: number;
  assetCount: number;
  skipped: SkippedAsset[];
  externalResourceOrigins: string[];
}

const DEFAULT_MAX_ASSET_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_BYTES = 15 * 1024 * 1024;
const MAX_IMPORT_DEPTH = 3;

interface RefBase {
  dir: string;
  url: string | null;
}

interface ResolveContext {
  htmlDir: string;
  workspacePath: string | null;
}

interface BundleContext extends RefBase, ResolveContext {
  maxAssetBytes: number;
  maxTotalBytes: number;
  remainingBytes: number;
  assetCount: number;
  skipped: SkippedAsset[];
  skippedKeys: Set<string>;
  externalOrigins: Set<string>;
  cache: Map<string, Buffer>;
}

type ResolvedReference =
  | { kind: "local"; filePath: string }
  | { kind: "external"; url: string; rewrite?: boolean }
  | { kind: "ignore" };

function escapeCssUnquotedUrl(url: string): string {
  return url.replace(/[\s()"'\\]/g, (character) => {
    const code = character.charCodeAt(0).toString(16).toUpperCase();
    return `%${code.padStart(2, "0")}`;
  });
}

function decodeUriSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function stripQueryHash(value: string): string {
  let end = value.length;
  const query = value.indexOf("?");
  const hash = value.indexOf("#");
  if (query >= 0 && query < end) end = query;
  if (hash >= 0 && hash < end) end = hash;
  return value.slice(0, end);
}

function recordSkip(ctx: BundleContext, ref: string, reason: string): void {
  const key = `${ref}\u0000${reason}`;
  if (ctx.skippedKeys.has(key)) return;
  ctx.skippedKeys.add(key);
  ctx.skipped.push({ ref, reason });
}

function recordExternal(ctx: BundleContext, url: string): void {
  const origin = extractExternalOrigin(url);
  if (origin) ctx.externalOrigins.add(origin);
}

function consumeBudget(
  ctx: BundleContext,
  amount: number,
  ref: string,
): boolean {
  if (!Number.isFinite(amount) || amount < 0) return true;
  if (amount > ctx.remainingBytes) {
    recordSkip(ctx, ref, "exceeds total bundle size");
    return false;
  }
  ctx.remainingBytes -= amount;
  return true;
}

function pathExistsSync(filePath: string): boolean {
  try {
    return existsSync(filePath);
  } catch {
    return false;
  }
}

function resolveLocalFilePath(
  cleanPath: string,
  base: RefBase,
  context?: ResolveContext,
): string {
  if (!cleanPath.startsWith("/")) {
    return path.resolve(base.dir, cleanPath);
  }

  const exactPath = path.resolve(base.dir, cleanPath);
  if (pathExistsSync(exactPath)) {
    return exactPath;
  }

  const stripped = cleanPath.replace(/^\/+/, "");
  const candidates: string[] = [];
  const addCandidate = (directory: string | null | undefined) => {
    if (!directory) return;
    const candidate = path.resolve(directory, stripped);
    if (!candidates.includes(candidate)) candidates.push(candidate);
  };

  addCandidate(base.dir);
  if (context) {
    addCandidate(context.htmlDir);
    if (context.workspacePath) {
      addCandidate(context.workspacePath);
      addCandidate(path.join(context.workspacePath, "public"));
      addCandidate(path.join(context.workspacePath, "dist"));
    }
  }

  for (const candidate of candidates) {
    if (pathExistsSync(candidate)) return candidate;
  }
  return candidates[0] ?? path.resolve(base.dir, stripped);
}

function resolveReference(
  ref: string,
  base: RefBase,
  context?: ResolveContext,
): ResolvedReference {
  const value = decodeHtmlEntities((ref ?? "").trim());
  if (!value || value.startsWith("#")) return { kind: "ignore" };
  if (value.startsWith("//")) {
    return { kind: "external", url: `https:${value}` };
  }
  if (/^https?:\/\//i.test(value)) {
    return { kind: "external", url: value };
  }
  if (/^file:/i.test(value)) {
    const normalized = normalizeInputFilePath(value, homedir());
    if (!normalized) return { kind: "ignore" };
    return { kind: "local", filePath: path.normalize(normalized) };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
    return { kind: "ignore" };
  }
  if (base.url) {
    try {
      const resolved = new URL(value, base.url);
      if (resolved.protocol === "http:" || resolved.protocol === "https:") {
        return { kind: "external", url: resolved.href, rewrite: true };
      }
    } catch {
      // Fall through to ignore.
    }
    return { kind: "ignore" };
  }
  const clean = decodeUriSafe(stripQueryHash(value));
  if (!clean) return { kind: "ignore" };
  return {
    kind: "local",
    filePath: resolveLocalFilePath(clean, base, context),
  };
}

export async function loadLocalHtmlAsset(
  baseFilePath: string,
  ref: string,
  options: { workspacePath?: string; maxAssetBytes?: number } = {},
): Promise<LocalHtmlAssetResult> {
  const fail = (error: string): LocalHtmlAssetResult => ({
    ok: false,
    mimeType: "",
    base64: "",
    byteLength: 0,
    error,
  });

  try {
    const trimmedRef = (ref ?? "").trim();
    if (!trimmedRef) return fail("Empty asset reference.");
    const workspacePath = options.workspacePath?.trim()
      ? path.resolve(options.workspacePath)
      : null;
    const normalizedBase =
      normalizeInputFilePath(baseFilePath, homedir(), workspacePath ?? undefined) ||
      baseFilePath;
    if (!normalizedBase || !normalizedBase.trim()) {
      return fail("Missing base file path.");
    }
    const basePath = path.resolve(normalizedBase);
    const htmlDir = path.dirname(basePath);
    const resolved = resolveReference(
      trimmedRef,
      { dir: htmlDir, url: null },
      { htmlDir, workspacePath },
    );
    if (resolved.kind === "external") {
      return fail("Only local assets can be loaded.");
    }
    if (resolved.kind === "ignore") {
      return fail("Unsupported or non-local asset reference.");
    }
    const maxAssetBytes = Math.max(
      0,
      options.maxAssetBytes ?? DEFAULT_MAX_ASSET_BYTES,
    );
    let stats;
    try {
      stats = await fs.stat(resolved.filePath);
    } catch {
      return fail("Asset not found.");
    }
    if (!stats.isFile()) return fail("Not a regular file.");
    if (stats.size > maxAssetBytes) {
      return fail(`Asset exceeds maximum size of ${maxAssetBytes} bytes.`);
    }
    let bytes: Buffer;
    try {
      bytes = await fs.readFile(resolved.filePath);
    } catch {
      return fail("Asset could not be read.");
    }
    if (bytes.byteLength > maxAssetBytes) {
      return fail(`Asset exceeds maximum size of ${maxAssetBytes} bytes.`);
    }
    return {
      ok: true,
      mimeType: getMimeTypeForPath(resolved.filePath),
      base64: bytes.toString("base64"),
      byteLength: bytes.byteLength,
      error: null,
    };
  } catch (error) {
    return fail(
      error instanceof Error && error.message
        ? error.message
        : "Asset could not be loaded.",
    );
  }
}

async function loadLocalFile(
  filePath: string,
  ref: string,
  ctx: BundleContext,
): Promise<Buffer | null> {
  const cached = ctx.cache.get(filePath);
  if (cached) return cached;

  let stats;
  try {
    stats = await fs.stat(filePath);
  } catch {
    recordSkip(ctx, ref, "missing");
    return null;
  }
  if (!stats.isFile()) {
    recordSkip(ctx, ref, "not a file");
    return null;
  }
  if (stats.size > ctx.maxAssetBytes) {
    recordSkip(ctx, ref, "exceeds max asset size");
    return null;
  }
  let bytes: Buffer;
  try {
    bytes = await fs.readFile(filePath);
  } catch {
    recordSkip(ctx, ref, "unreadable");
    return null;
  }
  if (bytes.byteLength > ctx.maxAssetBytes) {
    recordSkip(ctx, ref, "exceeds max asset size");
    return null;
  }
  ctx.cache.set(filePath, bytes);
  return bytes;
}

async function inlineBinaryAsset(
  filePath: string,
  ref: string,
  ctx: BundleContext,
): Promise<string | null> {
  const bytes = await loadLocalFile(filePath, ref, ctx);
  if (!bytes) return null;
  const mime = getMimeTypeForPath(filePath);
  const dataUri = `data:${mime};base64,${bytes.toString("base64")}`;
  if (!consumeBudget(ctx, dataUri.length, ref)) return null;
  ctx.assetCount += 1;
  return dataUri;
}

async function processCss(
  css: string,
  base: RefBase,
  ctx: BundleContext,
  depth: number,
  stack: ReadonlySet<string>,
): Promise<string> {
  const importPattern =
    /@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)|"([^"]*)"|'([^']*)')\s*([^;{}]*);?/gi;
  const placeholderPrefix = "\uE000remote-preview-import-";
  const imports: string[] = [];
  let afterImports = "";
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  importPattern.lastIndex = 0;

  while ((match = importPattern.exec(css))) {
    afterImports += css.slice(lastIndex, match.index);
    lastIndex = importPattern.lastIndex;
    const rawRef = (
      match[1] ??
      match[2] ??
      match[3] ??
      match[4] ??
      match[5] ??
      ""
    ).trim();
    const media = (match[6] ?? "").trim();
    if (!rawRef) {
      afterImports += match[0];
      continue;
    }
    const resolved = resolveReference(rawRef, base, ctx);
    if (resolved.kind === "external") {
      recordExternal(ctx, resolved.url);
      if (resolved.rewrite) {
        const mediaText = media ? ` ${media}` : "";
        afterImports += `@import url(${escapeCssUnquotedUrl(resolved.url)})${mediaText};`;
      } else {
        afterImports += match[0];
      }
      continue;
    }
    if (resolved.kind === "ignore") {
      afterImports += match[0];
      continue;
    }
    if (depth >= MAX_IMPORT_DEPTH) {
      recordSkip(ctx, rawRef, "max @import depth exceeded");
      continue;
    }
    if (stack.has(resolved.filePath)) {
      recordSkip(ctx, rawRef, "circular @import");
      continue;
    }
    const bytes = await loadLocalFile(resolved.filePath, rawRef, ctx);
    if (!bytes) continue;
    if (!consumeBudget(ctx, bytes.byteLength, rawRef)) continue;
    const nextStack = new Set(stack);
    nextStack.add(resolved.filePath);
    const nextBase: RefBase = {
      dir: path.dirname(resolved.filePath),
      url: null,
    };
    const imported = await processCss(
      bytes.toString("utf8"),
      nextBase,
      ctx,
      depth + 1,
      nextStack,
    );
    ctx.assetCount += 1;
    const wrapped = media ? `@media ${media} {\n${imported}\n}` : imported;
    const placeholder = `${placeholderPrefix}${imports.length}\uE001`;
    imports.push(wrapped);
    afterImports += placeholder;
  }
  afterImports += css.slice(lastIndex);

  const urlPattern = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)/gi;
  let withUrls = "";
  lastIndex = 0;
  urlPattern.lastIndex = 0;
  while ((match = urlPattern.exec(afterImports))) {
    withUrls += afterImports.slice(lastIndex, match.index);
    lastIndex = urlPattern.lastIndex;
    const rawRef = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (!rawRef || rawRef.startsWith("#")) {
      withUrls += match[0];
      continue;
    }
    const resolved = resolveReference(rawRef, base, ctx);
    if (resolved.kind === "external") {
      recordExternal(ctx, resolved.url);
      withUrls += resolved.rewrite
        ? `url(${escapeCssUnquotedUrl(resolved.url)})`
        : match[0];
      continue;
    }
    if (resolved.kind === "ignore") {
      withUrls += match[0];
      continue;
    }
    const dataUri = await inlineBinaryAsset(resolved.filePath, rawRef, ctx);
    withUrls += dataUri ? `url(${dataUri})` : match[0];
  }
  withUrls += afterImports.slice(lastIndex);

  let output = withUrls;
  for (let index = 0; index < imports.length; index += 1) {
    output = output.replace(
      `${placeholderPrefix}${index}\uE001`,
      imports[index] ?? "",
    );
  }
  return output;
}

interface HtmlAttr {
  name: string;
  value: string | null;
  quote: string;
}

function parseAttrs(text: string): HtmlAttr[] {
  const attrs: HtmlAttr[] = [];
  const pattern =
    /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const name = match[1] ?? "";
    if (!name) continue;
    if (match[2] !== undefined) {
      attrs.push({ name, value: match[2], quote: '"' });
    } else if (match[3] !== undefined) {
      attrs.push({ name, value: match[3], quote: "'" });
    } else if (match[4] !== undefined) {
      attrs.push({ name, value: match[4], quote: '"' });
    } else {
      attrs.push({ name, value: null, quote: "" });
    }
  }
  return attrs;
}

function serializeAttrs(attrs: readonly HtmlAttr[]): string {
  let output = "";
  for (const attr of attrs) {
    if (attr.value === null) {
      output += ` ${attr.name}`;
      continue;
    }
    const quote = attr.quote || '"';
    output += ` ${attr.name}=${quote}${attr.value}${quote}`;
  }
  return output;
}

function findAttr(
  attrs: readonly HtmlAttr[],
  name: string,
): HtmlAttr | undefined {
  const target = name.toLowerCase();
  return attrs.find((attr) => attr.name.toLowerCase() === target);
}

function setAttrValue(attr: HtmlAttr, value: string): void {
  attr.value = value;
  if (!attr.quote) attr.quote = '"';
}

function parseSrcset(
  value: string,
): { url: string; descriptor: string }[] {
  const candidates: { url: string; descriptor: string }[] = [];
  const pattern =
    /\s*(data:[^\s]+|[^\s,]+)(?:\s+(\d+(?:\.\d+)?[wx]))?\s*(?:,|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(value))) {
    if (!match[0]) {
      pattern.lastIndex += 1;
      if (pattern.lastIndex > value.length) break;
      continue;
    }
    const url = match[1] ?? "";
    if (url) candidates.push({ url, descriptor: match[2] ?? "" });
    if (pattern.lastIndex >= value.length) break;
  }
  return candidates;
}

function formatSrcset(
  candidates: readonly { url: string; descriptor: string }[],
): string {
  return candidates
    .map((candidate) =>
      candidate.descriptor
        ? `${candidate.url} ${candidate.descriptor}`
        : candidate.url,
    )
    .join(", ");
}

async function rewriteAssetAttr(
  attrs: HtmlAttr[],
  name: string,
  ctx: BundleContext,
): Promise<void> {
  const attr = findAttr(attrs, name);
  if (!attr || attr.value === null) return;
  const ref = attr.value.trim();
  if (!ref) return;
  const resolved = resolveReference(ref, { dir: ctx.dir, url: ctx.url }, ctx);
  if (resolved.kind === "external") {
    recordExternal(ctx, resolved.url);
    if (resolved.rewrite) setAttrValue(attr, resolved.url);
    return;
  }
  if (resolved.kind !== "local") return;
  const dataUri = await inlineBinaryAsset(resolved.filePath, ref, ctx);
  if (dataUri) setAttrValue(attr, dataUri);
}

async function rewriteSrcsetAttr(
  attrs: HtmlAttr[],
  name: string,
  ctx: BundleContext,
): Promise<void> {
  const attr = findAttr(attrs, name);
  if (!attr || attr.value === null) return;
  const candidates = parseSrcset(attr.value);
  if (candidates.length === 0) return;
  let changed = false;
  const next: { url: string; descriptor: string }[] = [];
  for (const candidate of candidates) {
    const resolved = resolveReference(
      candidate.url,
      {
        dir: ctx.dir,
        url: ctx.url,
      },
      ctx,
    );
    if (resolved.kind === "external") {
      recordExternal(ctx, resolved.url);
      if (resolved.rewrite) {
        next.push({ url: resolved.url, descriptor: candidate.descriptor });
        changed = true;
      } else {
        next.push(candidate);
      }
      continue;
    }
    if (resolved.kind !== "local") {
      next.push(candidate);
      continue;
    }
    const dataUri = await inlineBinaryAsset(
      resolved.filePath,
      candidate.url,
      ctx,
    );
    if (dataUri) {
      next.push({ url: dataUri, descriptor: candidate.descriptor });
      changed = true;
    } else {
      next.push(candidate);
    }
  }
  if (changed) setAttrValue(attr, formatSrcset(next));
}

async function rewriteStyleAttr(
  attrs: HtmlAttr[],
  ctx: BundleContext,
): Promise<void> {
  const styleAttr = findAttr(attrs, "style");
  if (!styleAttr || styleAttr.value === null) return;
  const processed = await processCss(
    styleAttr.value,
    { dir: ctx.dir, url: ctx.url },
    ctx,
    0,
    new Set(),
  );
  if (processed !== styleAttr.value) {
    setAttrValue(styleAttr, processed);
  }
}

async function rewriteLinkTag(
  attrs: HtmlAttr[],
  ctx: BundleContext,
): Promise<string | null> {
  const relAttr = findAttr(attrs, "rel");
  const rel = (relAttr?.value ?? "").toLowerCase();
  const hrefAttr = findAttr(attrs, "href");
  if (!hrefAttr || hrefAttr.value === null) return null;
  const href = hrefAttr.value.trim();
  if (!href) return null;
  const relTokens = rel.split(/\s+/).filter(Boolean);
  const isStylesheet = relTokens.includes("stylesheet");
  const isIcon = rel.includes("icon");

  if (isStylesheet) {
    const resolved = resolveReference(
      href,
      { dir: ctx.dir, url: ctx.url },
      ctx,
    );
    if (resolved.kind === "external") {
      recordExternal(ctx, resolved.url);
      if (resolved.rewrite) setAttrValue(hrefAttr, resolved.url);
      return null;
    }
    if (resolved.kind !== "local") return null;
    const bytes = await loadLocalFile(resolved.filePath, href, ctx);
    if (!bytes) return null;
    if (!consumeBudget(ctx, bytes.byteLength, href)) return null;
    ctx.assetCount += 1;
    const stack = new Set<string>([resolved.filePath]);
    const processed = await processCss(
      bytes.toString("utf8"),
      { dir: path.dirname(resolved.filePath), url: null },
      ctx,
      0,
      stack,
    );
    const mediaAttr = findAttr(attrs, "media");
    const mediaText =
      mediaAttr && mediaAttr.value !== null
        ? ` media=${mediaAttr.quote || '"'}${mediaAttr.value}${mediaAttr.quote || '"'}`
        : "";
    return `<style${mediaText}>${processed}</style>`;
  }

  if (isIcon) {
    await rewriteAssetAttr(attrs, "href", ctx);
  }
  return null;
}

async function rewriteScriptToken(
  attrsText: string,
  inner: string,
  ctx: BundleContext,
): Promise<string> {
  const attrs = parseAttrs(attrsText);
  const srcAttr = findAttr(attrs, "src");
  if (!srcAttr || srcAttr.value === null) {
    return `<script${attrsText}>${inner}</script>`;
  }
  const ref = srcAttr.value.trim();
  if (!ref) {
    return `<script${attrsText}>${inner}</script>`;
  }
  const resolved = resolveReference(ref, { dir: ctx.dir, url: ctx.url }, ctx);
  if (resolved.kind === "external") {
    recordExternal(ctx, resolved.url);
    if (!resolved.rewrite) {
      return `<script${attrsText}>${inner}</script>`;
    }
    setAttrValue(srcAttr, resolved.url);
    return `<script${serializeAttrs(attrs)}>${inner}</script>`;
  }
  if (resolved.kind !== "local") {
    return `<script${attrsText}>${inner}</script>`;
  }
  const bytes = await loadLocalFile(resolved.filePath, ref, ctx);
  if (!bytes) {
    return `<script${attrsText}>${inner}</script>`;
  }
  if (!consumeBudget(ctx, bytes.byteLength, ref)) {
    return `<script${attrsText}>${inner}</script>`;
  }
  const remaining = attrs.filter((attr) => attr.name.toLowerCase() !== "src");
  const body = bytes
    .toString("utf8")
    .replace(/<\/script/gi, "<\\/script");
  ctx.assetCount += 1;
  return `<script${serializeAttrs(remaining)}>${body}</script>`;
}

async function rewriteTagToken(
  token: string,
  ctx: BundleContext,
): Promise<string> {
  if (!token.startsWith("<") || token.startsWith("</") || token.startsWith("<!")) {
    return token;
  }
  const selfClosing = /\/\s*>$/.test(token);
  const inner = token.slice(1, token.length - (selfClosing ? 2 : 1)).trimEnd();
  const nameMatch = /^([a-zA-Z][\w:-]*)/.exec(inner);
  if (!nameMatch) return token;
  const rawName = nameMatch[1] ?? "";
  const tagName = rawName.toLowerCase();
  const attrs = parseAttrs(inner.slice(rawName.length));

  if (tagName === "link") {
    const replacement = await rewriteLinkTag(attrs, ctx);
    if (replacement !== null) return replacement;
  }

  await rewriteStyleAttr(attrs, ctx);

  if (tagName === "img") {
    await rewriteAssetAttr(attrs, "src", ctx);
    await rewriteSrcsetAttr(attrs, "srcset", ctx);
  } else if (tagName === "source") {
    await rewriteAssetAttr(attrs, "src", ctx);
    await rewriteSrcsetAttr(attrs, "srcset", ctx);
  } else if (tagName === "video") {
    await rewriteAssetAttr(attrs, "src", ctx);
    await rewriteAssetAttr(attrs, "poster", ctx);
  } else if (tagName === "audio") {
    await rewriteAssetAttr(attrs, "src", ctx);
  } else if (tagName === "image") {
    await rewriteAssetAttr(attrs, "href", ctx);
    await rewriteAssetAttr(attrs, "xlink:href", ctx);
  }

  return `<${rawName}${serializeAttrs(attrs)}${selfClosing ? " /" : ""}>`;
}

async function extractBaseHref(
  html: string,
): Promise<{ htmlWithoutBase: string; baseHref: string | null }> {
  let baseHref: string | null = null;
  const pattern = /<base\b([^>]*)>/gi;
  const htmlWithoutBase = html.replace(
    pattern,
    (_match, attrsText: string) => {
      if (baseHref === null) {
        const attrs = parseAttrs(attrsText);
        const hrefAttr = findAttr(attrs, "href");
        if (hrefAttr && hrefAttr.value !== null) {
          const decoded = decodeHtmlEntities(hrefAttr.value.trim());
          if (decoded) baseHref = decoded;
        }
      }
      return "";
    },
  );
  return { htmlWithoutBase, baseHref };
}

async function resolveDocumentBase(
  htmlDir: string,
  baseHref: string | null,
): Promise<RefBase> {
  if (!baseHref) return { dir: htmlDir, url: null };
  if (/^https?:\/\//i.test(baseHref) || baseHref.startsWith("//")) {
    return {
      dir: htmlDir,
      url: baseHref.startsWith("//") ? `https:${baseHref}` : baseHref,
    };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(baseHref)) {
    return { dir: htmlDir, url: null };
  }
  const clean = stripQueryHash(decodeUriSafe(baseHref));
  if (!clean) return { dir: htmlDir, url: null };
  const resolved = path.resolve(htmlDir, clean);
  if (baseHref.endsWith("/") || clean.endsWith("/")) {
    return { dir: resolved, url: null };
  }
  try {
    const stats = await fs.stat(resolved);
    if (stats.isDirectory()) return { dir: resolved, url: null };
  } catch {
    // Fall through to heuristics.
  }
  return {
    dir: path.extname(resolved) ? path.dirname(resolved) : resolved,
    url: null,
  };
}

const HTML_TOKEN_PATTERN =
  /<!--[\s\S]*?-->|<style\b([^>]*)>([\s\S]*?)<\/style\s*>|<script\b([^>]*)>([\s\S]*?)<\/script\s*>|<\/?[a-zA-Z][^>]*>/gi;

async function transformHtml(
  html: string,
  ctx: BundleContext,
): Promise<string> {
  let output = "";
  let lastIndex = 0;
  const pattern = new RegExp(HTML_TOKEN_PATTERN.source, "gi");
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(html))) {
    output += html.slice(lastIndex, match.index);
    lastIndex = pattern.lastIndex;
    const token = match[0];

    if (token.startsWith("<!--")) {
      output += token;
      continue;
    }
    if (match[1] !== undefined && match[2] !== undefined) {
      const processed = await processCss(
        match[2],
        { dir: ctx.dir, url: ctx.url },
        ctx,
        0,
        new Set(),
      );
      output += `<style${match[1]}>${processed}</style>`;
      continue;
    }
    if (match[3] !== undefined && match[4] !== undefined) {
      output += await rewriteScriptToken(match[3], match[4], ctx);
      continue;
    }
    output += await rewriteTagToken(token, ctx);
  }
  output += html.slice(lastIndex);
  return output;
}

function injectRuntimeAssetBridge(html: string): string {
  if (html.includes("data-remote-preview-assets")) return html;
  const bridge = buildRuntimeAssetBridgeScript();

  const firstScriptMatch = /<script\b/i.exec(html);
  const firstScriptIndex =
    firstScriptMatch && firstScriptMatch.index !== undefined
      ? firstScriptMatch.index
      : html.length;
  const metaPattern = /<meta\b[^>]*\bcharset\s*=/gi;
  let charsetMetaEnd: number | null = null;
  let metaMatch: RegExpExecArray | null;
  while ((metaMatch = metaPattern.exec(html))) {
    if (metaMatch.index >= firstScriptIndex) break;
    const tagEnd = html.indexOf(">", metaMatch.index);
    if (tagEnd < 0 || tagEnd >= firstScriptIndex) break;
    charsetMetaEnd = tagEnd + 1;
    break;
  }
  if (charsetMetaEnd !== null) {
    return `${html.slice(0, charsetMetaEnd)}\n${bridge}${html.slice(charsetMetaEnd)}`;
  }

  const insertion = `<meta charset="utf-8">\n${bridge}`;
  const headMatch = /<head\b[^>]*>/i.exec(html);
  if (headMatch && headMatch.index !== undefined) {
    const insertAt = headMatch.index + headMatch[0].length;
    return `${html.slice(0, insertAt)}\n${insertion}${html.slice(insertAt)}`;
  }
  const htmlMatch = /<html\b[^>]*>/i.exec(html);
  if (htmlMatch && htmlMatch.index !== undefined) {
    const insertAt = htmlMatch.index + htmlMatch[0].length;
    return `${html.slice(0, insertAt)}\n${insertion}${html.slice(insertAt)}`;
  }
  const doctypeMatch = /<!doctype\b[^>]*>/i.exec(html);
  if (doctypeMatch && doctypeMatch.index !== undefined) {
    const insertAt = doctypeMatch.index + doctypeMatch[0].length;
    return `${html.slice(0, insertAt)}\n${insertion}${html.slice(insertAt)}`;
  }
  return `${insertion}\n${html}`;
}

function injectNavigationBridge(html: string): string {
  if (html.includes("data-remote-preview-bridge")) return html;
  const bridge = buildNavigationBridgeScript();
  const lower = html.toLowerCase();
  const bodyIndex = lower.lastIndexOf("</body>");
  if (bodyIndex >= 0) {
    return `${html.slice(0, bodyIndex)}${bridge}\n${html.slice(bodyIndex)}`;
  }
  const htmlIndex = lower.lastIndexOf("</html>");
  if (htmlIndex >= 0) {
    return `${html.slice(0, htmlIndex)}${bridge}\n${html.slice(htmlIndex)}`;
  }
  return `${html}\n${bridge}\n`;
}

export async function bundleHtmlFile(
  filePath: string,
  options: BundleHtmlOptions = {},
): Promise<BundleHtmlResult> {
  const absolutePath = path.resolve(filePath);
  const stats = await fs.stat(absolutePath);
  if (!stats.isFile()) {
    throw new Error("Not a regular file.");
  }
  const originalHtml = await fs.readFile(absolutePath, "utf8");
  const maxAssetBytes = Math.max(
    0,
    options.maxAssetBytes ?? DEFAULT_MAX_ASSET_BYTES,
  );
  const maxTotalBytes = Math.max(
    0,
    options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES,
  );

  const selectedBase = await extractBaseHref(originalHtml);
  const htmlDir = path.dirname(absolutePath);
  const base = await resolveDocumentBase(htmlDir, selectedBase.baseHref);
  const workspacePath = options.workspacePath?.trim()
    ? path.resolve(options.workspacePath)
    : null;

  const ctx: BundleContext = {
    dir: base.dir,
    url: base.url,
    htmlDir,
    workspacePath,
    maxAssetBytes,
    maxTotalBytes,
    remainingBytes: Math.max(
      0,
      maxTotalBytes - Buffer.byteLength(selectedBase.htmlWithoutBase, "utf8"),
    ),
    assetCount: 0,
    skipped: [],
    skippedKeys: new Set(),
    externalOrigins: new Set(),
    cache: new Map(),
  };
  if (ctx.url) recordExternal(ctx, ctx.url);

  const transformed = await transformHtml(selectedBase.htmlWithoutBase, ctx);
  const withRuntimeAssets = injectRuntimeAssetBridge(transformed);
  const finalHtml = injectNavigationBridge(withRuntimeAssets);
  const title = extractHtmlTitle(originalHtml, path.basename(absolutePath));

  return {
    html: finalHtml,
    title,
    mtimeMs: stats.mtimeMs,
    byteLength: Buffer.byteLength(finalHtml, "utf8"),
    assetCount: ctx.assetCount,
    skipped: ctx.skipped,
    externalResourceOrigins: [...ctx.externalOrigins],
  };
}
