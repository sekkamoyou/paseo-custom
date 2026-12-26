import { describe, expect, test } from "bun:test";
import {
  DEFAULT_REMOTE_PREVIEW_SETTINGS,
  RemotePreviewPanelParamsSchema,
  RemotePreviewSettingsSchema,
  detectAgentLinksRpc,
  detectWorkspaceLinksRpc,
  htmlAssetRpc,
  htmlBundleRpc,
  remotePreviewSettings,
  tunnelStartRpc,
  tunnelStatusRpc,
  tunnelStopRpc,
} from "../shared/contracts";
import {
  buildNavigationBridgeScript,
  buildRuntimeAssetBridgeScript,
  extractExternalOrigin,
  extractHtmlTitle,
  extractLinksFromText,
  getMimeTypeForPath,
  normalizeInputFilePath,
  parseCloudflaredTunnelUrl,
  parseTailscaleServePorts,
  pickFreeServePort,
  resolveRelativeHref,
  shouldShowComposerPillOnDevice,
} from "../shared/preview-logic";

describe("contracts", () => {
  test("settings schema defaults match exported defaults", () => {
    expect(RemotePreviewSettingsSchema.parse({})).toEqual(
      DEFAULT_REMOTE_PREVIEW_SETTINGS,
    );
    expect(DEFAULT_REMOTE_PREVIEW_SETTINGS).toEqual({
      allowExternalResources: true,
      maxAssetSizeMb: 5,
      maxBundleSizeMb: 15,
      preferredTunnelProvider: "auto",
      tailscaleBinaryPath: "",
      cloudflaredBinaryPath: "",
    });
    expect(remotePreviewSettings.id).toBe("remote-preview");
    expect(remotePreviewSettings.scope).toBe("host");
    expect(remotePreviewSettings.version).toBe(1);
  });

  test("settings schema enforces ranges and provider choices", () => {
    expect(
      RemotePreviewSettingsSchema.safeParse({ maxAssetSizeMb: 0 }).success,
    ).toBe(false);
    expect(
      RemotePreviewSettingsSchema.safeParse({ maxAssetSizeMb: 26 }).success,
    ).toBe(false);
    expect(
      RemotePreviewSettingsSchema.safeParse({ maxBundleSizeMb: 1 }).success,
    ).toBe(false);
    expect(
      RemotePreviewSettingsSchema.safeParse({ maxBundleSizeMb: 51 }).success,
    ).toBe(false);
    expect(
      RemotePreviewSettingsSchema.safeParse({
        preferredTunnelProvider: "ngrok",
      }).success,
    ).toBe(false);
    expect(
      RemotePreviewSettingsSchema.safeParse({
        preferredTunnelProvider: "cloudflared",
        maxAssetSizeMb: 25,
        maxBundleSizeMb: 50,
      }).success,
    ).toBe(true);
  });

  test("RPC contracts expose the expected names", () => {
    expect(htmlBundleRpc.name).toBe("preview.html.bundle");
    expect(htmlAssetRpc.name).toBe("preview.html.asset");
    expect(detectWorkspaceLinksRpc.name).toBe("preview.links.detect");
    expect(detectAgentLinksRpc.name).toBe("preview.links.detect_agent");
    expect(tunnelStatusRpc.name).toBe("preview.tunnel.status");
    expect(tunnelStartRpc.name).toBe("preview.tunnel.start");
    expect(tunnelStopRpc.name).toBe("preview.tunnel.stop");
    expect(
      htmlAssetRpc.input.safeParse({
        baseFilePath: "/repo/index.html",
        ref: "img/a.png",
      }).success,
    ).toBe(true);
    expect(
      htmlAssetRpc.input.safeParse({
        baseFilePath: "",
        ref: "img/a.png",
      }).success,
    ).toBe(false);
    expect(
      htmlAssetRpc.output.safeParse({
        ok: true,
        mimeType: "image/png",
        base64: "AAAA",
        byteLength: 3,
        error: null,
      }).success,
    ).toBe(true);
  });

  test("workspace panel params schema allows empty params", () => {
    expect(RemotePreviewPanelParamsSchema.safeParse({}).success).toBe(true);
    expect(
      RemotePreviewPanelParamsSchema.safeParse({
        path: "/tmp/site/compare.html",
        tab: "html",
      }).success,
    ).toBe(true);
    expect(
      RemotePreviewPanelParamsSchema.safeParse({ tab: "tunnels" }).success,
    ).toBe(true);
    expect(
      RemotePreviewPanelParamsSchema.safeParse({ tab: "not-a-tab" }).success,
    ).toBe(false);
  });
});

