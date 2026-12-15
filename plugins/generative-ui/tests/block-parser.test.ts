import { describe, expect, test } from "bun:test";
import {
  GENERATIVE_UI_FENCE_LANG,
  parseGenerativeUiMessage,
} from "../shared/block-parser";
import { MAX_WIDGET_HTML_BYTES } from "../shared/contracts";

function headerBlock(lines: string[]): string {
  return ["```generative-ui", ...lines, "```"].join("\n");
}

describe("parseGenerativeUiMessage", () => {
  test("returns null for normal markdown without generative-ui blocks", () => {
    expect(parseGenerativeUiMessage("Just **markdown** here.", "complete")).toBeNull();
    expect(
      parseGenerativeUiMessage("```ts\nconst x = 1;\n```", "streaming"),
    ).toBeNull();
  });

  test("parses a single header block with surrounding markdown", () => {
    const text = [
      "Here is your calculator:",
      "",
      "```generative-ui",
      "title: Calculator",
      "subtitle: Monthly deposit",
      "height: 520",
      "maxHeight: 900",
      "---",
      "<div>calc</div>",
      "```",
      "",
      "Enjoy!",
    ].join("\n");

    const segments = parseGenerativeUiMessage(text, "complete");
    expect(segments).toEqual([
      { type: "markdown", text: "Here is your calculator:" },
      {
        type: "widget",
        id: "generative-ui-0",
        status: "ready",
        title: "Calculator",
        subtitle: "Monthly deposit",
        html: "<div>calc</div>",
        height: 520,
        maxHeight: 900,
        errorMessage: null,
      },
      { type: "markdown", text: "Enjoy!" },
    ]);
  });

  test("supports multiple blocks with markdown between them", () => {
    const text = [
      "Intro",
      "",
      headerBlock(["title: First", "---", "<div>one</div>"]),
      "",
      "Between",
      "",
      headerBlock(["title: Second", "---", "<div>two</div>"]),
      "",
      "Outro",
    ].join("\n");

    const segments = parseGenerativeUiMessage(text, "complete");
    expect(segments?.map((segment) => segment.type)).toEqual([
      "markdown",
      "widget",
      "markdown",
      "widget",
      "markdown",
    ]);
    expect(segments?.[1]).toMatchObject({ id: "generative-ui-0", title: "First" });
    expect(segments?.[3]).toMatchObject({ id: "generative-ui-1", title: "Second" });
    expect(segments?.[2]).toEqual({ type: "markdown", text: "Between" });
    expect(segments?.[4]).toEqual({ type: "markdown", text: "Outro" });
  });

  test("omits whitespace-only markdown between adjacent blocks", () => {
    const text = `${headerBlock(["title: A", "---", "<div>a</div>"])}\n   \n${headerBlock(["title: B", "---", "<div>b</div>"])}`;
    const segments = parseGenerativeUiMessage(text, "complete");
    expect(segments?.map((segment) => segment.type)).toEqual(["widget", "widget"]);
  });

  test("clamps height and maxHeight to supported ranges and falls back title", () => {
    const text = headerBlock([
      "height: 10",
      "maxHeight: 9999",
      "subtitle: ",
      "---",
      "<div>clamped</div>",
    ]);
    const segments = parseGenerativeUiMessage(text, "complete");
    expect(segments?.[0]).toMatchObject({
      type: "widget",
      status: "ready",
      title: "Generative UI",
      subtitle: null,
      height: 80,
      maxHeight: 1400,
    });
  });

  test("supports JSON object fallback", () => {
    const payload = JSON.stringify({
      title: "JSON Widget",
      subtitle: "From JSON",
      html: "<p>json</p>",
      height: 400,
      maxHeight: 800,
    });
    const text = `\`\`\`generative-ui\n${payload}\n\`\`\``;
    const segments = parseGenerativeUiMessage(text, "complete");
    expect(segments).toEqual([
      {
        type: "widget",
        id: "generative-ui-0",
        status: "ready",
        title: "JSON Widget",
        subtitle: "From JSON",
        html: "<p>json</p>",
        height: 400,
        maxHeight: 800,
        errorMessage: null,
      },
    ]);
  });

  test("supports raw HTML fallback with the default title", () => {
    const text = "```generative-ui\n<div>raw html</div>\n```";
    const segments = parseGenerativeUiMessage(text, "complete");
    expect(segments).toEqual([
      {
        type: "widget",
        id: "generative-ui-0",
        status: "ready",
        title: "Generative UI",
        subtitle: null,
        html: "<div>raw html</div>",
        height: null,
        maxHeight: null,
        errorMessage: null,
      },
    ]);
  });

  test("supports 4-backtick outer fences containing triple backticks", () => {
    const text = [
      "````generative-ui",
      "title: Code block",
      "---",
      "<pre>```js",
      "const x = 1;",
      "```</pre>",
      "````",
    ].join("\n");
    const segments = parseGenerativeUiMessage(text, "complete");
    expect(segments?.[0]).toMatchObject({
      type: "widget",
      status: "ready",
      title: "Code block",
      html: "<pre>```js\nconst x = 1;\n```</pre>",
    });
  });

  test("matches case-insensitive info strings with up to 3 leading spaces", () => {
    const text = "   ```GENERATIVE-UI\ntitle: Case\n---\n<div>ok</div>\n   ```";
    expect(GENERATIVE_UI_FENCE_LANG).toBe("generative-ui");
    const segments = parseGenerativeUiMessage(text, "complete");
    expect(segments?.[0]).toMatchObject({
      type: "widget",
      status: "ready",
      title: "Case",
      html: "<div>ok</div>",
    });
  });

  test("streaming open fence emits a building widget without leaking raw HTML", () => {
    const text = [
      "Before text",
      "",
      "```generative-ui",
      "title: Streaming Calc",
      "subtitle: Live",
      "---",
      "<div>secret raw html</div>",
    ].join("\n");
    const segments = parseGenerativeUiMessage(text, "streaming");
    expect(segments).toEqual([
      { type: "markdown", text: "Before text" },
      {
        type: "widget",
        id: "generative-ui-0",
        status: "building",
        title: "Streaming Calc",
        subtitle: "Live",
        html: null,
        height: null,
        maxHeight: null,
        errorMessage: null,
      },
    ]);
    expect(JSON.stringify(segments)).not.toContain("secret raw html");
  });

  test("streaming closed fence emits a ready widget", () => {
    const text = headerBlock(["title: Closed", "---", "<div>done</div>"]);
    const segments = parseGenerativeUiMessage(text, "streaming");
    expect(segments?.[0]).toMatchObject({ status: "ready", html: "<div>done</div>" });
  });

  test("unclosed fence at complete emits an error widget", () => {
    const text = "```generative-ui\ntitle: Incomplete\n---\n<div>partial</div>";
    const segments = parseGenerativeUiMessage(text, "complete");
    expect(segments).toEqual([
      {
        type: "widget",
        id: "generative-ui-0",
        status: "error",
        title: "Incomplete",
        subtitle: null,
        html: null,
        height: null,
        maxHeight: null,
        errorMessage: "Generative UI block was incomplete.",
      },
    ]);
  });

  test("empty HTML emits an error widget", () => {
    const text = headerBlock(["title: Empty", "---", "   "]);
    const segments = parseGenerativeUiMessage(text, "complete");
    expect(segments?.[0]).toMatchObject({
      type: "widget",
      status: "error",
      title: "Empty",
      html: null,
    });
    if (segments?.[0]?.type === "widget") {
      expect(segments[0].errorMessage).toBeTruthy();
    }
  });

  test("oversized HTML emits an error widget", () => {
    const huge = `<div>${"a".repeat(MAX_WIDGET_HTML_BYTES)}</div>`;
    const text = headerBlock(["title: Huge", "---", huge]);
    const segments = parseGenerativeUiMessage(text, "complete");
    expect(segments?.[0]).toMatchObject({
      type: "widget",
      status: "error",
      title: "Huge",
      html: null,
    });
    if (segments?.[0]?.type === "widget") {
      expect(segments[0].errorMessage).toContain("too large");
      expect(segments[0].errorMessage).toContain(String(MAX_WIDGET_HTML_BYTES));
    }
  });
});
