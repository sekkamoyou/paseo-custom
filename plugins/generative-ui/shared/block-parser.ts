import { MAX_WIDGET_HTML_BYTES } from "./contracts";

export const GENERATIVE_UI_FENCE_LANG = "generative-ui";

export type ParsedMessageSegment =
  | { type: "markdown"; text: string }
  | {
      type: "widget";
      id: string;
      status: "building" | "ready" | "error";
      title: string;
      subtitle: string | null;
      html: string | null;
      height: number | null;
      maxHeight: number | null;
      errorMessage: string | null;
    };

interface ParsedMeta {
  title: string;
  subtitle: string | null;
  height: number | null;
  maxHeight: number | null;
}

interface LineInfo {
  start: number;
  end: number;
  nextStart: number;
  content: string;
}

const DEFAULT_TITLE = "Generative UI";
const OPEN_FENCE_RE = /^( {0,3})(`{3,})(.*)$/;
const CLOSE_FENCE_RE = /^( {0,3})(`{3,})[ \t]*$/;

function splitLines(text: string): LineInfo[] {
  const lines: LineInfo[] = [];
  let pos = 0;
  while (pos <= text.length) {
    const nl = text.indexOf("\n", pos);
    const rawEnd = nl === -1 ? text.length : nl;
    const content = text.slice(pos, rawEnd).replace(/\r$/, "");
    const nextStart = nl === -1 ? text.length : nl + 1;
    lines.push({
      start: pos,
      end: rawEnd,
      nextStart,
      content,
    });
    if (nl === -1) break;
    pos = nextStart;
  }
  return lines;
}

function clampInt(
  value: unknown,
  min: number,
  max: number,
): number | null {
  let num: number;
  if (typeof value === "number") {
    num = value;
  } else if (typeof value === "string") {
    num = Number.parseFloat(value.trim());
  } else {
    return null;
  }
  if (!Number.isFinite(num)) return null;
  return Math.max(min, Math.min(max, Math.trunc(num)));
}

function normalizeTitle(value: unknown): string {
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  return DEFAULT_TITLE;
}

function normalizeSubtitle(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  return null;
}

function parseHeaderBlock(headerText: string): ParsedMeta {
  let title: string | null = null;
  let subtitle: string | null = null;
  let height: number | null = null;
  let maxHeight: number | null = null;

  for (const line of headerText.split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "title") {
      title = value || null;
    } else if (key === "subtitle") {
      subtitle = value || null;
    } else if (key === "height") {
      height = clampInt(value, 80, 1200);
    } else if (key === "maxheight") {
      maxHeight = clampInt(value, 160, 1400);
    }
  }

  return {
    title: title ?? DEFAULT_TITLE,
    subtitle: subtitle ?? null,
    height,
    maxHeight,
  };
}

function parsePartialMeta(blockContent: string): ParsedMeta {
  const trimmed = blockContent.trim();
  if (!trimmed) {
    return {
      title: DEFAULT_TITLE,
      subtitle: null,
      height: null,
      maxHeight: null,
    };
  }
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && "html" in parsed) {
        return {
          title: normalizeTitle(parsed.title),
          subtitle: normalizeSubtitle(parsed.subtitle),
          height: clampInt(parsed.height, 80, 1200),
          maxHeight: clampInt(parsed.maxHeight, 160, 1400),
        };
      }
    } catch {
      // JSON may still be streaming.
    }
  }
  const lines = trimmed.split(/\r?\n/);
  const separatorIndex = lines.findIndex((line) => line.trim() === "---");
  const headerLines =
    separatorIndex >= 0 ? lines.slice(0, separatorIndex) : lines;
  return parseHeaderBlock(headerLines.join("\n"));
}

function parseClosedBlock(blockContent: string): {
  meta: ParsedMeta;
  html: string | null;
} {
  const trimmed = blockContent.trim();
  if (!trimmed) {
    return {
      meta: {
        title: DEFAULT_TITLE,
        subtitle: null,
        height: null,
        maxHeight: null,
      },
      html: null,
    };
  }

  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        !Array.isArray(parsed) &&
        "html" in parsed
      ) {
        const record = parsed as Record<string, unknown>;
        const html = typeof record.html === "string" ? record.html.trim() : "";
        return {
          meta: {
            title: normalizeTitle(record.title),
            subtitle: normalizeSubtitle(record.subtitle),
            height: clampInt(record.height, 80, 1200),
            maxHeight: clampInt(record.maxHeight, 160, 1400),
          },
          html: html || null,
        };
      }
    } catch {
      // Fall through to other formats.
    }
  }

  const lines = trimmed.split(/\r?\n/);
  const separatorIndex = lines.findIndex((line) => line.trim() === "---");
  if (separatorIndex >= 0) {
    const meta = parseHeaderBlock(lines.slice(0, separatorIndex).join("\n"));
    const html = lines
      .slice(separatorIndex + 1)
      .join("\n")
      .trim();
    return { meta, html: html || null };
  }

  if (/^</.test(trimmed)) {
    return {
      meta: {
        title: DEFAULT_TITLE,
        subtitle: null,
        height: null,
        maxHeight: null,
      },
      html: trimmed,
    };
  }

  return {
    meta: {
      title: DEFAULT_TITLE,
      subtitle: null,
      height: null,
      maxHeight: null,
    },
    html: null,
  };
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

