import { describe, expect, test } from "bun:test";
import type { PaseoApi } from "@getpaseo/client";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  RemotePreviewPanelParamsSchema,
} from "../shared/contracts";
import {
  detectAgentLinks,
  detectWorkspaceLinks,
  resolveMissingHtmlPath,
  resolveWorkspaceDirectory,
} from "../server/link-scanner";

async function withWorkspace(
  files: Record<string, string>,
  run: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), "remote-preview-links-"));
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

interface TimelineCall {
  agentId: string;
  options: Record<string, unknown>;
}

function createFakePaseo(input: {
  workspaceDir: string;
  timelineTexts: Record<string, string[]>;
  timelineItems?: Record<string, unknown[]>;
  hostAgents?: { id: string; cwd: string; background?: boolean }[];
  listCalls?: Record<string, unknown>[];
  timelineCalls?: TimelineCall[];
  includeBackgroundAgent?: boolean;
}): PaseoApi {
  const workspaceAgents = [
    {
      id: "agent-1",
      cwd: input.workspaceDir,
      background: false,
    },
    ...(input.includeBackgroundAgent
      ? [
          {
            id: "agent-bg",
            cwd: input.workspaceDir,
            background: true,
          },
        ]
      : []),
  ];
  const hostAgents = input.hostAgents
    ? input.hostAgents.map((agent) => ({
        id: agent.id,
        cwd: agent.cwd,
        background: agent.background ?? false,
      }))
    : workspaceAgents;
  return {
    workspaces: {
      ref: () => ({
        refresh: async () => ({
          id: "ws-1",
          projectId: "proj-1",
          projectRootPath: input.workspaceDir,
          workspaceDirectory: input.workspaceDir,
          name: "workspace",
        }),
        current: () => null,
        directory: input.workspaceDir,
      }),
    },
    agents: {
      list: async (options: Record<string, unknown>) => {
        input.listCalls?.push(options);
        const filter =
          options &&
          typeof options === "object" &&
          "filter" in options &&
          options.filter &&
          typeof options.filter === "object"
            ? (options.filter as { workspaceId?: string })
            : null;
        const selected = filter?.workspaceId ? workspaceAgents : hostAgents;
        return {
          requestId: "req-1",
          entries: selected.map((agent) => ({ agent })),
          pageInfo: {
            nextCursor: null,
            prevCursor: null,
            hasMore: false,
          },
        };
      },
      ref: (agentId: string) => ({
        timeline: {
          refetch: async (options: Record<string, unknown>) => {
            input.timelineCalls?.push({ agentId, options });
            const customItems = input.timelineItems?.[agentId];
            const entries = customItems
              ? customItems.map((item) => ({ item }))
              : (input.timelineTexts[agentId] ?? []).map((text, index) => ({
                  item: {
                    type:
                      index % 2 === 0 ? "user_message" : "assistant_message",
                    text,
                  },
                }));
            return {
              requestId: "req-2",
              agentId,
              agent: {
                id: agentId,
                cwd: input.workspaceDir,
              },
              entries,
            };
          },
        },
      }),
    },
  } as unknown as PaseoApi;
}

describe("resolveWorkspaceDirectory", () => {
  test("reads workspaceDirectory from a refreshed workspace", async () => {
    const paseo = createFakePaseo({
      workspaceDir: "/repo/site",
      timelineTexts: {},
    });
    expect(await resolveWorkspaceDirectory(paseo, "ws-1")).toBe("/repo/site");
  });

  test("falls back to the handle directory and null on failure", async () => {
    const fallback = {
      workspaces: {
        ref: () => ({
          refresh: async () => null,
          current: () => null,
          directory: "/fallback/dir",
        }),
      },
    } as unknown as PaseoApi;
    expect(await resolveWorkspaceDirectory(fallback, "ws-1")).toBe(
      "/fallback/dir",
    );
    const failing = {
      workspaces: {
        ref: () => {
          throw new Error("unavailable");
        },
      },
    } as unknown as PaseoApi;
    expect(await resolveWorkspaceDirectory(failing, "ws-1")).toBeNull();
  });
});

