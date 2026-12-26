const HTML_PATH_SUFFIX = /\.(?:html|htm)$/i;
const LOCALHOST_URL_PATTERN =
  /\bhttps?:\/\/(?:localhost|127\.0\.0\.1):(\d{1,5})(?:\/[^\s"'`<>()\[\]]*)?/gi;
const HTTP_URL_PATTERN = /\bhttps?:\/\/[^\s"'`<>()\[\]]+/gi;
const FILE_URL_PATTERN = /file:\/\/[^\s"'`<>()\[\]]+/gi;
const LOCAL_HTML_PATH_PATTERN =
  /(?:(?:[A-Za-z]:[\\/]|~[\\/]|\/|\.{1,2}[\\/]))?[A-Za-z0-9_@.+~%\\/-]*[A-Za-z0-9_@+~%-]\.(?:html|htm)(?:[?#][A-Za-z0-9_@.+~%&=/?-]*)?(?=$|[\s"'`<>()\[\],;:!?]|\.(?:\s|$))/gi;

const SYSTEM_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;
const WINDOWS_DRIVE_PATTERN = /^[A-Za-z]:/;

function stripWrapping(raw: string): string {
  let value = (raw ?? "").trim();
  let changed = true;
  while (changed) {
    changed = false;
    const pairs: readonly (readonly [string, string])[] = [
      ["`", "`"],
      ['"', '"'],
      ["'", "'"],
      ["<", ">"],
    ];
    for (const [open, close] of pairs) {
      if (
        value.length >= 2 &&
        value.startsWith(open) &&
        value.endsWith(close)
      ) {
        value = value.slice(1, -1).trim();
        changed = true;
      }
    }
  }
  return value;
}

function decodeUriSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function stripQueryAndHash(value: string): string {
  let end = value.length;
  const queryIndex = value.indexOf("?");
  const hashIndex = value.indexOf("#");
  if (queryIndex >= 0 && queryIndex < end) end = queryIndex;
  if (hashIndex >= 0 && hashIndex < end) end = hashIndex;
  return value.slice(0, end);
}

function resolvePathSegments(segments: readonly string[], absolute: boolean): string[] {
  const output: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      const top = output[output.length - 1];
      if (top !== undefined && top !== "..") {
        output.pop();
      } else if (!absolute) {
        output.push("..");
      }
      continue;
    }
    output.push(segment);
  }
  return output;
}

function normalizeLocalPath(input: string): string {
  if (!input) return "";

  const uncMatch = input.match(/^\\\\([^\\/]+)[\\/]([^\\/]+)(.*)$/);
  if (uncMatch) {
    const prefix = `\\\\${uncMatch[1]}\\${uncMatch[2]}`;
    const rest = uncMatch[3] ?? "";
    const segments = resolvePathSegments(rest.split(/[\\/]+/), true);
    return segments.length > 0 ? `${prefix}\\${segments.join("\\")}` : prefix;
  }

  if (WINDOWS_DRIVE_PATTERN.test(input)) {
    const drive = input.slice(0, 2);
    const rest = input.slice(2);
    const useBackslash = rest.includes("\\") && !rest.includes("/");
    const separator = useBackslash ? "\\" : "/";
    const segments = resolvePathSegments(rest.split(/[\\/]+/), true);
    return `${drive}${separator}${segments.join(separator)}`;
  }

  const absolute = input.startsWith("/");
  const useBackslash = input.includes("\\") && !input.includes("/");
  const separator = useBackslash ? "\\" : "/";
  const segments = resolvePathSegments(input.split(/[\\/]+/), absolute);
  const joined = segments.join(separator);
  if (absolute) return `${separator}${joined}`;
  if (!joined) return input === "." || input === "./" || input === ".\\" ? "." : "";
  return joined;
}

function isAbsoluteLocalPath(value: string): boolean {
  return (
    value.startsWith("/") ||
    value.startsWith("\\\\") ||
    WINDOWS_DRIVE_PATTERN.test(value)
  );
}

function dirnameOf(filePath: string): string {
  const normalized = normalizeLocalPath(filePath);
  if (!normalized) return "";
  const useBackslash = normalized.includes("\\") && !normalized.includes("/");
  const separator = useBackslash ? "\\" : "/";
  if (WINDOWS_DRIVE_PATTERN.test(normalized)) {
    const rest = normalized.slice(2);
    const index = rest.lastIndexOf(separator);
    if (index < 0) return normalized;
    if (index === 0) return `${normalized.slice(0, 2)}${separator}`;
    return normalized.slice(0, 2 + index);
  }
  const index = normalized.lastIndexOf(separator);
  if (index < 0) return "";
  if (index === 0) return separator;
  return normalized.slice(0, index);
}

function joinPathSegments(baseDir: string, relative: string): string {
  if (!baseDir) return normalizeLocalPath(relative);
  if (!relative) return normalizeLocalPath(baseDir);
  const useBackslash = baseDir.includes("\\") && !baseDir.includes("/");
  const separator = useBackslash ? "\\" : "/";
  const base =
    baseDir.endsWith("/") || baseDir.endsWith("\\")
      ? baseDir.slice(0, -1)
      : baseDir;
  return normalizeLocalPath(`${base}${separator}${relative}`);
}

export function normalizeInputFilePath(
  rawPath: string,
  homeDir: string,
  workspacePath?: string,
): string {
  let value = stripWrapping(rawPath);
  if (!value) return "";

  if (/^file:/i.test(value)) {
    let rest = value.replace(/^file:/i, "");
    rest = stripQueryAndHash(rest);
    if (rest.startsWith("//")) {
      const after = rest.slice(2);
      if (after.startsWith("/")) {
        value = decodeUriSafe(after);
      } else {
        const slashIndex = after.indexOf("/");
        if (slashIndex < 0) {
          value = decodeUriSafe(after);
        } else {
          const host = after.slice(0, slashIndex);
          const pathname = after.slice(slashIndex);
          value =
            host.toLowerCase() === "localhost"
              ? decodeUriSafe(pathname)
              : `//${decodeUriSafe(host)}${decodeUriSafe(pathname)}`;
        }
      }
    } else {
      value = decodeUriSafe(rest.startsWith("/") ? rest : `/${rest}`);
    }
    if (/^\/[A-Za-z]:/.test(value)) {
      value = value.slice(1);
    }
    return normalizeLocalPath(value);
  }

  value = stripQueryAndHash(value);

  if (value === "~" || value.startsWith("~/") || value.startsWith("~\\")) {
    const home = normalizeLocalPath((homeDir ?? "").trim());
    if (!home) return normalizeLocalPath(value);
    const useBackslash = home.includes("\\") && !home.includes("/");
    const separator = useBackslash ? "\\" : "/";
    const tail = value.slice(1).replace(/^[\\/]/, "");
    if (!tail) return home;
    return joinPathSegments(home, tail);
  }

  if (isAbsoluteLocalPath(value)) {
    return normalizeLocalPath(value);
  }

  const workspace = workspacePath ? normalizeLocalPath(stripWrapping(workspacePath)) : "";
  if (workspace) {
    return joinPathSegments(workspace, value);
  }

  return normalizeLocalPath(value);
}

export function resolveRelativeHref(
  currentFilePath: string,
  href: string,
): string | null {
  let value = stripWrapping(href);
  if (!value) return null;
  if (value.startsWith("#")) return null;
  if (value.startsWith("//")) return null;
  if (isAbsoluteLocalPath(value)) {
    return normalizeLocalPath(decodeUriSafe(stripQueryAndHash(value)));
  }
  if (SYSTEM_SCHEME_PATTERN.test(value)) return null;

  if (value.startsWith("?")) {
    const current = normalizeLocalPath(
      stripQueryAndHash(stripWrapping(currentFilePath)),
    );
    return current || null;
  }

  value = stripQueryAndHash(value);
  if (!value) return null;
  value = decodeUriSafe(value);

  if (isAbsoluteLocalPath(value)) {
    return normalizeLocalPath(value);
  }

  const current = normalizeLocalPath(
    stripQueryAndHash(stripWrapping(currentFilePath)),
  );
  if (!current) return normalizeLocalPath(value);
  const baseDir = dirnameOf(current);
  return joinPathSegments(baseDir, value);
}

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  avif: "image/avif",
  bmp: "image/bmp",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
  eot: "application/vnd.ms-fontobject",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  json: "application/json",
  html: "text/html",
  htm: "text/html",
};

export function getMimeTypeForPath(filePath: string): string {
  const cleaned = stripQueryAndHash(filePath ?? "").trim();
  const base = cleaned.replace(/\\/g, "/").split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot < 0 || dot === base.length - 1) return "application/octet-stream";
  const extension = base.slice(dot + 1).toLowerCase();
  return MIME_BY_EXTENSION[extension] ?? "application/octet-stream";
}

export function extractExternalOrigin(rawUrl: string): string | null {
  const value = (rawUrl ?? "").trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    if (!url.hostname) return null;
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

export function decodeHtmlEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,
    (match, entity: string) => {
      const key = entity.toLowerCase();
      if (key === "amp") return "&";
      if (key === "lt") return "<";
      if (key === "gt") return ">";
      if (key === "quot") return '"';
      if (key === "apos") return "'";
      if (key === "nbsp") return " ";
      if (key.startsWith("#x")) {
        const code = Number.parseInt(key.slice(2), 16);
        return Number.isFinite(code) ? safeFromCodePoint(code, match) : match;
      }
      if (key.startsWith("#")) {
        const code = Number.parseInt(key.slice(1), 10);
        return Number.isFinite(code) ? safeFromCodePoint(code, match) : match;
      }
      return match;
    },
  );
}

function safeFromCodePoint(code: number, fallback: string): string {
  try {
    return String.fromCodePoint(code);
  } catch {
    return fallback;
  }
}

export function extractHtmlTitle(html: string, fallbackName: string): string {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html ?? "");
  if (match && typeof match[1] === "string") {
    const title = decodeHtmlEntities(match[1])
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (title) return title;
  }
  const fallback = (fallbackName ?? "").trim();
  return fallback || "Untitled";
}

