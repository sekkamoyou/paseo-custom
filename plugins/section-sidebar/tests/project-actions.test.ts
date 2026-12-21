import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, test } from "bun:test";
import {
  CUSTOM_ICON_MAX_PX,
  clearProjectCustomIconImage,
  expandLocalTildePath,
  getProjectIcon,
  getProjectIconsBatch,
  isMobileRenderable,
  isOsascriptCancelError,
  listProjectDirectories,
  normalizePickedDirectoryPath,
  parseProjectCreateOutput,
  prepareSvgForPluginIcon,
  sanitizeCliError,
  setProjectCustomIconImage,
} from "../server/project-actions";

describe("expandLocalTildePath", () => {
  test("expands ~ and ~/ paths for local projects using the given home directory", () => {
    expect(expandLocalTildePath("~", false, "/Users/alice")).toBe("/Users/alice");
    expect(expandLocalTildePath("~/Dev/my-app", false, "/Users/alice")).toBe(
      path.join("/Users/alice", "Dev/my-app"),
    );
    expect(expandLocalTildePath("/opt/projects/app", false, "/Users/alice")).toBe(
      "/opt/projects/app",
    );
    expect(expandLocalTildePath("~other/app", false, "/Users/alice")).toBe(
      "~other/app",
    );
  });

  test("leaves remote paths untouched because remote home differs", () => {
    expect(expandLocalTildePath("~/Dev/my-app", true, "/Users/alice")).toBe(
      "~/Dev/my-app",
    );
    expect(expandLocalTildePath("~", true, "/Users/alice")).toBe("~");
    expect(expandLocalTildePath("/srv/app", true, "/Users/alice")).toBe("/srv/app");
  });
});

describe("parseProjectCreateOutput", () => {
  test("parses flat output with name and path", () => {
    expect(
      parseProjectCreateOutput(
        JSON.stringify({
          projectId: "prj_1",
          name: "my-app",
          path: "/Users/alice/Dev/my-app",
        }),
      ),
    ).toEqual({
      projectId: "prj_1",
      displayName: "my-app",
      rootPath: "/Users/alice/Dev/my-app",
    });
  });

  test("parses nested project output with displayName and rootPath", () => {
    expect(
      parseProjectCreateOutput(
        JSON.stringify({
          project: {
            projectId: "prj_2",
            displayName: "Nested App",
            rootPath: "/srv/nested",
          },
        }),
      ),
    ).toEqual({
      projectId: "prj_2",
      displayName: "Nested App",
      rootPath: "/srv/nested",
    });
  });

  test("parses id fallback fields", () => {
    expect(
      parseProjectCreateOutput(
        JSON.stringify({ id: "prj_3", name: "Id App", path: "/tmp/id-app" }),
      ),
    ).toEqual({
      projectId: "prj_3",
      displayName: "Id App",
      rootPath: "/tmp/id-app",
    });
  });

  test("tolerates whitespace, pretty printing, and log lines before JSON", () => {
    const pretty = JSON.stringify(
      { projectId: "prj_4", displayName: "Log App", rootPath: "/tmp/log-app" },
      null,
      2,
    );
    expect(
      parseProjectCreateOutput(`\n  warning: scanning git {repo}\n${pretty}\n`),
    ).toEqual({
      projectId: "prj_4",
      displayName: "Log App",
      rootPath: "/tmp/log-app",
    });
  });

  test("returns null for invalid or missing project id output", () => {
    expect(parseProjectCreateOutput("")).toBeNull();
    expect(parseProjectCreateOutput("not json")).toBeNull();
    expect(parseProjectCreateOutput(JSON.stringify({ name: "no-id" }))).toBeNull();
    expect(
      parseProjectCreateOutput(JSON.stringify({ projectId: "   ", name: "blank" })),
    ).toBeNull();
    expect(
      parseProjectCreateOutput(
        JSON.stringify({ project: { displayName: "missing id" } }),
      ),
    ).toBeNull();
  });

  test("prefers path over rootPath and name over displayName", () => {
    expect(
      parseProjectCreateOutput(
        JSON.stringify({
          projectId: "prj_5",
          name: "Name",
          displayName: "Display",
          path: "/path/first",
          rootPath: "/root/second",
        }),
      ),
    ).toEqual({
      projectId: "prj_5",
      displayName: "Name",
      rootPath: "/path/first",
    });
  });
});