export function parseGenerativeUiMessage(
  text: string,
  phase: "streaming" | "complete",
): ParsedMessageSegment[] | null {
  if (
    typeof text !== "string" ||
    !text.toLowerCase().includes(GENERATIVE_UI_FENCE_LANG)
  ) {
    return null;
  }

  const lines = splitLines(text);
  let firstOpenIndex = -1;
  let firstOpenFenceLength = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const match = OPEN_FENCE_RE.exec(lines[i].content);
    if (!match) continue;
    const info = match[3].trim().toLowerCase();
    if (info !== GENERATIVE_UI_FENCE_LANG) continue;
    firstOpenIndex = i;
    firstOpenFenceLength = match[2].length;
    break;
  }
  if (firstOpenIndex === -1 || firstOpenFenceLength < 3) {
    return null;
  }

  const segments: ParsedMessageSegment[] = [];
  let cursor = 0;
  let lineIndex = firstOpenIndex;
  let widgetIndex = 0;

  const pushMarkdown = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed) {
      segments.push({ type: "markdown", text: trimmed });
    }
  };

  while (lineIndex < lines.length) {
    let openMatch: RegExpExecArray | null = null;
    let openLineIndex = -1;
    for (let i = lineIndex; i < lines.length; i += 1) {
      const match = OPEN_FENCE_RE.exec(lines[i].content);
      if (!match) continue;
      const info = match[3].trim().toLowerCase();
      if (info !== GENERATIVE_UI_FENCE_LANG) continue;
      openMatch = match;
      openLineIndex = i;
      break;
    }
    if (!openMatch || openLineIndex === -1) {
      pushMarkdown(text.slice(cursor));
      cursor = text.length;
      break;
    }

    const openLine = lines[openLineIndex];
    const fenceLength = openMatch[2].length;
    pushMarkdown(text.slice(cursor, openLine.start));
    const id = `generative-ui-${widgetIndex}`;
    widgetIndex += 1;

    let closeLineIndex = -1;
    for (let i = openLineIndex + 1; i < lines.length; i += 1) {
      const closeMatch = CLOSE_FENCE_RE.exec(lines[i].content);
      if (!closeMatch) continue;
      if (closeMatch[2].length >= fenceLength) {
        closeLineIndex = i;
        break;
      }
    }

    const contentStart = openLine.nextStart;
    if (closeLineIndex === -1) {
      const blockContent = text.slice(contentStart);
      if (phase === "streaming") {
        const meta = parsePartialMeta(blockContent);
        segments.push({
          type: "widget",
          id,
          status: "building",
          title: meta.title,
          subtitle: meta.subtitle,
          html: null,
          height: meta.height,
          maxHeight: meta.maxHeight,
          errorMessage: null,
        });
      } else {
        const meta = parsePartialMeta(blockContent);
        segments.push({
          type: "widget",
          id,
          status: "error",
          title: meta.title,
          subtitle: meta.subtitle,
          html: null,
          height: meta.height,
          maxHeight: meta.maxHeight,
          errorMessage: "Generative UI block was incomplete.",
        });
      }
      cursor = text.length;
      break;
    }

    const closeLine = lines[closeLineIndex];
    const blockContent = text.slice(contentStart, closeLine.start);
    const { meta, html } = parseClosedBlock(blockContent);

    if (!html) {
      segments.push({
        type: "widget",
        id,
        status: "error",
        title: meta.title,
        subtitle: meta.subtitle,
        html: null,
        height: meta.height,
        maxHeight: meta.maxHeight,
        errorMessage: "Generative UI block has no HTML content.",
      });
    } else if (byteLength(html) > MAX_WIDGET_HTML_BYTES) {
      segments.push({
        type: "widget",
        id,
        status: "error",
        title: meta.title,
        subtitle: meta.subtitle,
        html: null,
        height: meta.height,
        maxHeight: meta.maxHeight,
        errorMessage: `Generative UI HTML is too large (maximum ${MAX_WIDGET_HTML_BYTES} bytes).`,
      });
    } else {
      segments.push({
        type: "widget",
        id,
        status: "ready",
        title: meta.title,
        subtitle: meta.subtitle,
        html,
        height: meta.height,
        maxHeight: meta.maxHeight,
        errorMessage: null,
      });
    }

    cursor = closeLine.nextStart;
    lineIndex = closeLineIndex + 1;
  }

  return segments;
}