export interface ExtractedTextLinks {
  htmlPaths: string[];
  localhostUrls: string[];
}

function trimUrlTrailingPunctuation(value: string): string {
  return value.replace(/[.,;:!?\])]+$/, "");
}

function overlapsSpan(
  start: number,
  end: number,
  spans: readonly { start: number; end: number }[],
): boolean {
  for (const span of spans) {
    if (start < span.end && end > span.start) return true;
  }
  return false;
}

export function extractLinksFromText(
  text: string,
  homeDir: string,
  workspacePath?: string,
): ExtractedTextLinks {
  const input = text ?? "";
  const htmlPaths: string[] = [];
  const htmlSeen = new Set<string>();
  const localhostUrls: string[] = [];
  const localhostSeen = new Set<string>();
  const urlSpans: { start: number; end: number }[] = [];

  const addHtmlPath = (raw: string) => {
    const normalized = normalizeInputFilePath(raw, homeDir, workspacePath);
    if (!normalized) return;
    if (!HTML_PATH_SUFFIX.test(stripQueryAndHash(normalized))) return;
    if (htmlSeen.has(normalized)) return;
    htmlSeen.add(normalized);
    htmlPaths.push(normalized);
  };

  const addLocalhostUrl = (raw: string) => {
    const trimmed = trimUrlTrailingPunctuation(raw);
    if (!localhostSeen.has(trimmed)) {
      localhostSeen.add(trimmed);
      localhostUrls.push(trimmed);
    }
  };

  const httpMatches: { index: number; value: string; end: number }[] = [];
  HTTP_URL_PATTERN.lastIndex = 0;
  let httpMatch: RegExpExecArray | null;
  while ((httpMatch = HTTP_URL_PATTERN.exec(input))) {
    const value = trimUrlTrailingPunctuation(httpMatch[0]);
    const end = httpMatch.index + value.length;
    httpMatches.push({ index: httpMatch.index, value, end });
    urlSpans.push({ start: httpMatch.index, end });
  }
  for (const item of httpMatches) {
    if (/^https?:\/\/(?:localhost|127\.0\.0\.1):\d{1,5}(?:\/|$)/i.test(item.value)) {
      const portMatch = /^https?:\/\/(?:localhost|127\.0\.0\.1):(\d{1,5})/i.exec(item.value);
      const port = portMatch ? Number(portMatch[1]) : NaN;
      if (Number.isInteger(port) && port >= 1 && port <= 65535) {
        addLocalhostUrl(item.value);
      }
    }
  }

  type HtmlCandidate = { index: number; raw: string };
  const candidates: HtmlCandidate[] = [];

  FILE_URL_PATTERN.lastIndex = 0;
  let fileMatch: RegExpExecArray | null;
  while ((fileMatch = FILE_URL_PATTERN.exec(input))) {
    const raw = trimUrlTrailingPunctuation(fileMatch[0]);
    const end = fileMatch.index + raw.length;
    urlSpans.push({ start: fileMatch.index, end });
    if (HTML_PATH_SUFFIX.test(stripQueryAndHash(raw))) {
      candidates.push({ index: fileMatch.index, raw });
    }
  }

  LOCAL_HTML_PATH_PATTERN.lastIndex = 0;
  let pathMatch: RegExpExecArray | null;
  while ((pathMatch = LOCAL_HTML_PATH_PATTERN.exec(input))) {
    const raw = trimUrlTrailingPunctuation(pathMatch[0]);
    if (!raw) continue;
    const start = pathMatch.index;
    const end = start + raw.length;
    if (overlapsSpan(start, end, urlSpans)) continue;
    if (raw.includes("://")) continue;
    candidates.push({ index: start, raw });
  }

  candidates.sort((left, right) => left.index - right.index);
  for (const candidate of candidates) {
    addHtmlPath(candidate.raw);
  }

  return { htmlPaths, localhostUrls };
}