describe("normalizeInputFilePath", () => {
  test("decodes POSIX file URLs and strips query/hash", () => {
    expect(
      normalizeInputFilePath(
        "file:///Users/me/My%20Site/index.html?x=1#top",
        "/Users/me",
      ),
    ).toBe("/Users/me/My Site/index.html");
    expect(
      normalizeInputFilePath("file://localhost/Users/me/site/a.html", "/Users/me"),
    ).toBe("/Users/me/site/a.html");
  });

  test("decodes Windows file URLs", () => {
    expect(
      normalizeInputFilePath("file:///C:/Users/me/site/index.html", "C:\\Users\\me"),
    ).toBe("C:/Users/me/site/index.html");
  });

  test("expands tilde paths", () => {
    expect(
      normalizeInputFilePath("~/docs/index.html", "/Users/me"),
    ).toBe("/Users/me/docs/index.html");
    expect(normalizeInputFilePath("~", "/Users/me")).toBe("/Users/me");
  });

  test("resolves relative paths against the workspace", () => {
    expect(
      normalizeInputFilePath("site/index.html?v=1#x", "/Users/me", "/repo"),
    ).toBe("/repo/site/index.html");
    expect(
      normalizeInputFilePath("./nested/page.htm", "/Users/me", "/repo/"),
    ).toBe("/repo/nested/page.htm");
  });

  test("normalizes absolute paths", () => {
    expect(
      normalizeInputFilePath("/repo/site/../other/index.html", "/Users/me"),
    ).toBe("/repo/other/index.html");
    expect(
      normalizeInputFilePath("C:\\repo\\site\\index.html", "C:\\Users\\me"),
    ).toBe("C:\\repo\\site\\index.html");
  });

  test("returns an empty string for empty input", () => {
    expect(normalizeInputFilePath("   ", "/Users/me", "/repo")).toBe("");
  });
});

describe("resolveRelativeHref", () => {
  test("resolves relative links against the current file", () => {
    expect(
      resolveRelativeHref("/repo/site/index.html", "about.html"),
    ).toBe("/repo/site/about.html");
    expect(
      resolveRelativeHref("/repo/site/index.html", "./page.html?x=1#h"),
    ).toBe("/repo/site/page.html");
    expect(
      resolveRelativeHref("/repo/site/index.html", "../styles/main.css"),
    ).toBe("/repo/styles/main.css");
    expect(
      resolveRelativeHref("/repo/site/index.html", "my%20page.html"),
    ).toBe("/repo/site/my page.html");
    expect(
      resolveRelativeHref("/repo/site/index.html", "/abs/page.html"),
    ).toBe("/abs/page.html");
  });

  test("ignores anchors and non-local schemes", () => {
    for (const href of [
      "#section",
      "https://example.com/a.html",
      "http://localhost:3000",
      "data:text/html,hi",
      "mailto:me@example.com",
      "javascript:void(0)",
      "//cdn.example.com/a.html",
      "",
    ]) {
      expect(resolveRelativeHref("/repo/site/index.html", href)).toBeNull();
    }
  });

  test("resolves Windows relative links and absolute Windows hrefs", () => {
    expect(
      resolveRelativeHref("C:\\repo\\site\\index.html", "..\\other\\page.html"),
    ).toBe("C:\\repo\\other\\page.html");
    expect(
      resolveRelativeHref("/repo/site/index.html", "C:\\repo\\abs.html"),
    ).toBe("C:\\repo\\abs.html");
  });
});

describe("getMimeTypeForPath", () => {
  test("maps images, fonts, media, and web assets", () => {
    const cases: readonly [string, string][] = [
      ["photo.PNG", "image/png"],
      ["photo.jpg", "image/jpeg"],
      ["photo.jpeg", "image/jpeg"],
      ["anim.gif", "image/gif"],
      ["photo.webp", "image/webp"],
      ["logo.svg", "image/svg+xml"],
      ["favicon.ico", "image/x-icon"],
      ["photo.avif", "image/avif"],
      ["photo.bmp", "image/bmp"],
      ["font.woff2", "font/woff2"],
      ["font.woff", "font/woff"],
      ["font.ttf", "font/ttf"],
      ["font.otf", "font/otf"],
      ["font.eot", "application/vnd.ms-fontobject"],
      ["clip.mp4", "video/mp4"],
      ["clip.webm", "video/webm"],
      ["song.mp3", "audio/mpeg"],
      ["song.wav", "audio/wav"],
      ["song.ogg", "audio/ogg"],
      ["style.css", "text/css"],
      ["app.js", "text/javascript"],
      ["app.mjs", "text/javascript"],
      ["data.json", "application/json"],
      ["index.html", "text/html"],
      ["index.htm", "text/html"],
      ["img/logo.PNG?v=1#x", "image/png"],
      ["archive.tar.gz", "application/octet-stream"],
      ["README", "application/octet-stream"],
    ];
    for (const [filePath, mime] of cases) {
      expect(getMimeTypeForPath(filePath)).toBe(mime);
    }
  });
});

