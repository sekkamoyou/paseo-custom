import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import {
  expandLocalTildePath,
  getProjectIconsBatch,
  isMobileRenderable,
  parseProjectCreateOutput,
  prepareSvgForPluginIcon,
  sanitizeCliError,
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