describe("detectWorkspaceLinks", () => {
  test("collects chat links first, then shallow workspace files", async () => {
    await withWorkspace(
      {
        "index.html": "home",
        "about.html": "about",
        "public/home.html": "home in public",
        "docs/guide.htm": "guide",
        "dist/shallow.html": "dist shallow",
        "dist/assets/deep/page.html": "deep page",
        "dist/a/b/c/too-deep.html": "too deep",
        "node_modules/pkg/ignored.html": "ignored",
        ".git/hook.html": "ignored",
        ".next/page.html": "ignored",
        "notes.txt": "not html",
      },
      async (dir) => {
        const listCalls: Record<string, unknown>[] = [];
        const timelineCalls: TimelineCall[] = [];
        const paseo = createFakePaseo({
          workspaceDir: dir,
          includeBackgroundAgent: true,
          listCalls,
          timelineCalls,
          timelineTexts: {
            "agent-1": [
              `Review ./public/home.html and http://localhost:3000/preview, plus file://${dir}/index.html`,
              `Also ${dir}/dist/assets/deep/page.html, ./missing/gone.html, and https://127.0.0.1:5173/app`,
            ],
            "agent-bg": ["./about.html should not be scanned from background agents"],
          },
        });

        const result = await detectWorkspaceLinks(paseo, "ws-1");
        expect(result.workspacePath).toBe(dir);

        const expectedChat = [
          path.join(dir, "public/home.html"),
          path.join(dir, "index.html"),
          path.join(dir, "dist/assets/deep/page.html"),
        ];
        expect(result.htmlFiles.slice(0, 3)).toEqual(
          expectedChat.map((filePath) => ({
            path: filePath,
            name: path.basename(filePath),
            source: "chat",
          })),
        );

        const workspaceFiles = result.htmlFiles.slice(3);
        expect(workspaceFiles.every((file) => file.source === "workspace")).toBe(
          true,
        );
        expect(workspaceFiles.map((file) => path.relative(dir, file.path))).toEqual([
          "about.html",
          "dist/shallow.html",
          "docs/guide.htm",
        ]);
        expect(
          result.htmlFiles.map((file) => file.path),
        ).not.toContain(path.join(dir, "dist/a/b/c/too-deep.html"));
        expect(result.htmlFiles.map((file) => file.path)).not.toContain(
          path.join(dir, "node_modules/pkg/ignored.html"),
        );
        expect(result.htmlFiles.map((file) => file.path)).not.toContain(
          path.join(dir, ".git/hook.html"),
        );
        expect(result.htmlFiles.map((file) => file.path)).not.toContain(
          path.join(dir, ".next/page.html"),
        );
        expect(result.htmlFiles.map((file) => file.path)).not.toContain(
          path.join(dir, "missing/gone.html"),
        );

        expect(result.localhostLinks).toEqual([
          {
            url: "http://localhost:3000/preview",
            host: "localhost",
            port: 3000,
            source: "chat",
          },
          {
            url: "https://127.0.0.1:5173/app",
            host: "127.0.0.1",
            port: 5173,
            source: "chat",
          },
        ]);

        expect(listCalls[0]).toMatchObject({
          filter: {
            workspaceId: "ws-1",
            excludeSubagents: true,
            includeArchived: true,
          },
          sort: [{ key: "updated_at", direction: "desc" }],
          page: { limit: 8 },
        });
        expect(timelineCalls.map((call) => call.agentId)).toEqual(["agent-1"]);
        expect(timelineCalls[0]?.options).toEqual({
          direction: "tail",
          limit: 20,
          wholeTurns: true,
        });
      },
    );
  });

  test("caps workspace HTML files at 20 and sorts them", async () => {
    const files: Record<string, string> = {};
    for (let index = 0; index < 25; index += 1) {
      const name = `page-${String(index).padStart(2, "0")}.html`;
      files[name] = name;
    }
    await withWorkspace(files, async (dir) => {
      const paseo = createFakePaseo({
        workspaceDir: dir,
        timelineTexts: {},
      });
      const result = await detectWorkspaceLinks(paseo, "ws-1");
      expect(result.htmlFiles).toHaveLength(20);
      expect(result.htmlFiles.map((file) => file.name)).toEqual(
        Array.from({ length: 20 }, (_, index) => `page-${String(index).padStart(2, "0")}.html`),
      );
      expect(result.localhostLinks).toEqual([]);
    });
  });

  test("returns empty results when the workspace cannot be resolved", async () => {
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
    expect(await detectWorkspaceLinks(paseo, "ws-1")).toEqual({
      workspacePath: null,
      htmlFiles: [],
      localhostLinks: [],
    });
  });

  test("extracts HTML paths from tool call and tool result items", async () => {
    await withWorkspace(
      {
        "tool-write.html": "write",
        "tool-shell.html": "shell",
        "tool-result.html": "result",
      },
      async (dir) => {
        const paseo = createFakePaseo({
          workspaceDir: dir,
          timelineTexts: {},
          timelineItems: {
            "agent-1": [
              {
                type: "tool_call",
                name: "Write",
                detail: {
                  type: "write",
                  filePath: path.join(dir, "tool-write.html"),
                  content: "x".repeat(20_000),
                },
              },
              {
                type: "tool_call",
                name: "Bash",
                detail: {
                  type: "shell",
                  command: `cp a ${path.join(dir, "tool-shell.html")}`,
                  output: "y".repeat(50_000),
                },
              },
              {
                type: "tool_result",
                output: `Created ${path.join(dir, "tool-result.html")}`,
                result: "ok",
              },
            ],
          },
        });
        const result = await detectWorkspaceLinks(paseo, "ws-1");
        expect(
          result.htmlFiles
            .filter((file) => file.source === "chat")
            .map((file) => file.path),
        ).toEqual([
          path.join(dir, "tool-write.html"),
          path.join(dir, "tool-shell.html"),
          path.join(dir, "tool-result.html"),
        ]);
      },
    );
  });

  test("scans recent host agents after current workspace chat mentions", async () => {
    await withWorkspace(
      { "ws-chat.html": "chat", "ws-file.html": "file" },
      async (dir) => {
        const otherDir = await mkdtemp(
          path.join(tmpdir(), "remote-preview-other-"),
        );
        try {
          const otherFile = path.join(otherDir, "other-chat.html");
          await writeFile(otherFile, "other");
          const listCalls: Record<string, unknown>[] = [];
          const paseo = createFakePaseo({
            workspaceDir: dir,
            timelineTexts: {
              "agent-1": [path.join(dir, "ws-chat.html")],
              "agent-other": [otherFile],
            },
            hostAgents: [
              { id: "agent-1", cwd: dir },
              { id: "agent-other", cwd: otherDir },
            ],
            listCalls,
          });
          const result = await detectWorkspaceLinks(paseo, "ws-1");
          expect(result.htmlFiles[0]).toEqual({
            path: path.join(dir, "ws-chat.html"),
            name: "ws-chat.html",
            source: "chat",
          });
          expect(result.htmlFiles[1]).toEqual({
            path: otherFile,
            name: "other-chat.html",
            source: "chat",
          });
          expect(
            result.htmlFiles.find(
              (file) => file.path === path.join(dir, "ws-file.html"),
            ),
          ).toEqual({
            path: path.join(dir, "ws-file.html"),
            name: "ws-file.html",
            source: "workspace",
          });
          expect(listCalls.length).toBeGreaterThanOrEqual(2);
          expect(listCalls[1]).toMatchObject({
            sort: [{ key: "updated_at", direction: "desc" }],
            page: { limit: 10 },
          });
        } finally {
          await rm(otherDir, { recursive: true, force: true });
        }
      },
    );
  });
});

