import { describe, expect, test } from "bun:test";
import type { PluginTheme } from "@getpaseo/plugin";
import { buildThemeStyleBlock, wrapWidgetHtml } from "../shared/html-shell";

function makeTheme(surface0: string): PluginTheme {
  return {
    colors: {
      surface0,
      surface1: "#141414",
      surface2: "#1f1f1f",
      border: "#2e2e2e",
      foreground: "#f5f5f5",
      foregroundMuted: "#a3a3a3",
      accent: "#6366f1",
      accentForeground: "#ffffff",
      statusSuccess: "#22c55e",
      statusWarning: "#f59e0b",
      statusDanger: "#ef4444",
    },
  };
}

describe("generative-ui html shell", () => {
  test("builds dark theme variables from a dark surface", () => {
    const css = buildThemeStyleBlock(makeTheme("#0a0a0a"));
    expect(css).toContain('<style id="paseo-gen-ui-theme">');
    expect(css).toContain("color-scheme: dark");
    expect(css).toContain("--paseo-blue: #38bdf8");
    expect(css).toContain("--paseo-bg: #0a0a0a");
    expect(css).toContain("--paseo-radius: 10px");
    expect(css).toContain("accent-color: var(--paseo-blue)");
    expect(css).toContain("padding: 16px");
    expect(css).toContain("box-sizing: border-box");
  });

  test("detects light mode from hex and rgb surfaces", () => {
    const hexCss = buildThemeStyleBlock(makeTheme("#ffffff"));
    expect(hexCss).toContain("color-scheme: light");
    expect(hexCss).toContain("--paseo-blue: #0284c7");

    const rgbCss = buildThemeStyleBlock(makeTheme("rgb(245, 245, 245)"));
    expect(rgbCss).toContain("color-scheme: light");
    expect(rgbCss).toContain("--paseo-blue: #0284c7");
  });

  test("defaults to dark when the surface color cannot be parsed", () => {
    const css = buildThemeStyleBlock(makeTheme("not-a-color"));
    expect(css).toContain("color-scheme: dark");
    expect(css).toContain("--paseo-blue: #38bdf8");
  });

  test("injects style and bridge into head when present", () => {
    const raw = "<!doctype html><html><head><title>Test</title></head><body><p>Hi</p></body></html>";
    const wrapped = wrapWidgetHtml(raw, makeTheme("#111111"));
    const headIndex = wrapped.indexOf("<head>");
    const styleIndex = wrapped.indexOf('<style id="paseo-gen-ui-theme">');
    const scriptIndex = wrapped.indexOf('<script id="paseo-gen-ui-bridge">');
    const titleIndex = wrapped.indexOf("<title>");
    expect(headIndex).toBeGreaterThan(-1);
    expect(styleIndex).toBeGreaterThan(headIndex);
    expect(scriptIndex).toBeGreaterThan(headIndex);
    expect(styleIndex).toBeLessThan(titleIndex);
    expect(scriptIndex).toBeLessThan(titleIndex);
    expect(wrapped.indexOf("</head>")).toBeGreaterThan(scriptIndex);
  });

  test("injects after html when there is no head", () => {
    const raw = "<html lang=\"en\"><body>Hello</body></html>";
    const wrapped = wrapWidgetHtml(raw, makeTheme("#111111"));
    const htmlIndex = wrapped.indexOf("<html");
    const styleIndex = wrapped.indexOf('<style id="paseo-gen-ui-theme">');
    const bodyIndex = wrapped.indexOf("<body>");
    expect(styleIndex).toBeGreaterThan(htmlIndex);
    expect(styleIndex).toBeLessThan(bodyIndex);
  });

  test("prepends assets for HTML fragments", () => {
    const raw = "<div>Fragment</div>";
    const wrapped = wrapWidgetHtml(raw, makeTheme("#111111"));
    expect(wrapped.startsWith('<style id="paseo-gen-ui-theme">')).toBe(true);
    expect(wrapped.endsWith("<div>Fragment</div>")).toBe(true);
  });

  test("defines the postMessage bridge API", () => {
    const wrapped = wrapWidgetHtml("<div></div>", makeTheme("#111111"));
    expect(wrapped).toContain("window.paseoUI");
    expect(wrapped).toContain("paseo-gen-ui:copy");
    expect(wrapped).toContain("paseo-gen-ui:insert");
    expect(wrapped).toContain("paseo-gen-ui:prompt");
    expect(wrapped).toContain("window.parent.postMessage");
  });
});