export function parseTailscaleServePorts(rawJson: string): number[] {
  if (typeof rawJson !== "string" || !rawJson.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return [];
  }
  const record = parsed as Record<string, unknown>;
  const ports = new Set<number>();

  const extractPort = (key: string): number | null => {
    const trimmed = key.trim();
    const direct = /^(\d{1,5})$/.exec(trimmed);
    if (direct) {
      const port = Number(direct[1]);
      return port >= 1 && port <= 65535 ? port : null;
    }
    const colonIndex = trimmed.lastIndexOf(":");
    if (colonIndex < 0) return null;
    const suffix = trimmed.slice(colonIndex + 1);
    const match = /^(\d{1,5})$/.exec(suffix);
    if (!match) return null;
    const port = Number(match[1]);
    return port >= 1 && port <= 65535 ? port : null;
  };

  const scan = (value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    for (const key of Object.keys(value as Record<string, unknown>)) {
      const port = extractPort(key);
      if (port !== null) ports.add(port);
    }
  };

  scan(record.TCP);
  scan(record.Web);
  return [...ports].sort((a, b) => a - b);
}

export const TAILSCALE_SERVE_PORT_CANDIDATES = [
  8443, 8444, 8445, 8446, 8447, 8448, 8449, 8450, 10000, 10001,
] as const;

