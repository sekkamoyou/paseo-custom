import type { PluginTheme } from "@getpaseo/plugin";

function parseColorChannel(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.endsWith("%")) {
    const percent = Number.parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(percent) ? Math.max(0, Math.min(255, (percent / 100) * 255)) : null;
  }
  const value = Number.parseFloat(trimmed);
  return Number.isFinite(value) ? Math.max(0, Math.min(255, value)) : null;
}

function parseSurfaceLuminance(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  const hexMatch = /^#([0-9a-f]{3,8})$/i.exec(trimmed);
  if (hexMatch) {
    let hex = hexMatch[1];
    if (hex.length === 3 || hex.length === 4) {
      hex = hex
        .slice(0, 3)
        .split("")
        .map((char) => `${char}${char}`)
        .join("");
    }
    if (hex.length !== 6 && hex.length !== 8) return null;
    const r = Number.parseInt(hex.slice(0, 2), 16);
    const g = Number.parseInt(hex.slice(2, 4), 16);
    const b = Number.parseInt(hex.slice(4, 6), 16);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }

  const rgbMatch = /^rgba?\(\s*([^)]+)\)$/i.exec(trimmed);
  if (rgbMatch) {
    const parts = rgbMatch[1].split(/[,\s/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const r = parseColorChannel(parts[0]);
    const g = parseColorChannel(parts[1]);
    const b = parseColorChannel(parts[2]);
    if (r === null || g === null || b === null) return null;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }

  return null;
}

export function isLightTheme(theme: PluginTheme): boolean {
  const luminance = parseSurfaceLuminance(theme.colors.surface0);
  return luminance !== null && luminance >= 0.55;
}

export function buildThemeStyleBlock(theme: PluginTheme): string {
  const light = isLightTheme(theme);
  const colors = theme.colors;
  return `<style id="paseo-gen-ui-theme">
:root {
  color-scheme: ${light ? "light" : "dark"};
  --paseo-bg: ${colors.surface0};
  --paseo-surface: ${colors.surface1};
  --paseo-surface-2: ${colors.surface2};
  --paseo-border: ${colors.border};
  --paseo-fg: ${colors.foreground};
  --paseo-muted: ${colors.foregroundMuted};
  --paseo-accent: ${colors.accent};
  --paseo-accent-fg: ${colors.accentForeground};
  --paseo-blue: ${light ? "#0284c7" : "#38bdf8"};
  --paseo-success: ${colors.statusSuccess};
  --paseo-warning: ${colors.statusWarning};
  --paseo-danger: ${colors.statusDanger};
  --paseo-radius: 10px;
}
*, *::before, *::after {
  box-sizing: border-box;
}
html, body {
  margin: 0;
  padding: 0;
}
body {
  padding: 16px;
  background: var(--paseo-bg);
  color: var(--paseo-fg);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 14px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
h1, h2, h3, h4, h5, h6 {
  margin: 0 0 0.6em;
  line-height: 1.25;
}
p {
  margin: 0 0 0.85em;
}
a {
  color: var(--paseo-blue);
}
button, input, select, textarea {
  font: inherit;
  color: inherit;
}
button {
  cursor: pointer;
}
input[type="range"],
input[type="checkbox"],
input[type="radio"],
progress {
  accent-color: var(--paseo-blue);
}
input[type="range"] {
  width: 100%;
}
svg {
  max-width: 100%;
  height: auto;
}
img {
  max-width: 100%;
  height: auto;
}
table {
  width: 100%;
  max-width: 100%;
  border-collapse: collapse;
}
th, td {
  padding: 6px 8px;
  border-bottom: 1px solid var(--paseo-border);
  text-align: left;
}
pre, code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
pre {
  overflow: auto;
  padding: 12px;
  border-radius: var(--paseo-radius);
  background: var(--paseo-surface);
}
</style>`;
}

const BRIDGE_SCRIPT = `<script id="paseo-gen-ui-bridge">
(function () {
  function post(type, text) {
    try {
      window.parent.postMessage({ type: type, text: text == null ? "" : String(text) }, "*");
    } catch (error) {}
  }
  window.paseoUI = {
    copy: function (text) { post("paseo-gen-ui:copy", text); },
    insertPrompt: function (text) { post("paseo-gen-ui:insert", text); },
    sendPrompt: function (text) { post("paseo-gen-ui:prompt", text); }
  };
})();
</script>`;

export function wrapWidgetHtml(rawHtml: string, theme: PluginTheme): string {
  const injection = `${buildThemeStyleBlock(theme)}\n${BRIDGE_SCRIPT}`;
  const headMatch = /<head\b[^>]*>/i.exec(rawHtml);
  if (headMatch) {
    const insertAt = headMatch.index + headMatch[0].length;
    return `${rawHtml.slice(0, insertAt)}\n${injection}${rawHtml.slice(insertAt)}`;
  }
  const htmlMatch = /<html\b[^>]*>/i.exec(rawHtml);
  if (htmlMatch) {
    const insertAt = htmlMatch.index + htmlMatch[0].length;
    return `${rawHtml.slice(0, insertAt)}\n${injection}${rawHtml.slice(insertAt)}`;
  }
  return `${injection}\n${rawHtml}`;
}