describe("extractExternalOrigin", () => {
  test("returns only https origins", () => {
    expect(
      extractExternalOrigin("https://cdn.example.com/assets/app.js?v=1"),
    ).toBe("https://cdn.example.com");
    expect(extractExternalOrigin("https://cdn.example.com:8443/a")).toBe(
      "https://cdn.example.com:8443",
    );
    expect(extractExternalOrigin("http://cdn.example.com/a")).toBeNull();
    expect(extractExternalOrigin("//cdn.example.com/a")).toBeNull();
    expect(extractExternalOrigin("data:text/css,body{}")).toBeNull();
    expect(extractExternalOrigin("not a url")).toBeNull();
  });
});

describe("extractHtmlTitle", () => {
  test("extracts, decodes, and collapses the title", () => {
    expect(
      extractHtmlTitle(
        "<html><head><title lang=\"en\">  Hello &amp;\n  World </title></head></html>",
        "index.html",
      ),
    ).toBe("Hello & World");
  });

  test("falls back when a title is missing or empty", () => {
    expect(extractHtmlTitle("<html><body>Hi</body></html>", "index.html")).toBe(
      "index.html",
    );
    expect(
      extractHtmlTitle("<title>   </title>", "fallback.html"),
    ).toBe("fallback.html");
    expect(extractHtmlTitle("<title></title>", "  ")).toBe("Untitled");
  });
});

describe("extractLinksFromText", () => {
  test("extracts file URLs, local HTML paths, and localhost URLs in order", () => {
    const text = [
      "Open `public/index.html` or [docs](./docs/guide.htm#intro).",
      "Also file:///Users/me/site/page.html?x=1 and a bare index.html.",
      "Server: http://localhost:3000/app, https://127.0.0.1:5173/foo.",
      "Ignore https://example.com/page.html and mailto:me@example.com.",
      "Broken port http://localhost:99999/nope.",
    ].join("\n");
    const result = extractLinksFromText(text, "/Users/me", "/repo");
    expect(result.htmlPaths).toEqual([
      "/repo/public/index.html",
      "/repo/docs/guide.htm",
      "/Users/me/site/page.html",
      "/repo/index.html",
    ]);
    expect(result.localhostUrls).toEqual([
      "http://localhost:3000/app",
      "https://127.0.0.1:5173/foo",
    ]);
  });

  test("strips quotes, backticks, and markdown wrappers", () => {
    const result = extractLinksFromText(
      'See "site/a.html", \'site/b.htm\', `site/c.html`, <site/d.html>, [x](site/e.html), and (site/f.html).',
      "/home/user",
      "/work",
    );
    expect(result.htmlPaths).toEqual([
      "/work/site/a.html",
      "/work/site/b.htm",
      "/work/site/c.html",
      "/work/site/d.html",
      "/work/site/e.html",
      "/work/site/f.html",
    ]);
  });

  test("deduplicates links and ignores non-HTML file URLs", () => {
    const result = extractLinksFromText(
      "file:///work/a.html file:///work/a.html file:///work/styles.css http://localhost:3000 http://localhost:3000",
      "/home/user",
      "/work",
    );
    expect(result.htmlPaths).toEqual(["/work/a.html"]);
    expect(result.localhostUrls).toEqual(["http://localhost:3000"]);
  });

  test("resolves relative paths without a workspace as relative", () => {
    const result = extractLinksFromText("open ./page.html", "/home/user");
    expect(result.htmlPaths).toEqual(["page.html"]);
  });
});

describe("parseTailscaleServePorts", () => {
  test("extracts occupied ports from TCP and Web objects", () => {
    const raw = JSON.stringify({
      TCP: { "443": { HTTPS: true }, "8443": { HTTPS: true }, "bad": {} },
      Web: {
        "host.tailnet.ts.net:8443": { Handlers: {} },
        "host.tailnet.ts.net:10000": { Handlers: {} },
        "other:notaport": {},
      },
    });
    expect(parseTailscaleServePorts(raw)).toEqual([443, 8443, 10000]);
  });

  test("handles empty, malformed, and out-of-range input", () => {
    expect(parseTailscaleServePorts("")).toEqual([]);
    expect(parseTailscaleServePorts("not json")).toEqual([]);
    expect(parseTailscaleServePorts("[]")).toEqual([]);
    expect(
      parseTailscaleServePorts(
        JSON.stringify({ TCP: { "0": {}, "70000": {}, "8450": {} } }),
      ),
    ).toEqual([8450]);
  });
});