describe("detectAgentLinks", () => {
  test("inspects the active agent's recent turns with a 20-turn limit", async () => {
    await withWorkspace({ "active.html": "active" }, async (dir) => {
      const timelineCalls: TimelineCall[] = [];
      const paseo = createFakePaseo({
        workspaceDir: dir,
        timelineTexts: {
          "agent-1": [
            `Open ${path.join(dir, "active.html")} and http://localhost:4000/app`,
          ],
        },
        timelineCalls,
      });
      const result = await detectAgentLinks(paseo, "agent-1", "ws-1");
      expect(result.htmlFiles).toEqual([
        {
          path: path.join(dir, "active.html"),
          name: "active.html",
          source: "chat",
        },
      ]);
      expect(result.localhostLinks).toEqual([
        {
          url: "http://localhost:4000/app",
          host: "localhost",
          port: 4000,
          source: "chat",
        },
      ]);
      expect(timelineCalls[0]?.options).toEqual({
        direction: "tail",
        limit: 20,
        wholeTurns: true,
      });
    });
  });
});

describe("resolveMissingHtmlPath", () => {
  test("resolves a bare filename from recent chat mentions first", async () => {
    await withWorkspace({ "keep.txt": "x" }, async (dir) => {
      const chatDir = await mkdtemp(path.join(tmpdir(), "remote-preview-chat-"));
      try {
        const chatFile = path.join(chatDir, "compare.html");
        await writeFile(chatFile, "chat");
        const paseo = createFakePaseo({
          workspaceDir: dir,
          timelineTexts: { "agent-1": [`Created ${chatFile}`] },
        });
        const result = await resolveMissingHtmlPath(
          "compare.html",
          path.join(dir, "compare.html"),
          paseo,
          "ws-1",
          dir,
        );
        expect(result).toEqual({ path: chatFile, error: null });
      } finally {
        await rm(chatDir, { recursive: true, force: true });
      }
    });
  });

  test("resolves nested workspace files up to depth 4 while ignoring node_modules", async () => {
    await withWorkspace(
      {
        "a/b/c/d/compare.html": "deep",
        "node_modules/pkg/compare.html": "ignored",
        "dist/dist-compare.html": "dist",
      },
      async (dir) => {
        const paseo = createFakePaseo({
          workspaceDir: dir,
          timelineTexts: {},
        });
        const nested = await resolveMissingHtmlPath(
          "compare.html",
          path.join(dir, "compare.html"),
          paseo,
          "ws-1",
          dir,
        );
        expect(nested).toEqual({
          path: path.join(dir, "a/b/c/d/compare.html"),
          error: null,
        });
        const dist = await resolveMissingHtmlPath(
          "dist-compare.html",
          path.join(dir, "dist-compare.html"),
          paseo,
          "ws-1",
          dir,
        );
        expect(dist).toEqual({
          path: path.join(dir, "dist/dist-compare.html"),
          error: null,
        });
      },
    );
  });

  test("resolves from temp directories and prefers the newest mtime", async () => {
    const tempRoot = process.platform === "win32" ? tmpdir() : "/tmp";
    const dirA = await mkdtemp(path.join(tempRoot, "rp-fallback-a-"));
    const dirB = await mkdtemp(path.join(tempRoot, "rp-fallback-b-"));
    try {
      const fileName = `compare-${Date.now()}-${Math.floor(Math.random() * 100_000)}.html`;
      const olderFile = path.join(dirA, fileName);
      const newerFile = path.join(dirB, fileName);
      await writeFile(olderFile, "older");
      await writeFile(newerFile, "newer");
      const now = Date.now();
      await utimes(olderFile, new Date(now - 120_000), new Date(now - 120_000));
      await utimes(newerFile, new Date(now - 10_000), new Date(now - 10_000));
      const paseo = {
        workspaces: {
          ref: () => {
            throw new Error("no workspace");
          },
        },
        agents: {
          list: async () => ({ entries: [] }),
        },
      } as unknown as PaseoApi;
      const result = await resolveMissingHtmlPath(
        fileName,
        path.join(tmpdir(), fileName),
        paseo,
      );
      expect(result).toEqual({ path: newerFile, error: null });
    } finally {
      await rm(dirA, { recursive: true, force: true });
      await rm(dirB, { recursive: true, force: true });
    }
  });

  test("finds a sibling temp folder even when another temp folder has 600 files", async () => {
    const tempRoot = process.platform === "win32" ? tmpdir() : "/tmp";
    const noisyDir = await mkdtemp(path.join(tempRoot, "rp-aaa-noisy-"));
    const targetDir = await mkdtemp(path.join(tempRoot, "rp-zzz-target-report-"));
    try {
      await Promise.all(
        Array.from({ length: 600 }, (_, index) =>
          writeFile(
            path.join(noisyDir, `noise-${String(index).padStart(3, "0")}.txt`),
            "noise",
          ),
        ),
      );
      const targetFile = path.join(targetDir, "compare.html");
      await writeFile(targetFile, "target");
      const future = new Date(Date.now() + 60_000);
      await utimes(targetFile, future, future);

      const paseo = {
        workspaces: {
          ref: () => {
            throw new Error("no workspace");
          },
        },
        agents: {
          list: async () => ({ entries: [] }),
        },
      } as unknown as PaseoApi;
      const result = await resolveMissingHtmlPath(
        "compare.html",
        path.join(tmpdir(), "compare.html"),
        paseo,
      );
      expect(result).toEqual({ path: targetFile, error: null });
    } finally {
      await rm(noisyDir, { recursive: true, force: true });
      await rm(targetDir, { recursive: true, force: true });
    }
  });

  test("accepts empty params so the panel stays in the parameterless launcher", () => {
    expect(RemotePreviewPanelParamsSchema.safeParse({}).success).toBe(true);
    expect(
      RemotePreviewPanelParamsSchema.safeParse({
        path: "/tmp/compare.html",
        tab: "html",
      }).success,
    ).toBe(true);
  });

  test("does not fall back for explicit absolute paths and reports the checked path", async () => {
    await withWorkspace({ "compare.html": "workspace" }, async (dir) => {
      const paseo = createFakePaseo({
        workspaceDir: dir,
        timelineTexts: {},
      });
      const missingAbsolute = path.join(dir, "missing-dir", "compare.html");
      const result = await resolveMissingHtmlPath(
        missingAbsolute,
        missingAbsolute,
        paseo,
        "ws-1",
        dir,
      );
      expect(result.path).toBeNull();
      expect(result.error).toContain(missingAbsolute);

      const missingName = `rp-missing-${Date.now()}.html`;
      const missingRelative = path.join(dir, missingName);
      const fallbackResult = await resolveMissingHtmlPath(
        missingName,
        missingRelative,
        paseo,
        "ws-1",
        dir,
      );
      expect(fallbackResult.path).toBeNull();
      expect(fallbackResult.error).toContain(missingRelative);
    });
  });
});
