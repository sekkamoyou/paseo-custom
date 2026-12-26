import { describe, expect, test } from "bun:test";
import type { PaseoApi } from "@getpaseo/client";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { bundleHtmlFile, loadLocalHtmlAsset } from "../server/html-bundler";
import { resolveMissingHtmlPath } from "../server/link-scanner";

async function withTempSite(
  files: Record<string, string | Uint8Array>,
  run: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), "remote-preview-bundler-"));
  try {
    for (const [relativePath, content] of Object.entries(files)) {
      const fullPath = path.join(dir, relativePath);
      await mkdir(path.dirname(fullPath), { recursive: true });
      await writeFile(fullPath, content);
    }
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_B64 = PNG_BYTES.toString("base64");
const GIF_BYTES = Buffer.from("GIF89a");
const GIF_B64 = GIF_BYTES.toString("base64");
const ICO_BYTES = Buffer.from([0, 0, 1, 0]);
const ICO_B64 = ICO_BYTES.toString("base64");
const JPEG_BYTES = Buffer.from([255, 216, 255, 224]);
const JPEG_B64 = JPEG_BYTES.toString("base64");
const SVG_BYTES = Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\"/>");
const SVG_B64 = SVG_BYTES.toString("base64");
const FONT_BYTES = Buffer.from("wOF2");
const FONT_B64 = FONT_BYTES.toString("base64");
const MP4_BYTES = Buffer.from("mp4!");
const MP4_B64 = MP4_BYTES.toString("base64");
const MP3_BYTES = Buffer.from("mp3!");
const MP3_B64 = MP3_BYTES.toString("base64");