describe("pickFreeServePort", () => {
  test("picks the first free candidate port", () => {
    expect(pickFreeServePort([])).toBe(8443);
    expect(pickFreeServePort([8443, 8444])).toBe(8445);
    expect(pickFreeServePort(new Set([8443, 8445]))).toBe(8444);
  });

  test("moves past 8450 to 10000 and 10001", () => {
    const firstRange = [8443, 8444, 8445, 8446, 8447, 8448, 8449, 8450];
    expect(pickFreeServePort(firstRange)).toBe(10000);
    expect(pickFreeServePort([...firstRange, 10000])).toBe(10001);
    expect(pickFreeServePort([...firstRange, 10000, 10001])).toBeNull();
  });
});

describe("parseCloudflaredTunnelUrl", () => {
  test("extracts the quick tunnel URL and ignores api.trycloudflare.com", () => {
    const output = [
      "INF Requesting new quick Tunnel on trycloudflare.com...",
      "INF Using https://api.trycloudflare.com docs",
      "INF +--------------------------------------------------------------------------------------------+",
      "INF |  https://happy-words-123.trycloudflare.com                                                 |",
      "INF +--------------------------------------------------------------------------------------------+",
    ].join("\n");
    expect(parseCloudflaredTunnelUrl(output)).toBe(
      "https://happy-words-123.trycloudflare.com",
    );
  });

  test("returns null when no usable URL is present", () => {
    expect(parseCloudflaredTunnelUrl("")).toBeNull();
    expect(
      parseCloudflaredTunnelUrl("https://api.trycloudflare.com/v1"),
    ).toBeNull();
    expect(parseCloudflaredTunnelUrl("nothing here")).toBeNull();
  });
});

describe("buildNavigationBridgeScript", () => {
  test("builds a script that reports navigation and external links", () => {
    const script = buildNavigationBridgeScript();
    expect(script.startsWith("<script")).toBe(true);
    expect(script.endsWith("</script>")).toBe(true);
    expect(script).toContain("remote-preview:navigate");
    expect(script).toContain("remote-preview:external");
    expect(script).toContain("postMessage");
    expect(script).toContain("preventDefault");
    expect(script).toContain("'#'");
    expect(script).toContain("https?");
  });
});

describe("shouldShowComposerPillOnDevice", () => {
  test("always shows the pill on mobile even when the host is marked local", () => {
    for (const platform of ["ios", "android"] as const) {
      expect(
        shouldShowComposerPillOnDevice({
          platform,
          hostId: "host-local",
          localHostIds: ["host-local"],
        }),
      ).toBe(true);
      expect(
        shouldShowComposerPillOnDevice({
          platform,
          hostId: "host-other",
          localHostIds: [],
        }),
      ).toBe(true);
    }
  });

  test("hides the pill on web only for hosts marked local", () => {
    expect(
      shouldShowComposerPillOnDevice({
        platform: "web",
        hostId: "host-local",
        localHostIds: ["host-local", "another"],
      }),
    ).toBe(false);
    expect(
      shouldShowComposerPillOnDevice({
        platform: "web",
        hostId: "host-remote",
        localHostIds: ["host-local"],
      }),
    ).toBe(true);
    expect(
      shouldShowComposerPillOnDevice({
        platform: "web",
        hostId: "host-any",
        localHostIds: [],
      }),
    ).toBe(true);
  });
});

describe("buildRuntimeAssetBridgeScript", () => {
  test("builds a runtime asset bridge script with the required hooks", () => {
    const script = buildRuntimeAssetBridgeScript();
    expect(script.startsWith('<script data-remote-preview-assets="1">')).toBe(
      true,
    );
    expect(script.endsWith("</script>")).toBe(true);
    expect(script.indexOf("</script")).toBe(script.length - "</script>".length);
    expect(script).toContain("remote-preview:asset-request");
    expect(script).toContain("remote-preview:asset-response");
    expect(script).toContain("remote-preview:asset-chunk");
    expect(script).toContain("isLocalRef");
    expect(script).toContain("HTMLImageElement");
    expect(script).toContain("HTMLSourceElement");
    expect(script).toContain("HTMLVideoElement");
    expect(script).toContain("HTMLAudioElement");
    expect(script).toContain("__rpSrc");
    expect(script).toContain("setAttribute");
    expect(script).toContain("MutationObserver");
    expect(script).toContain("createObjectURL");
    expect(script).toContain("window.fetch");
  });
});