describe("sanitizeCliError", () => {
  test("extracts the message from multi-line Paseo --json stderr errors", () => {
    const stderr = JSON.stringify(
      {
        error: {
          code: "PROJECT_CREATE_FAILED",
          message: "Directory not found: /nonexistent",
        },
      },
      null,
      2,
    );
    expect(
      sanitizeCliError({ stderr }, "Failed to create project."),
    ).toBe("Directory not found: /nonexistent");
  });

  test("supports flat error and message JSON forms and stdout fallback", () => {
    expect(
      sanitizeCliError(
        { stderr: JSON.stringify({ error: "Source missing" }) },
        "Failed.",
      ),
    ).toBe("Source missing");
    expect(
      sanitizeCliError(
        { stderr: JSON.stringify({ message: "Top-level failure" }) },
        "Failed.",
      ),
    ).toBe("Top-level failure");
    expect(
      sanitizeCliError(
        { stderr: "", stdout: JSON.stringify({ error: { message: "Stdout failure" } }) },
        "Failed.",
      ),
    ).toBe("Stdout failure");
  });

  test("uses the first non-empty line for plain-text stderr", () => {
    expect(
      sanitizeCliError(
        { stderr: "\n  Warning: something happened  \nsecond line\n" },
        "Failed.",
      ),
    ).toBe("Warning: something happened");
  });

  test("redacts --host credentials and URLs inside JSON error messages", () => {
    const stderr = JSON.stringify(
      {
        error: {
          code: "REMOTE_FAILED",
          message:
            "Connect with --host user:secret@myhost failed: wss://relay.example/token http://10.0.0.2:9000/path",
        },
      },
      null,
      2,
    );
    expect(sanitizeCliError({ stderr }, "Failed.")).toBe(
      "Connect with --host <redacted> failed: <redacted> <redacted>",
    );
  });

  test("falls back when no error detail is available", () => {
    expect(sanitizeCliError({ stderr: "   " }, "Fallback message")).toBe(
      "Fallback message",
    );
    expect(sanitizeCliError(null, "Fallback message")).toBe("Fallback message");
  });
});

describe("isMobileRenderable", () => {
  test("accepts validated SVGs and raster data URIs only", () => {
    expect(
      isMobileRenderable({
        dataUri: "data:image/svg+xml;base64,PHN2Zy8+",
        svg: "<svg/>",
      }),
    ).toBe(true);
    expect(
      isMobileRenderable({
        dataUri: "data:image/svg+xml;base64,PHN2Zy8+",
        svg: null,
      }),
    ).toBe(false);
    expect(
      isMobileRenderable({
        dataUri: "data:image/png;base64,iVBORw0KGgo=",
        svg: null,
      }),
    ).toBe(true);
    expect(isMobileRenderable({ dataUri: null, svg: null })).toBe(false);
  });
});