describe("bundleHtmlFile", () => {
  test("inlines images, srcset, CSS, fonts, scripts, icons, and media", async () => {
    const html = `<!doctype html>
<html>
<head>
  <title>Demo &amp; Site</title>
  <link rel="icon" href="img/favicon.ico">
  <link rel="stylesheet" href="css/site.css">
  <style>.hero { background: url("img/hero.png"); }</style>
</head>
<body>
  <img src="img/logo.png" srcset="img/logo.png 1x, img/logo@2x.png 2x" alt="Logo">
  <picture>
    <source srcset="img/hero.webp 640w, https://cdn.example.com/ext.png 1x">
    <img src="img/hero.png">
  </picture>
  <video poster="img/poster.jpg" src="media/clip.mp4"></video>
  <audio src="media/song.mp3"></audio>
  <div style="background-image: url('img/hero.png')"></div>
  <svg><image href="img/logo.png" xlink:href="img/logo.png" /></svg>
  <script src="js/app.js" type="module"></script>
  <script>console.log("inline")</script>
</body>
</html>`;

    await withTempSite(
      {
        "index.html": html,
        "css/site.css": [
          '@import "./base.css";',
          ".hero { background: url('../img/hero.png'); }",
          "@font-face { src: url('../fonts/font.woff2') format('woff2'); }",
          ".remote { background: url(https://cdn.example.com/bg.png); }",
        ].join("\n"),
        "css/base.css": [
          '@import "theme.css";',
          '@import url("./sub/extra.css");',
          "body { margin: 0; background: url(../img/bg.gif); }",
        ].join("\n"),
        "css/theme.css": ":root { --brand: url(../img/brand.svg); }",
        "css/sub/extra.css": ".extra { background: url(../../img/extra.png); }",
        "js/app.js": 'const html = "</script>"; console.log(html);',
        "img/favicon.ico": ICO_BYTES,
        "img/logo.png": PNG_BYTES,
        "img/logo@2x.png": PNG_BYTES,
        "img/hero.png": PNG_BYTES,
        "img/hero.webp": JPEG_BYTES,
        "img/poster.jpg": JPEG_BYTES,
        "img/bg.gif": GIF_BYTES,
        "img/brand.svg": SVG_BYTES,
        "img/extra.png": PNG_BYTES,
        "fonts/font.woff2": FONT_BYTES,
        "media/clip.mp4": MP4_BYTES,
        "media/song.mp3": MP3_BYTES,
      },
      async (dir) => {
        const result = await bundleHtmlFile(path.join(dir, "index.html"));

        expect(result.title).toBe("Demo & Site");
        expect(result.assetCount).toBeGreaterThan(5);
        expect(result.skipped).toEqual([]);

        expect(result.html).not.toContain('src="img/logo.png"');
        expect(result.html).toContain(`src="data:image/png;base64,${PNG_B64}"`);
        expect(result.html).toContain(`data:image/png;base64,${PNG_B64} 1x, data:image/png;base64,${PNG_B64} 2x`);
        expect(result.html).toContain(
          `srcset="data:image/webp;base64,${JPEG_B64} 640w, https://cdn.example.com/ext.png 1x"`,
        );

        expect(result.html).not.toContain("<base");
        expect(result.html).not.toContain('href="css/site.css"');
        expect(result.html).not.toContain("@import");
        expect(result.html).toContain("<style>");
        expect(result.html).toContain(`data:image/gif;base64,${GIF_B64}`);
        expect(result.html).toContain(`data:image/svg+xml;base64,${SVG_B64}`);
        expect(result.html).toContain(`data:font/woff2;base64,${FONT_B64}`);
        expect(result.html).toContain(`data:image/png;base64,${PNG_B64}`);
        expect(result.html).toContain(
          "url(https://cdn.example.com/bg.png)",
        );
        expect(result.html).toContain(
          `<link rel="icon" href="data:image/x-icon;base64,${ICO_B64}">`,
        );

        expect(result.html).toContain(
          `poster="data:image/jpeg;base64,${JPEG_B64}"`,
        );
        expect(result.html).toContain(
          `src="data:video/mp4;base64,${MP4_B64}"`,
        );
        expect(result.html).toContain(
          `src="data:audio/mpeg;base64,${MP3_B64}"`,
        );
        expect(result.html).toContain(
          `style="background-image: url(data:image/png;base64,${PNG_B64})"`,
        );
        expect(result.html).toContain(
          `<image href="data:image/png;base64,${PNG_B64}" xlink:href="data:image/png;base64,${PNG_B64}" />`,
        );

        expect(result.html).not.toContain('src="js/app.js"');
        expect(result.html).toContain('<script type="module">');
        expect(result.html).toContain("<\\/script>");
        expect(result.html).toContain('console.log("inline")');

        expect(result.externalResourceOrigins).toEqual([
          "https://cdn.example.com",
        ]);

        const bridge = '<script data-remote-preview-bridge="1">';
        const bridgeIndex = result.html.indexOf(bridge);
        const bodyIndex = result.html.lastIndexOf("</body>");
        expect(bridgeIndex).toBeGreaterThan(0);
        expect(bridgeIndex).toBeLessThan(bodyIndex);
        expect(result.html).toContain("remote-preview:navigate");
        expect(result.html).toContain("remote-preview:external");

        expect(result.byteLength).toBe(Buffer.byteLength(result.html, "utf8"));
        expect(result.mtimeMs).toBeGreaterThan(0);
      },
    );
  });

  test("resolves and removes <base href>", async () => {
    const html = `<!doctype html>
<html>
<head><base target="_blank" href="assets/"></head>
<body><img src="pic.png"><a href="page.html">Next</a></body>
</html>`;

    await withTempSite(
      {
        "site/index.html": html,
        "site/assets/pic.png": PNG_BYTES,
      },
      async (dir) => {
        const result = await bundleHtmlFile(path.join(dir, "site/index.html"));
        expect(result.html).not.toContain("<base");
        expect(result.html).not.toContain("assets/");
        expect(result.html).toContain(`data:image/png;base64,${PNG_B64}`);
        expect(result.html).toContain('<a href="page.html">Next</a>');
        expect(result.assetCount).toBe(1);
        expect(result.skipped).toEqual([]);
      },
    );
  });

  test("routes relative references through an external <base href>", async () => {
    const html = `<html><head><base href="https://cdn.example.com/assets/"></head><body><img src="pic.png"><link rel="stylesheet" href="app.css"></body></html>`;
    await withTempSite({ "index.html": html }, async (dir) => {
      const result = await bundleHtmlFile(path.join(dir, "index.html"));
      expect(result.html).not.toContain("<base");
      expect(result.html).toContain(
        'src="https://cdn.example.com/assets/pic.png"',
      );
      expect(result.html).toContain(
        'href="https://cdn.example.com/assets/app.css"',
      );
      expect(result.externalResourceOrigins).toEqual([
        "https://cdn.example.com",
      ]);
    });
  });

  test("reports missing files and skipped oversized assets", async () => {
    const html = `<!doctype html>
<html><body>
  <img src="img/small.png">
  <img src="img/big.png">
  <img src="img/missing.png">
  <link rel="stylesheet" href="css/missing.css">
  <script src="js/missing.js"></script>
</body></html>`;
    const small = Buffer.from([1, 2, 3, 4]);
    const big = Buffer.alloc(200, 7);

    await withTempSite(
      {
        "index.html": html,
        "img/small.png": small,
        "img/big.png": big,
      },
      async (dir) => {
        const result = await bundleHtmlFile(path.join(dir, "index.html"), {
          maxAssetBytes: 50,
          maxTotalBytes: 1024 * 1024,
        });
        expect(result.html).toContain(
          `data:image/png;base64,${small.toString("base64")}`,
        );
        expect(result.assetCount).toBe(1);
        const byRef = new Map(
          result.skipped.map((asset) => [asset.ref, asset.reason]),
        );
        expect(byRef.get("img/big.png")).toBe("exceeds max asset size");
        expect(byRef.get("img/missing.png")).toBe("missing");
        expect(byRef.get("css/missing.css")).toBe("missing");
        expect(byRef.get("js/missing.js")).toBe("missing");
        expect(result.html).toContain('src="img/big.png"');
        expect(result.html).toContain('src="img/missing.png"');
        expect(result.html).toContain('href="css/missing.css"');
        expect(result.html).toContain('src="js/missing.js"');
      },
    );
  });

  test("enforces the total bundle size budget", async () => {
    const html = '<img src="a.png"><img src="b.png">';
    const bytes = Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const dataUriLength =
      `data:image/png;base64,`.length + bytes.toString("base64").length;
    const maxTotalBytes =
      Buffer.byteLength(html, "utf8") + dataUriLength + 5;

    await withTempSite(
      { "index.html": html, "a.png": bytes, "b.png": bytes },
      async (dir) => {
        const result = await bundleHtmlFile(path.join(dir, "index.html"), {
          maxAssetBytes: 1024,
          maxTotalBytes,
        });
        expect(result.html).toContain(
          `data:image/png;base64,${bytes.toString("base64")}`,
        );
        expect(result.html).toContain('src="b.png"');
        expect(result.skipped).toContainEqual({
          ref: "b.png",
          reason: "exceeds total bundle size",
        });
        expect(result.assetCount).toBe(1);
      },
    );
  });

  test("resolves nested @import up to depth 3 and skips deeper imports", async () => {
    const html = '<link rel="stylesheet" href="css/a.css">';
    await withTempSite(
      {
        "index.html": html,
        "css/a.css": '@import "b.css"; .a { color: red; }',
        "css/b.css": '@import "c.css"; .b { color: orange; }',
        "css/c.css": '@import "d.css"; .c { color: yellow; }',
        "css/d.css": '@import "e.css"; .d { color: green; }',
        "css/e.css": ".e { color: blue; }",
      },
      async (dir) => {
        const result = await bundleHtmlFile(path.join(dir, "index.html"));
        expect(result.html).toContain(".a {");
        expect(result.html).toContain(".b {");
        expect(result.html).toContain(".c {");
        expect(result.html).toContain(".d {");
        expect(result.html).not.toContain(".e {");
        expect(result.skipped).toContainEqual({
          ref: "e.css",
          reason: "max @import depth exceeded",
        });
      },
    );
  });

  test("guards against circular @import chains", async () => {
    const html = '<link rel="stylesheet" href="css/cycle-a.css">';
    await withTempSite(
      {
        "index.html": html,
        "css/cycle-a.css": '@import "./cycle-b.css"; .cycle-a { color: red; }',
        "css/cycle-b.css": '@import "./cycle-a.css"; .cycle-b { color: blue; }',
      },
      async (dir) => {
        const result = await bundleHtmlFile(path.join(dir, "index.html"));
        expect(result.html).toContain(".cycle-a {");
        expect(result.html).toContain(".cycle-b {");
        expect(result.skipped).toContainEqual({
          ref: "./cycle-a.css",
          reason: "circular @import",
        });
      },
    );
  });

  test("injects runtime asset bridge before inline scripts without head or body tags", async () => {
    const html =
      '<!doctype html><html lang="ko"><meta charset="utf-8"><style>body{margin:0}</style><script>draw();</script></html>';
    await withTempSite({ "dynamic.html": html }, async (dir) => {
      const result = await bundleHtmlFile(path.join(dir, "dynamic.html"));
      const htmlOpenEnd = result.html.indexOf(">", result.html.indexOf("<html")) + 1;
      const metaIndex = result.html.indexOf('<meta charset="utf-8">');
      const assetIndex = result.html.indexOf("data-remote-preview-assets");
      const styleIndex = result.html.indexOf("<style>");
      const scriptIndex = result.html.indexOf("<script>draw();</script>");
      expect(metaIndex).toBeGreaterThanOrEqual(0);
      expect(metaIndex).toBeLessThan(200);
      expect(metaIndex).toBeLessThan(assetIndex);
      expect(assetIndex).toBeGreaterThan(htmlOpenEnd - 1);
      expect(assetIndex).toBeLessThan(styleIndex);
      expect(assetIndex).toBeLessThan(scriptIndex);
      expect(result.html).toContain("<script>draw();</script>");
      expect(result.html).toContain("remote-preview:asset-request");
      expect(result.html).toContain("data-remote-preview-bridge");
    });
  });

  test("keeps meta charset before the runtime asset bridge and within 200 bytes", async () => {
    const withMeta =
      '<!doctype html><html lang="ko"><meta charset="utf-8"><style>body{margin:0}</style><script>draw();</script></html>';
    const withoutMeta =
      '<!doctype html><html lang="ko"><style>body{margin:0}</style><script>draw();</script></html>';

    await withTempSite(
      { "with-meta.html": withMeta, "without-meta.html": withoutMeta },
      async (dir) => {
        for (const fileName of ["with-meta.html", "without-meta.html"]) {
          const result = await bundleHtmlFile(path.join(dir, fileName));
          const metaIndex = result.html.indexOf('<meta charset="utf-8">');
          const assetIndex = result.html.indexOf("data-remote-preview-assets");
          const scriptIndex = result.html.indexOf("<script>draw();</script>");
          expect(metaIndex).toBeGreaterThanOrEqual(0);
          expect(metaIndex).toBeLessThan(200);
          expect(metaIndex).toBeLessThan(assetIndex);
          expect(assetIndex).toBeLessThan(scriptIndex);
        }
        const bundledWithout = await bundleHtmlFile(
          path.join(dir, "without-meta.html"),
        );
        expect(
          bundledWithout.html.match(/<meta charset="utf-8">/g)?.length,
        ).toBe(1);
      },
    );
  });

  test("injects runtime asset bridge right after <head> when present", async () => {
    const html =
      '<!doctype html><html><head><script>early();</script></head><body><img src="pic.png"><script>late();</script></body></html>';
    await withTempSite(
      { "index.html": html, "pic.png": PNG_BYTES },
      async (dir) => {
        const result = await bundleHtmlFile(path.join(dir, "index.html"));
        const headEnd = result.html.indexOf(">", result.html.indexOf("<head")) + 1;
        const assetIndex = result.html.indexOf("data-remote-preview-assets");
        const earlyIndex = result.html.indexOf("<script>early();</script>");
        expect(assetIndex).toBeGreaterThanOrEqual(headEnd);
        expect(assetIndex).toBeLessThan(earlyIndex);
        expect(assetIndex).toBeLessThan(
          result.html.indexOf("<script>late();</script>"),
        );
      },
    );
  });

  test("injects the navigation bridge at the end of fragment HTML", async () => {
    const html = "<div>Hello fragment</div>";
    await withTempSite({ "fragment.html": html }, async (dir) => {
      const result = await bundleHtmlFile(path.join(dir, "fragment.html"));
      expect(result.title).toBe("fragment.html");
      expect(
        result.html.startsWith(
          '<meta charset="utf-8">\n<script data-remote-preview-assets="1">',
        ),
      ).toBe(true);
      expect(result.html).toContain(html);
      const fragmentIndex = result.html.indexOf(html);
      const bridgeIndex = result.html.indexOf("data-remote-preview-bridge");
      expect(fragmentIndex).toBeGreaterThan(0);
      expect(bridgeIndex).toBeGreaterThan(fragmentIndex);
      expect(result.html).toContain("remote-preview:navigate");
    });
  });

  test("resolves file:// image URLs and root-relative workspace paths statically", async () => {
    await withTempSite(
      {
        "assets/pic.png": PNG_BYTES,
        "public/pub.gif": GIF_BYTES,
        "dist/dist.svg": SVG_BYTES,
        "file-asset.png": PNG_BYTES,
        "site/keep.txt": "x",
      },
      async (dir) => {
        const fileAssetPath = path.join(dir, "file-asset.png");
        const html = `<!doctype html>
<html><body>
  <img src="file://${fileAssetPath}">
  <img src="/assets/pic.png">
  <img src="/public/pub.gif">
  <img src="/dist/dist.svg">
</body></html>`;
        const htmlPath = path.join(dir, "site", "index.html");
        await writeFile(htmlPath, html);
        const result = await bundleHtmlFile(htmlPath, { workspacePath: dir });
        expect(result.skipped).toEqual([]);
        expect(result.html).toContain(`data:image/png;base64,${PNG_B64}`);
        expect(result.html).toContain(`data:image/gif;base64,${GIF_B64}`);
        expect(result.html).toContain(`data:image/svg+xml;base64,${SVG_B64}`);
        expect(result.html.match(/data:image\/png;base64,/g)?.length).toBe(2);
      },
    );
  });

  test("resolves file:// image URLs and root-relative paths matching exact absolute files", async () => {
    await withTempSite(
      {
        "site/index.html": "<div>placeholder</div>",
        "exact.png": PNG_BYTES,
      },
      async (dir) => {
        const exactPath = path.join(dir, "exact.png");
        const html = `<html><body><img src="${exactPath}"></body></html>`;
        const htmlPath = path.join(dir, "site", "index.html");
        await writeFile(htmlPath, html);
        const result = await bundleHtmlFile(htmlPath);
        expect(result.skipped).toEqual([]);
        expect(result.html).toContain(`data:image/png;base64,${PNG_B64}`);
      },
    );
  });

  test("throws for missing files and directories", async () => {
    await withTempSite({ "dir/keep.txt": "x" }, async (dir) => {
      await expect(
        bundleHtmlFile(path.join(dir, "missing.html")),
      ).rejects.toThrow();
      await expect(bundleHtmlFile(path.join(dir, "dir"))).rejects.toThrow();
    });
  });

  test("resolves and bundles a bare filename from a nested workspace folder", async () => {
    await withTempSite(
      {
        "pages/compare.html":
          "<!doctype html><html><body><h1>Found</h1></body></html>",
      },
      async (dir) => {
        const paseo = {
          workspaces: {
            ref: () => ({
              refresh: async () => null,
              current: () => null,
              directory: null,
            }),
          },
          agents: {
            list: async () => ({ entries: [] }),
          },
        } as unknown as PaseoApi;
        const resolution = await resolveMissingHtmlPath(
          "compare.html",
          path.join(dir, "compare.html"),
          paseo,
          undefined,
          dir,
        );
        expect(resolution.path).toBe(path.join(dir, "pages/compare.html"));
        expect(resolution.error).toBeNull();
        const result = await bundleHtmlFile(resolution.path ?? "");
        expect(result.html).toContain("<h1>Found</h1>");
        expect(result.title).toBe("compare.html");
      },
    );
  });
});