export function pickFreeServePort(
  occupiedPorts: Iterable<number>,
): number | null {
  const occupied = new Set<number>();
  for (const port of occupiedPorts) {
    if (typeof port === "number" && Number.isFinite(port)) occupied.add(port);
  }
  for (const candidate of TAILSCALE_SERVE_PORT_CANDIDATES) {
    if (!occupied.has(candidate)) return candidate;
  }
  return null;
}

export function parseCloudflaredTunnelUrl(output: string): string | null {
  if (!output) return null;
  const pattern = /https:\/\/([a-z0-9-]+)\.trycloudflare\.com\b/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(output))) {
    const slug = (match[1] ?? "").toLowerCase();
    if (!slug || slug === "api") continue;
    return `https://${slug}.trycloudflare.com`;
  }
  return null;
}

export function shouldShowComposerPillOnDevice(input: {
  platform: "ios" | "android" | "web";
  hostId: string;
  localHostIds: readonly string[];
}): boolean {
  if (input.platform === "ios" || input.platform === "android") return true;
  return !input.localHostIds.includes(input.hostId);
}

export function buildRuntimeAssetBridgeScript(): string {
  const script = String.raw`(function () {
  if (window.__remotePreviewAssetsInstalled) return;
  window.__remotePreviewAssetsInstalled = true;

  var cache = new Map();
  var inFlight = new Map();
  var pending = new Map();
  var mimeByRef = new Map();
  var base64ByRef = new Map();
  var bytesByRef = new Map();
  var requestCounter = 0;

  function isLocalRef(val) {
    if (typeof val !== "string") return false;
    var trimmed = val.trim();
    if (!trimmed) return false;
    if (trimmed.charAt(0) === "#") return false;
    if (trimmed.indexOf("//") === 0) return false;
    if (/^(?:data|blob|https?|mailto|tel|javascript|about):/i.test(trimmed)) return false;
    return true;
  }

  function base64ToBytes(base64) {
    var binary = atob(base64);
    var length = binary.length;
    var bytes = new Uint8Array(length);
    for (var i = 0; i < length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function getAssetBytes(ref) {
    var key = String(ref).trim();
    if (bytesByRef.has(key)) {
      return Promise.resolve({
        bytes: bytesByRef.get(key),
        mimeType: mimeByRef.get(key) || "application/octet-stream"
      });
    }
    var base64 = base64ByRef.get(key);
    if (typeof base64 === "string") {
      try {
        var bytes = base64ToBytes(base64);
        bytesByRef.set(key, bytes);
        return Promise.resolve({
          bytes: bytes,
          mimeType: mimeByRef.get(key) || "application/octet-stream"
        });
      } catch (e) {
        return Promise.resolve(null);
      }
    }
    var cached = cache.get(key);
    if (typeof cached === "string" && cached.indexOf("data:") === 0) {
      var comma = cached.indexOf(",");
      if (comma >= 0) {
        var meta = cached.slice(5, comma);
        var mime = meta.split(";")[0] || "application/octet-stream";
        try {
          var decoded = base64ToBytes(cached.slice(comma + 1));
          bytesByRef.set(key, decoded);
          mimeByRef.set(key, mime);
          return Promise.resolve({ bytes: decoded, mimeType: mime });
        } catch (e) {}
      }
    }
    return Promise.resolve(null);
  }

  function settlePending(id, url, mimeType, base64, bytes) {
    var entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    if (url) {
      cache.set(entry.ref, url);
      if (mimeType) mimeByRef.set(entry.ref, mimeType);
      if (typeof base64 === "string") base64ByRef.set(entry.ref, base64);
      if (bytes) bytesByRef.set(entry.ref, bytes);
    }
    entry.resolve(url || null);
  }

  window.addEventListener("message", function (event) {
    var data = event && event.data;
    if (!data || typeof data !== "object") return;
    if (data.type === "remote-preview:asset-response") {
      var entry = pending.get(data.id);
      if (!entry) return;
      if (data.ok) {
        var mime = typeof data.mimeType === "string" && data.mimeType ? data.mimeType : "application/octet-stream";
        var base64 = typeof data.base64 === "string" ? data.base64 : "";
        var url = "data:" + mime + ";base64," + base64;
        settlePending(data.id, url, mime, base64, null);
      } else {
        settlePending(data.id, null, null, null, null);
      }
      return;
    }
    if (data.type === "remote-preview:asset-chunk") {
      var chunkEntry = pending.get(data.id);
      if (!chunkEntry) return;
      var total = Number(data.total);
      var index = Number(data.index);
      if (!isFinite(total) || total <= 0 || !isFinite(index) || index < 0 || index >= total) return;
      if (typeof data.mimeType === "string" && data.mimeType) chunkEntry.mimeType = data.mimeType;
      if (typeof chunkEntry.chunks[index] === "undefined") {
        chunkEntry.chunks[index] = typeof data.chunk === "string" ? data.chunk : "";
        chunkEntry.received += 1;
      } else {
        chunkEntry.chunks[index] = typeof data.chunk === "string" ? data.chunk : "";
      }
      if (chunkEntry.received === total) {
        var joined = chunkEntry.chunks.join("");
        var mimeType = chunkEntry.mimeType || "application/octet-stream";
        var bytes;
        try {
          bytes = base64ToBytes(joined);
        } catch (e) {
          settlePending(data.id, null, null, null, null);
          return;
        }
        var objectUrl = null;
        try {
          if (typeof Blob !== "undefined" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
            objectUrl = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
          }
        } catch (e) {}
        if (!objectUrl) objectUrl = "data:" + mimeType + ";base64," + joined;
        settlePending(data.id, objectUrl, mimeType, joined, bytes);
      }
      return;
    }
  });

  function requestAsset(ref) {
    var key = String(ref).trim();
    if (!key) return Promise.resolve(null);
    if (cache.has(key)) return Promise.resolve(cache.get(key));
    if (inFlight.has(key)) return inFlight.get(key);
    var id = "rp-asset-" + (++requestCounter) + "-" + Date.now();
    var promise = new Promise(function (resolve) {
      pending.set(id, {
        ref: key,
        resolve: resolve,
        chunks: [],
        received: 0,
        mimeType: "application/octet-stream"
      });
      try {
        window.parent.postMessage({ type: "remote-preview:asset-request", id: id, ref: key }, "*");
      } catch (e) {
        pending.delete(id);
        resolve(null);
      }
    });
    inFlight.set(key, promise);
    promise.then(function () {
      if (inFlight.get(key) === promise) inFlight.delete(key);
    }, function () {
      if (inFlight.get(key) === promise) inFlight.delete(key);
    });
    return promise;
  }

  function findDescriptor(target, propName) {
    var current = target;
    while (current) {
      var descriptor = Object.getOwnPropertyDescriptor(current, propName);
      if (descriptor) return descriptor;
      current = Object.getPrototypeOf(current);
    }
    return null;
  }

  function patchUrlProperty(Ctor, propName, stateKey) {
    if (typeof Ctor === "undefined" || !Ctor || !Ctor.prototype) return;
    var descriptor = findDescriptor(Ctor.prototype, propName);
    if (!descriptor || typeof descriptor.get !== "function" || typeof descriptor.set !== "function") return;
    var originalGet = descriptor.get;
    var originalSet = descriptor.set;
    try {
      Object.defineProperty(Ctor.prototype, propName, {
        configurable: true,
        enumerable: descriptor.enumerable,
        get: function () {
          var tracked = this[stateKey];
          if (typeof tracked === "string" && tracked) return tracked;
          return originalGet.call(this);
        },
        set: function (value) {
          var raw = typeof value === "string" ? value : value == null ? "" : String(value);
          var ref = raw.trim();
          if (!isLocalRef(ref)) {
            this[stateKey] = null;
            return originalSet.call(this, value);
          }
          this[stateKey] = raw;
          var cachedUrl = cache.get(ref);
          if (typeof cachedUrl === "string") {
            originalSet.call(this, cachedUrl);
            return;
          }
          var self = this;
          requestAsset(ref).then(function (url) {
            if (self[stateKey] !== raw) return;
            originalSet.call(self, url || raw);
          }, function () {
            if (self[stateKey] !== raw) return;
            originalSet.call(self, raw);
          });
        }
      });
    } catch (e) {}
  }

  patchUrlProperty(typeof HTMLImageElement !== "undefined" ? HTMLImageElement : undefined, "src", "__rpSrc");
  patchUrlProperty(typeof HTMLSourceElement !== "undefined" ? HTMLSourceElement : undefined, "src", "__rpSourceSrc");
  patchUrlProperty(typeof HTMLVideoElement !== "undefined" ? HTMLVideoElement : undefined, "src", "__rpVideoSrc");
  patchUrlProperty(typeof HTMLVideoElement !== "undefined" ? HTMLVideoElement : undefined, "poster", "__rpVideoPoster");
  patchUrlProperty(typeof HTMLAudioElement !== "undefined" ? HTMLAudioElement : undefined, "src", "__rpAudioSrc");

  var originalSetAttribute = typeof Element !== "undefined" && Element.prototype ? Element.prototype.setAttribute : null;

  function isAssetAttribute(tagName, attrName) {
    var tag = String(tagName || "").toLowerCase();
    var attr = String(attrName || "").toLowerCase();
    if (attr === "src" && (tag === "img" || tag === "source" || tag === "video" || tag === "audio")) return true;
    if (attr === "poster" && tag === "video") return true;
    if ((attr === "href" || attr === "xlink:href") && tag === "image") return true;
    return false;
  }

  if (originalSetAttribute) {
    Element.prototype.setAttribute = function (name, value) {
      var raw = typeof value === "string" ? value : value == null ? "" : String(value);
      var ref = raw.trim();
      if (!isAssetAttribute(this.tagName, name) || !isLocalRef(ref)) {
        return originalSetAttribute.call(this, name, value);
      }
      var stateKey = "__rpAttr_" + String(name).toLowerCase().replace(/[^a-z0-9]/gi, "_");
      this[stateKey] = raw;
      var cachedUrl = cache.get(ref);
      if (typeof cachedUrl === "string") {
        return originalSetAttribute.call(this, name, cachedUrl);
      }
      var self = this;
      requestAsset(ref).then(function (url) {
        if (self[stateKey] !== raw) return;
        originalSetAttribute.call(self, name, url || raw);
      }, function () {
        if (self[stateKey] !== raw) return;
        originalSetAttribute.call(self, name, raw);
      });
      return undefined;
    };
  }

  function resolveExistingAttribute(element, attrName) {
    if (!originalSetAttribute || !element.getAttribute) return;
    var current = element.getAttribute(attrName);
    if (!isLocalRef(current)) return;
    var raw = String(current);
    var ref = raw.trim();
    var cachedUrl = cache.get(ref);
    if (typeof cachedUrl === "string") {
      originalSetAttribute.call(element, attrName, cachedUrl);
      return;
    }
    requestAsset(ref).then(function (url) {
      if (!url) return;
      if (element.getAttribute(attrName) !== raw) return;
      originalSetAttribute.call(element, attrName, url);
    }, function () {});
  }

  function resolveElementAssets(element) {
    if (!element || element.nodeType !== 1) return;
    var tag = String(element.tagName || "").toLowerCase();
    if (tag === "img" || tag === "source" || tag === "video" || tag === "audio") {
      if (element.hasAttribute && element.hasAttribute("src")) resolveExistingAttribute(element, "src");
      if (tag === "video" && element.hasAttribute && element.hasAttribute("poster")) resolveExistingAttribute(element, "poster");
    }
    if (tag === "image") {
      if (element.hasAttribute && element.hasAttribute("href")) resolveExistingAttribute(element, "href");
      if (element.hasAttribute && element.hasAttribute("xlink:href")) resolveExistingAttribute(element, "xlink:href");
    }
  }

  function resolveTree(node) {
    if (!node) return;
    if (node.nodeType === 1) resolveElementAssets(node);
    if (typeof node.querySelectorAll === "function") {
      var nodes = node.querySelectorAll("img,source,video,audio,image");
      for (var i = 0; i < nodes.length; i += 1) resolveElementAssets(nodes[i]);
    }
  }

  function startAssetObserver() {
    var root = document.documentElement || document.body;
    if (!root) return;
    resolveTree(root);
    if (typeof MutationObserver === "undefined") return;
    var observer = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i += 1) {
        var added = mutations[i].addedNodes || [];
        for (var j = 0; j < added.length; j += 1) resolveTree(added[j]);
      }
    });
    observer.observe(root, { childList: true, subtree: true });
  }

  if (document.documentElement) startAssetObserver();
  else if (document.addEventListener) document.addEventListener("DOMContentLoaded", startAssetObserver, { once: true });

  if (typeof window.fetch === "function" && typeof Response !== "undefined") {
    var originalFetch = window.fetch;
    window.fetch = function (input, init) {
      var rawUrl = null;
      if (typeof input === "string") rawUrl = input;
      else if (typeof Request !== "undefined" && input instanceof Request) rawUrl = input.url;
      else if (input && typeof input.url === "string") rawUrl = input.url;
      var url = typeof rawUrl === "string" ? rawUrl.trim() : "";
      if (!isLocalRef(url)) return originalFetch.apply(this, arguments);
      return requestAsset(url).then(function (resolved) {
        if (!resolved) return new Response("", { status: 404, statusText: "Not Found" });
        return getAssetBytes(url).then(function (info) {
          if (!info) return new Response("", { status: 404, statusText: "Not Found" });
          return new Response(info.bytes, {
            status: 200,
            headers: { "Content-Type": info.mimeType }
          });
        });
      }).catch(function () {
        return new Response("", { status: 404, statusText: "Not Found" });
      });
    };
  }
})();`;
  return `<script data-remote-preview-assets="1">\n${script}\n</script>`;
}

export function buildNavigationBridgeScript(): string {
  return [
    '<script data-remote-preview-bridge="1">',
    "(function () {",
    "  if (window.__remotePreviewBridgeInstalled) return;",
    "  window.__remotePreviewBridgeInstalled = true;",
    '  document.addEventListener("click", function (event) {',
    "    var target = event.target;",
    "    var anchor = target && typeof target.closest === 'function' ? target.closest('a[href]') : null;",
    "    if (!anchor) return;",
    "    var href = anchor.getAttribute('href');",
    "    if (typeof href !== 'string') return;",
    "    var value = href.trim();",
    "    if (!value || value.charAt(0) === '#') return;",
    "    if (/^https?:\\/\\//i.test(value)) {",
    "      event.preventDefault();",
    "      window.parent.postMessage({ type: 'remote-preview:external', url: value }, '*');",
    "      return;",
    "    }",
    "    if (value.indexOf('//') === 0 || /^[a-z][a-z0-9+.-]*:/i.test(value)) return;",
    "    event.preventDefault();",
    "    window.parent.postMessage({ type: 'remote-preview:navigate', href: value }, '*');",
    "  }, true);",
    "})();",
    "</script>",
  ].join("\n");
}