describe("prepareSvgForPluginIcon", () => {
  test("strips BOM, XML declaration, leading comments, and DOCTYPE before the root svg", () => {
    const raw = `\uFEFF<?xml version="1.0" encoding="UTF-8"?>
<!-- Generator: Adobe Illustrator 28.0.0, SVG Export Plug-In . SVG Version: 6.00 Build 0) -->
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M0 0h16v16z"/></svg>`;
    expect(prepareSvgForPluginIcon(raw)).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><path d="M0 0h16v16z"/></svg>',
    );
  });

  test("strips DOCTYPE with an internal subset and additional leading comments", () => {
    const raw = `<?xml version="1.0"?>
<!DOCTYPE svg [
  <!ENTITY ns_svg "http://www.w3.org/2000/svg">
]>
<!-- second comment -->
<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>`;
    expect(prepareSvgForPluginIcon(raw)).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>',
    );
  });

  test("inlines class rules from style blocks, merges selectors, and ignores at-rules", () => {
    const raw = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
  <style>
    /* palette */
    .cls-1, .cls-2 { fill: #5340d6; stroke: none; }
    path.cls-2 { stroke: url(#linear-gradient-2); opacity: .38 !important; }
    .cls-3 { fill: none; }
    @media (prefers-color-scheme: dark) {
      .cls-1 { fill: #ffffff; }
      .cls-3 { fill: #111111; }
    }
    @keyframes spin { from { opacity: 0; } to { opacity: 1; } }
    .btn { fill: "#ff0000"; }
  </style>
  <defs><linearGradient id="linear-gradient-2"></linearGradient></defs>
  <path class="cls-1 cls-2" d="M0 0h24v24z"/>
  <path class="cls-3" fill="#00aa00" d="M2 2h20v20z"/>
  <path class='btn' d="M4 4h16v16z"/>
</svg>`;
    const result = prepareSvgForPluginIcon(raw);
    expect(result).not.toBeNull();
    expect(result).not.toContain("<style");
    expect(result).not.toContain("@media");
    expect(result).not.toContain("!important");
    expect(result).toContain('fill="#5340d6"');
    expect(result).toContain('stroke="url(#linear-gradient-2)"');
    expect(result).toContain('opacity=".38"');
    expect(result).not.toContain("#ffffff");
    expect(result).not.toContain("#111111");
    expect(result).not.toContain('fill="none"');
    expect(result).toContain('class="cls-3" fill="#00aa00"');
    expect(result).toContain('fill="&quot;#ff0000&quot;"');
  });

  test("preserves explicit inline attributes instead of overwriting them", () => {
    const raw = `<svg xmlns="http://www.w3.org/2000/svg"><style>.a { fill: #ff0000; opacity: .25; stroke: #0000ff; }</style><path class="a" fill="#00ff00" opacity="0.9" d="M0 0h1v1z"/></svg>`;
    const result = prepareSvgForPluginIcon(raw);
    expect(result).not.toBeNull();
    expect(result).toContain('fill="#00ff00"');
    expect(result).toContain('opacity="0.9"');
    expect(result).toContain('stroke="#0000ff"');
    expect(result).not.toContain('fill="#ff0000"');
    expect(result).not.toContain('opacity=".25"');
  });

  test("still rejects disallowed SVG content and keeps internal hrefs", () => {
    const wrap = (content: string) =>
      `<svg xmlns="http://www.w3.org/2000/svg"><style>.a { fill: #ff0000; }</style>${content}</svg>`;
    expect(
      prepareSvgForPluginIcon(wrap("<script>alert(1)</script>")),
    ).toBeNull();
    expect(
      prepareSvgForPluginIcon(wrap("<foreignObject><div/></foreignObject>")),
    ).toBeNull();
    expect(
      prepareSvgForPluginIcon(
        wrap('<path class="a" onclick="alert(1)" d="M0 0"/>'),
      ),
    ).toBeNull();
    expect(
      prepareSvgForPluginIcon(
        wrap('<use href="https://example.com/icon.svg#x"/>'),
      ),
    ).toBeNull();
    expect(
      prepareSvgForPluginIcon(
        wrap('<image xlink:href="http://example.com/icon.png"/>'),
      ),
    ).toBeNull();
    expect(
      prepareSvgForPluginIcon(
        '<svg xmlns="http://www.w3.org/2000/svg"><use href="#shape"/></svg>',
      ),
    ).not.toBeNull();
    expect(prepareSvgForPluginIcon("not an svg")).toBeNull();
  });

  test("adds width and height from viewBox when missing", () => {
    const result = prepareSvgForPluginIcon(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><path d="M0 0h28v28z"/></svg>',
    );
    expect(result).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width="28" height="28"><path d="M0 0h28v28z"/></svg>',
    );
  });

  test("strips Illustrator root style containing only enable-background", () => {
    const result = prepareSvgForPluginIcon(
      '<svg xmlns="http://www.w3.org/2000/svg" style="enable-background:new 0 0 100 100;" viewBox="0 0 28 28"><path d="M0 0h28v28z"/></svg>',
    );
    expect(result).not.toBeNull();
    expect(result).not.toContain("enable-background");
    expect(result).toContain('width="28"');
    expect(result).toContain('height="28"');

    const kept = prepareSvgForPluginIcon(
      '<svg xmlns="http://www.w3.org/2000/svg" style="fill:red;enable-background:new 0 0 100 100;" viewBox="0 0 28 28"><path d="M0 0h28v28z"/></svg>',
    );
    expect(kept).not.toBeNull();
    expect(kept).toContain("enable-background");
  });

  test("preserves existing width and height attributes and fills only missing ones", () => {
    const both = prepareSvgForPluginIcon(
      '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32" viewBox="0 0 28 28"><path d="M0 0h28v28z"/></svg>',
    );
    expect(both).not.toBeNull();
    expect(both).toContain('width="64"');
    expect(both).toContain('height="32"');
    expect(both).not.toContain('width="28"');
    expect(both).not.toContain('height="28"');

    const widthOnly = prepareSvgForPluginIcon(
      '<svg xmlns="http://www.w3.org/2000/svg" width="64" viewBox="0 0 28 28"><path d="M0 0h28v28z"/></svg>',
    );
    expect(widthOnly).toContain('width="64"');
    expect(widthOnly).toContain('height="28"');
    expect(widthOnly).not.toContain('width="28"');

    const invalidViewBox = prepareSvgForPluginIcon(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 -1 28"><path d="M0 0h28v28z"/></svg>',
    );
    expect(invalidViewBox).not.toBeNull();
    expect(invalidViewBox).not.toContain('width=');
    expect(invalidViewBox).not.toContain('height=');
  });
});

describe("getProjectIconsBatch", () => {
  test("returns icons keyed by projectId for valid SVG and raster projects", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "paseo-section-icons-"));
    const svgDir = path.join(root, "svg-project");
    const pngDir = path.join(root, "png-project");
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const svgProjectId = `batch-svg-${stamp}`;
    const pngProjectId = `batch-png-${stamp}`;

    try {
      await mkdir(svgDir, { recursive: true });
      await mkdir(pngDir, { recursive: true });
      await writeFile(
        path.join(svgDir, "favicon.svg"),
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><rect width="28" height="28" fill="#5340d6"/></svg>',
      );
      await writeFile(
        path.join(pngDir, "icon.png"),
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );

      const result = await getProjectIconsBatch({
        projects: [
          { projectId: svgProjectId, rootPath: svgDir },
          { projectId: pngProjectId, rootPath: pngDir },
        ],
      });

      const svgIcon = result.icons[svgProjectId];
      expect(svgIcon).toBeDefined();
      expect(svgIcon?.svg).toContain("<svg");
      expect(svgIcon?.svg).toContain('width="28"');
      expect(svgIcon?.svg).toContain('height="28"');
      expect(svgIcon?.dataUri?.startsWith("data:image/svg+xml")).toBe(true);

      const pngIcon = result.icons[pngProjectId];
      expect(pngIcon).toBeDefined();
      expect(pngIcon?.svg).toBeNull();
      expect(pngIcon?.dataUri?.startsWith("data:image/png")).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function createSolidPng(
  width: number,
  height: number,
  rgba: readonly [number, number, number, number],
): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const offset = rowStart + 1 + x * 4;
      raw[offset] = rgba[0];
      raw[offset + 1] = rgba[1];
      raw[offset + 2] = rgba[2];
      raw[offset + 3] = rgba[3];
    }
  }
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function readPngDimensions(bytes: Buffer): { width: number; height: number } {
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
  };
}

async function withTempPaseoHome<T>(
  run: (paseoHome: string) => Promise<T>,
): Promise<T> {
  const previous = process.env.PASEO_HOME;
  const paseoHome = await mkdtemp(path.join(tmpdir(), "paseo-sidebar-home-"));
  process.env.PASEO_HOME = paseoHome;
  try {
    return await run(paseoHome);
  } finally {
    if (previous === undefined) {
      delete process.env.PASEO_HOME;
    } else {
      process.env.PASEO_HOME = previous;
    }
    await rm(paseoHome, { recursive: true, force: true });
  }
}

describe("custom project icon images", () => {
  test("normalizes and saves SVG data URIs, invalidates cache, and clears them", async () => {
    await withTempPaseoHome(async (paseoHome) => {
      const rootDir = path.join(paseoHome, "project-root");
      await mkdir(rootDir, { recursive: true });
      const projectId = `svg-icon-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const rawSvg = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Generator: Adobe Illustrator -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20">
  <style>
    .a { fill: #124356; }
    @media (prefers-color-scheme: dark) { .a { fill: #ffffff; } }
  </style>
  <path class="a" d="M0 0h20v20z"/>
</svg>`;
      const dataUri = `data:image/svg+xml;base64,${Buffer.from(rawSvg, "utf8").toString("base64")}`;

      // Populate the empty cache before creating the custom icon.
      const before = await getProjectIcon({ projectId, rootPath: rootDir });
      expect(before).toEqual({ dataUri: null, svg: null });

      const setResult = await setProjectCustomIconImage({ projectId, dataUri });
      expect(setResult.ok).toBe(true);
      expect(setResult.revision).toBeTruthy();
      expect(setResult.error).toBeNull();

      const iconsDir = path.join(
        paseoHome,
        "plugin-settings",
        "section-sidebar",
        "project-icons",
      );
      const savedPath = path.join(iconsDir, `${projectId}.svg`);
      const savedSvg = await readFile(savedPath, "utf8");
      expect(savedSvg).not.toContain("<style");
      expect(savedSvg).not.toContain("#ffffff");
      expect(savedSvg).toContain('fill="#124356"');
      expect(savedSvg).toContain('width="20"');
      expect(savedSvg).toContain('height="20"');

      const afterSave = await getProjectIcon({ projectId, rootPath: rootDir });
      expect(afterSave.svg).toBe(savedSvg);
      expect(afterSave.dataUri?.startsWith("data:image/svg+xml")).toBe(true);

      const clearResult = await clearProjectCustomIconImage({ projectId });
      expect(clearResult).toEqual({ ok: true, error: null });

      const afterClear = await getProjectIcon({ projectId, rootPath: rootDir });
      expect(afterClear).toEqual({ dataUri: null, svg: null });
      const remainingEntries = await readdir(iconsDir).catch(() => []);
      expect(
        remainingEntries.filter((name) => name.startsWith(`${projectId}.`)),
      ).toEqual([]);
    });
  });

  test("downscales large raster PNGs to fit 64px via sips on macOS", async () => {
    await withTempPaseoHome(async (paseoHome) => {
      const sourcePath = path.join(paseoHome, "large-icon.png");
      const originalPng = createSolidPng(128, 96, [83, 64, 214, 255]);
      await writeFile(sourcePath, originalPng);
      const projectId = `png-icon-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      const result = await setProjectCustomIconImage({ projectId, sourcePath });
      expect(result.ok).toBe(true);
      expect(result.revision).toBeTruthy();
      expect(result.error).toBeNull();

      const outputPath = path.join(
        paseoHome,
        "plugin-settings",
        "section-sidebar",
        "project-icons",
        `${projectId}.png`,
      );
      const outputBytes = await readFile(outputPath);
      const dimensions = readPngDimensions(outputBytes);
      if (process.platform === "darwin") {
        expect(CUSTOM_ICON_MAX_PX).toBe(64);
        expect(dimensions).toEqual({ width: 64, height: 48 });
      } else {
        expect(dimensions).toEqual({ width: 128, height: 96 });
      }
    });
  });

  test("rejects path traversal project ids and invalid SVG content", async () => {
    await withTempPaseoHome(async (paseoHome) => {
      const validSvgDataUri = `data:image/svg+xml;base64,${Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>',
        "utf8",
      ).toString("base64")}`;

      for (const badProjectId of ["../escape", "a/b", "a\\b", "..", "."]) {
        const result = await setProjectCustomIconImage({
          projectId: badProjectId,
          dataUri: validSvgDataUri,
        });
        expect(result.ok).toBe(false);
        expect(result.revision).toBeNull();
        expect(result.error).toBeTruthy();

        const clearResult = await clearProjectCustomIconImage({
          projectId: badProjectId,
        });
        expect(clearResult.ok).toBe(false);
      }

      const projectId = `invalid-svg-${Date.now()}`;
      const invalidDataUri = `data:image/svg+xml;base64,${Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        "utf8",
      ).toString("base64")}`;
      const invalidResult = await setProjectCustomIconImage({
        projectId,
        dataUri: invalidDataUri,
      });
      expect(invalidResult).toEqual({
        ok: false,
        revision: null,
        error: "INVALID_SVG",
      });
      const escapedPath = path.join(
        paseoHome,
        "plugin-settings",
        "section-sidebar",
        "project-icons",
        "../escape.svg",
      );
      const escapedEntries = await readdir(path.dirname(escapedPath)).catch(
        () => [],
      );
      expect(escapedEntries).not.toContain("escape.svg");
    });
  });
});

describe("listProjectDirectories", () => {
  test("lists sorted non-hidden subdirectories and detects git repositories", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "paseo-sidebar-dirs-"));
    try {
      await mkdir(path.join(root, "BetaApp"), { recursive: true });
      await mkdir(path.join(root, "alpha"), { recursive: true });
      await mkdir(path.join(root, "gamma"), { recursive: true });
      await mkdir(path.join(root, "alpha", ".git"), { recursive: true });
      await mkdir(path.join(root, ".hidden"), { recursive: true });
      await writeFile(path.join(root, "file.txt"), "file");

      const result = await listProjectDirectories({ path: root });
      expect(result.ok).toBe(true);
      expect(result.currentPath).toBe(root);
      expect(result.entries.map((entry) => entry.name)).toEqual([
        "alpha",
        "BetaApp",
        "gamma",
      ]);
      expect(
        result.entries.find((entry) => entry.name === "alpha")?.isGitRepo,
      ).toBe(true);
      expect(
        result.entries.find((entry) => entry.name === "BetaApp")?.isGitRepo,
      ).toBe(false);
      expect(result.entries.some((entry) => entry.name === "file.txt")).toBe(
        false,
      );
      expect(result.entries.some((entry) => entry.name === ".hidden")).toBe(
        false,
      );
      expect(result.parentPath).toBe(path.dirname(root));
      expect(result.homePath).toBe(homedir());
      expect(result.truncated).toBe(false);
      expect(result.remoteUnsupported).toBe(false);
      expect(result.error).toBeNull();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("includes hidden subdirectories when showHidden is true", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "paseo-sidebar-dirs-"));
    try {
      await mkdir(path.join(root, ".secret"), { recursive: true });
      await mkdir(path.join(root, "visible"), { recursive: true });

      const visibleOnly = await listProjectDirectories({ path: root });
      expect(visibleOnly.entries.map((entry) => entry.name)).toEqual([
        "visible",
      ]);

      const withHidden = await listProjectDirectories({
        path: root,
        showHidden: true,
      });
      expect(withHidden.entries.map((entry) => entry.name)).toEqual(
        [".secret", "visible"].sort((a, b) =>
          a.localeCompare(b, undefined, { sensitivity: "base" }),
        ),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("falls back to the parent directory for a partial or non-existent child path", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "paseo-sidebar-dirs-"));
    try {
      const child = path.join(root, "child");
      const file = path.join(root, "file.txt");
      await mkdir(child, { recursive: true });
      await writeFile(file, "file");

      const partial = await listProjectDirectories({
        path: path.join(child, "missing-folder"),
      });
      expect(partial.ok).toBe(true);
      expect(partial.currentPath).toBe(child);
      expect(partial.entries).toEqual([]);

      const fromFile = await listProjectDirectories({ path: file });
      expect(fromFile.ok).toBe(true);
      expect(fromFile.currentPath).toBe(root);
      expect(fromFile.entries.map((entry) => entry.name)).toEqual(["child"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("returns NOT_A_DIRECTORY when neither the path nor its parent is a directory", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "paseo-sidebar-dirs-"));
    try {
      const invalid = path.join(root, "missing-one", "missing-two");
      const result = await listProjectDirectories({ path: invalid });
      expect(result).toEqual({
        ok: false,
        currentPath: null,
        parentPath: null,
        homePath: homedir(),
        entries: [],
        truncated: false,
        remoteUnsupported: false,
        error: "NOT_A_DIRECTORY",
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("normalizePickedDirectoryPath", () => {
  test("trims whitespace, strips trailing slashes, and preserves POSIX root", () => {
    expect(normalizePickedDirectoryPath("  /Users/alice/Dev/ \n")).toBe(
      "/Users/alice/Dev",
    );
    expect(normalizePickedDirectoryPath("/")).toBe("/");
    expect(normalizePickedDirectoryPath("///")).toBe("/");
    expect(normalizePickedDirectoryPath("   \n")).toBeNull();
    expect(normalizePickedDirectoryPath("")).toBeNull();
  });

  test("strips Windows trailing separators and preserves drive roots", () => {
    expect(normalizePickedDirectoryPath("C:\\")).toBe("C:\\");
    expect(normalizePickedDirectoryPath("C:/")).toBe("C:/");
    expect(normalizePickedDirectoryPath("C:\\Users\\alice\\")).toBe(
      "C:\\Users\\alice",
    );
    expect(normalizePickedDirectoryPath("C:\\Users\\alice/")).toBe(
      "C:\\Users\\alice",
    );
  });
});

describe("isOsascriptCancelError", () => {
  test("recognizes -128 and User canceled errors case-insensitively", () => {
    expect(
      isOsascriptCancelError({
        stderr: "execution error: User canceled. (-128)",
      }),
    ).toBe(true);
    expect(isOsascriptCancelError({ stderr: "execution error: (-128)" })).toBe(
      true,
    );
    expect(isOsascriptCancelError(new Error("USER CANCELED"))).toBe(true);
  });

  test("returns false for non-cancel errors", () => {
    expect(
      isOsascriptCancelError({
        stderr: "execution error: No user interaction allowed. (-1713)",
      }),
    ).toBe(false);
    expect(isOsascriptCancelError(new Error("boom"))).toBe(false);
    expect(isOsascriptCancelError(null)).toBe(false);
  });
});