describe("loadLocalHtmlAsset", () => {
  test("loads relative assets and strips query/hash", async () => {
    await withTempSite(
      {
        "page/index.html": "<html></html>",
        "page/img/a-now-light.png": PNG_BYTES,
      },
      async (dir) => {
        const baseFilePath = path.join(dir, "page/index.html");
        const result = await loadLocalHtmlAsset(
          baseFilePath,
          "img/a-now-light.png?v=2#frag",
        );
        expect(result).toEqual({
          ok: true,
          mimeType: "image/png",
          base64: PNG_B64,
          byteLength: PNG_BYTES.byteLength,
          error: null,
        });
      },
    );
  });

  test("loads file:// URLs, including percent-encoded paths", async () => {
    await withTempSite(
      {
        "page/index.html": "<html></html>",
        "page/img/a-now-light.png": PNG_BYTES,
        "page/img/space name.gif": GIF_BYTES,
      },
      async (dir) => {
        const baseFilePath = path.join(dir, "page/index.html");
        const pngPath = path.join(dir, "page/img/a-now-light.png");
        const pngUrl = pathToFileURL(pngPath).href;
        expect(pngUrl.startsWith("file://")).toBe(true);
        const pngResult = await loadLocalHtmlAsset(baseFilePath, pngUrl);
        expect(pngResult.ok).toBe(true);
        expect(pngResult.mimeType).toBe("image/png");
        expect(pngResult.base64).toBe(PNG_B64);

        const spacedUrl = pathToFileURL(
          path.join(dir, "page/img/space name.gif"),
        ).href;
        expect(spacedUrl).toContain("%20");
        const spacedResult = await loadLocalHtmlAsset(baseFilePath, spacedUrl);
        expect(spacedResult.ok).toBe(true);
        expect(spacedResult.mimeType).toBe("image/gif");
        expect(spacedResult.base64).toBe(GIF_B64);
      },
    );
  });

  test("resolves root-relative /paths against htmlDir and workspacePath", async () => {
    await withTempSite(
      {
        "site/index.html": "<html></html>",
        "site/img/root-rel.png": PNG_BYTES,
        "workspace/site/index.html": "<html></html>",
        "workspace/assets/ws-pic.gif": GIF_BYTES,
        "workspace/public/pub-pic.svg": SVG_BYTES,
        "workspace/dist/dist-pic.jpg": JPEG_BYTES,
      },
      async (dir) => {
        const htmlDirBase = path.join(dir, "site/index.html");
        const htmlDirResult = await loadLocalHtmlAsset(
          htmlDirBase,
          "/img/root-rel.png",
        );
        expect(htmlDirResult.ok).toBe(true);
        expect(htmlDirResult.base64).toBe(PNG_B64);

        const workspacePath = path.join(dir, "workspace");
        const workspaceBase = path.join(workspacePath, "site/index.html");
        const wsResult = await loadLocalHtmlAsset(
          workspaceBase,
          "/assets/ws-pic.gif",
          { workspacePath },
        );
        expect(wsResult.ok).toBe(true);
        expect(wsResult.mimeType).toBe("image/gif");
        expect(wsResult.base64).toBe(GIF_B64);

        const publicResult = await loadLocalHtmlAsset(
          workspaceBase,
          "/public/pub-pic.svg",
          { workspacePath },
        );
        expect(publicResult.ok).toBe(true);
        expect(publicResult.base64).toBe(SVG_B64);

        const distResult = await loadLocalHtmlAsset(
          workspaceBase,
          "/dist/dist-pic.jpg",
          { workspacePath },
        );
        expect(distResult.ok).toBe(true);
        expect(distResult.mimeType).toBe("image/jpeg");
        expect(distResult.base64).toBe(JPEG_B64);

        const exactPathResult = await loadLocalHtmlAsset(
          workspaceBase,
          path.join(workspacePath, "assets/ws-pic.gif"),
        );
        expect(exactPathResult.ok).toBe(true);
        expect(exactPathResult.base64).toBe(GIF_B64);
      },
    );
  });

  test("rejects external URLs, non-local schemes, and missing files cleanly", async () => {
    await withTempSite({ "page/index.html": "<html></html>" }, async (dir) => {
      const baseFilePath = path.join(dir, "page/index.html");
      for (const ref of [
        "https://example.com/a.png",
        "http://example.com/a.png",
        "//cdn.example.com/a.png",
        "data:image/png;base64,AAAA",
        "javascript:alert(1)",
        "blob:https://example.com/abc",
        "mailto:me@example.com",
        "#anchor",
        "img/missing.png",
      ]) {
        const result = await loadLocalHtmlAsset(baseFilePath, ref);
        expect(result.ok).toBe(false);
        expect(result.mimeType).toBe("");
        expect(result.base64).toBe("");
        expect(result.byteLength).toBe(0);
        expect(typeof result.error).toBe("string");
        expect((result.error ?? "").length).toBeGreaterThan(0);
      }
    });
  });

  test("enforces maxAssetBytes", async () => {
    await withTempSite(
      {
        "page/index.html": "<html></html>",
        "page/img/a.png": PNG_BYTES,
      },
      async (dir) => {
        const result = await loadLocalHtmlAsset(
          path.join(dir, "page/index.html"),
          "img/a.png",
          { maxAssetBytes: 2 },
        );
        expect(result.ok).toBe(false);
        expect(result.base64).toBe("");
        expect(result.error).toContain("maximum size");

        const allowed = await loadLocalHtmlAsset(
          path.join(dir, "page/index.html"),
          "img/a.png",
          { maxAssetBytes: PNG_BYTES.byteLength },
        );
        expect(allowed.ok).toBe(true);
        expect(allowed.base64).toBe(PNG_B64);
      },
    );
  });
});
