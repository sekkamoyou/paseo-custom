import { describe, expect, test } from "bun:test";
import { findSvgIconProblem } from "@getpaseo/plugin";
import {
  GRAPH_LANE_COLORS,
  buildBranchHierarchyTree,
  computeCommitGraphLayout,
  graphWidthForLaneCount,
  isValidCommitHash,
  isValidRefFilter,
  parseCommitFilesOutput,
  parseGitLogRecords,
  parseGitRefsOutput,
  parseGitStatusPorcelain,
  parseStashList,
  parseUnifiedDiffLines,
  parseWorktreePorcelain,
  renderGraphRowSvg,
  resolveGraphRowGeometry,
  type GraphRowSegment,
  type GraphRowLayout,
} from "../shared/git-graph";

function findSegment(
  segments: readonly GraphRowSegment[],
  kind: GraphRowSegment["kind"],
  fromLane: number,
  toLane: number,
): GraphRowSegment | undefined {
  return segments.find(
    (segment) =>
      segment.kind === kind &&
      segment.fromLane === fromLane &&
      segment.toLane === toLane,
  );
}

describe("commit graph layout", () => {
  test("lays out a linear history on a single lane", () => {
    const layout = computeCommitGraphLayout(
      [
        { hash: "c3", parents: ["c2"] },
        { hash: "c2", parents: ["c1"] },
        { hash: "c1", parents: [] },
      ],
      "c3",
    );

    expect(layout.laneCount).toBe(1);
    expect(layout.rows.map((row) => row.lane)).toEqual([0, 0, 0]);
    expect(layout.rows.map((row) => row.colorIndex)).toEqual([0, 0, 0]);
    expect(layout.rows.map((row) => row.isHead)).toEqual([true, false, false]);
    expect(layout.rows.map((row) => row.isMerge)).toEqual([false, false, false]);
    expect(layout.rows[0]!.segments).toEqual([
      { kind: "outgoing", colorIndex: 0, fromLane: 0, toLane: 0 },
    ]);
    expect(layout.rows[0]!.parentLanes).toEqual([0]);
    expect(layout.rows[1]!.segments).toEqual([
      { kind: "incoming", colorIndex: 0, fromLane: 0, toLane: 0 },
      { kind: "outgoing", colorIndex: 0, fromLane: 0, toLane: 0 },
    ]);
    expect(layout.rows[2]!.segments).toEqual([
      { kind: "incoming", colorIndex: 0, fromLane: 0, toLane: 0 },
    ]);
    expect(layout.rows[2]!.parentLanes).toEqual([]);
    expect(layout.rows.every((row) => row.convergingLanes.length === 0)).toBe(
      true,
    );
  });

  test("draws branch-out, pass-through rails and duplicate-lane convergence", () => {
    // Newest first: merge M of A and B, both A and B share root R.
    const layout = computeCommitGraphLayout(
      [
        { hash: "M", parents: ["A", "B"] },
        { hash: "A", parents: ["R"] },
        { hash: "B", parents: ["R"] },
        { hash: "R", parents: [] },
      ],
      "M",
    );

    expect(layout.laneCount).toBe(2);

    const mergeRow = layout.rows[0]!;
    expect(mergeRow.lane).toBe(0);
    expect(mergeRow.colorIndex).toBe(0);
    expect(mergeRow.isMerge).toBe(true);
    expect(mergeRow.isHead).toBe(true);
    expect(mergeRow.parentLanes).toEqual([0, 1]);
    expect(mergeRow.segments).toEqual([
      { kind: "outgoing", colorIndex: 0, fromLane: 0, toLane: 0 },
      { kind: "outgoing", colorIndex: 1, fromLane: 0, toLane: 1 },
    ]);

    const rowA = layout.rows[1]!;
    expect(rowA.lane).toBe(0);
    expect(
      findSegment(rowA.segments, "rail", 1, 1),
    ).toEqual({ kind: "rail", colorIndex: 1, fromLane: 1, toLane: 1 });
    expect(findSegment(rowA.segments, "incoming", 0, 0)).toBeDefined();
    expect(findSegment(rowA.segments, "outgoing", 0, 0)).toBeDefined();

    const rowB = layout.rows[2]!;
    expect(rowB.lane).toBe(1);
    expect(rowB.colorIndex).toBe(1);
    expect(findSegment(rowB.segments, "rail", 0, 0)).toEqual({
      kind: "rail",
      colorIndex: 0,
      fromLane: 0,
      toLane: 0,
    });
    expect(findSegment(rowB.segments, "incoming", 1, 1)).toBeDefined();

    const rootRow = layout.rows[3]!;
    expect(rootRow.lane).toBe(0);
    expect(rootRow.colorIndex).toBe(0);
    expect(rootRow.convergingLanes).toEqual([1]);
    expect(rootRow.segments).toEqual([
      { kind: "incoming", colorIndex: 0, fromLane: 0, toLane: 0 },
      { kind: "incoming", colorIndex: 1, fromLane: 1, toLane: 0 },
    ]);
    expect(rootRow.parentLanes).toEqual([]);
  });

  test("handles octopus merges with one outgoing lane per parent", () => {
    const layout = computeCommitGraphLayout(
      [
        { hash: "M", parents: ["A", "B", "C"] },
        { hash: "A", parents: ["R"] },
        { hash: "B", parents: ["R"] },
        { hash: "C", parents: ["R"] },
        { hash: "R", parents: [] },
      ],
      null,
    );

    expect(layout.laneCount).toBe(3);
    const mergeRow = layout.rows[0]!;
    expect(mergeRow.isMerge).toBe(true);
    expect(mergeRow.parentLanes).toEqual([0, 1, 2]);
    expect(mergeRow.segments).toEqual([
      { kind: "outgoing", colorIndex: 0, fromLane: 0, toLane: 0 },
      { kind: "outgoing", colorIndex: 1, fromLane: 0, toLane: 1 },
      { kind: "outgoing", colorIndex: 2, fromLane: 0, toLane: 2 },
    ]);
    expect(layout.rows.map((row) => row.lane)).toEqual([0, 0, 1, 2, 0]);
    expect(layout.rows[4]!.convergingLanes).toEqual([1, 2]);
    expect(layout.rows[4]!.segments).toEqual([
      { kind: "incoming", colorIndex: 0, fromLane: 0, toLane: 0 },
      { kind: "incoming", colorIndex: 1, fromLane: 1, toLane: 0 },
      { kind: "incoming", colorIndex: 2, fromLane: 2, toLane: 0 },
    ]);
    expect(layout.rows.every((row) => row.isHead === false)).toBe(true);
  });

  test("frees lanes after root commits and advances colors deterministically", () => {
    const layout = computeCommitGraphLayout(
      [
        { hash: "a", parents: [] },
        { hash: "b", parents: [] },
      ],
      null,
    );

    expect(layout.laneCount).toBe(1);
    expect(layout.rows[0]!.lane).toBe(0);
    expect(layout.rows[0]!.colorIndex).toBe(0);
    expect(layout.rows[0]!.segments).toEqual([]);
    expect(layout.rows[1]!.lane).toBe(0);
    expect(layout.rows[1]!.colorIndex).toBe(1);
    expect(layout.rows[1]!.segments).toEqual([]);
  });

  test("handles unrelated tips with pass-through rails and later convergence", () => {
    const layout = computeCommitGraphLayout(
      [
        { hash: "t1", parents: ["p1"] },
        { hash: "t2", parents: ["p2"] },
        { hash: "p1", parents: ["r"] },
        { hash: "p2", parents: ["r"] },
        { hash: "r", parents: [] },
      ],
      "r",
    );

    expect(layout.laneCount).toBe(2);
    const t2 = layout.rows[1]!;
    expect(t2.lane).toBe(1);
    expect(t2.colorIndex).toBe(1);
    expect(t2.isHead).toBe(false);
    expect(t2.segments).toEqual([
      { kind: "rail", colorIndex: 0, fromLane: 0, toLane: 0 },
      { kind: "outgoing", colorIndex: 1, fromLane: 1, toLane: 1 },
    ]);
    expect(layout.rows[4]!.isHead).toBe(true);
    expect(layout.rows[4]!.convergingLanes).toEqual([1]);
  });

  test("compares HEAD hashes case-insensitively and tolerates null", () => {
    const layout = computeCommitGraphLayout(
      [
        { hash: "ABCD", parents: [] },
        { hash: "ef01", parents: [] },
      ],
      "abcd",
    );
    expect(layout.rows.map((row) => row.isHead)).toEqual([true, false]);
    expect(layout.headHash).toBe("abcd");

    const noHead = computeCommitGraphLayout(
      [{ hash: "abcd", parents: [] }],
      null,
    );
    expect(noHead.rows[0]!.isHead).toBe(false);
  });
});

describe("graph row SVG rendering", () => {
  function assertValidSvg(svg: string) {
    expect(findSvgIconProblem(svg)).toBeNull();
    expect(new TextEncoder().encode(svg).byteLength).toBeLessThan(16 * 1024);
    expect(svg).not.toContain("<style");
    expect(svg).not.toContain("<script");
    expect(svg).not.toContain("<foreignObject");
    expect(svg).not.toContain("href=");
    expect(svg).not.toContain("NaN");
    expect(svg).not.toContain("undefined");
  }

  test("uses a square viewBox sized to max(graphWidth, rowHeight)", () => {
    const layout = computeCommitGraphLayout(
      [{ hash: "c1", parents: [] }],
      "c1",
    );
    const row = layout.rows[0]!;
    const svg = renderGraphRowSvg(row, { rowHeight: 44 });
    expect(svg.startsWith(
      '<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44">',
    )).toBe(true);
    assertValidSvg(svg);

    const wide = renderGraphRowSvg(row, { rowHeight: 40, graphWidth: 100 });
    expect(wide.startsWith(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">',
    )).toBe(true);
    assertValidSvg(wide);

    const geometry = resolveGraphRowGeometry(row, {
      rowHeight: 40,
      graphWidth: 100,
    });
    expect(geometry.squareSize).toBe(100);
    expect(geometry.nodeX).toBe(9);
    expect(geometry.nodeY).toBe(20);
  });

  test("renders butt-capped rails and straight vertical segments seamlessly", () => {
    const layout = computeCommitGraphLayout(
      [
        { hash: "M", parents: ["A", "B"] },
        { hash: "A", parents: ["R"] },
        { hash: "B", parents: ["R"] },
        { hash: "R", parents: [] },
      ],
      "M",
    );
    const graphWidth = graphWidthForLaneCount(2);
    expect(graphWidth).toBe(36);

    const mergeSvg = renderGraphRowSvg(layout.rows[0]!, {
      rowHeight: 44,
      graphWidth,
    });
    expect(mergeSvg).toContain('stroke-linecap="butt"');
    // Graph is narrower than the row, so Paseo receives a 44px square.
    expect(mergeSvg).toContain(
      'width="44" height="44" viewBox="0 0 44 44"',
    );
    // Straight outgoing segment at lane 0 and curved branch-out to lane 1.
    expect(mergeSvg).toContain('d="M9 22V44" stroke="#38BDF8"');
    expect(mergeSvg).toContain('d="M9 22C9 33 27 33 27 44" stroke="#34D399"');
    // Merge double-node plus HEAD highlight ring.
    expect(mergeSvg).toContain(
      'r="7.6" fill="none" stroke="#38BDF8" stroke-width="1.4"',
    );
    expect(mergeSvg).toContain(
      'r="5.2" fill="none" stroke="#38BDF8" stroke-width="1.8"',
    );
    expect(mergeSvg).toContain('r="2.2" fill="#38BDF8"');
    assertValidSvg(mergeSvg);

    const rowA = renderGraphRowSvg(layout.rows[1]!, {
      rowHeight: 44,
      graphWidth,
    });
    expect(rowA).toContain('d="M27 0V44" stroke="#34D399"');
    expect(rowA).toContain('d="M9 0V22" stroke="#38BDF8"');
    assertValidSvg(rowA);

    const rootSvg = renderGraphRowSvg(layout.rows[3]!, {
      rowHeight: 44,
      graphWidth,
    });
    // Converging incoming curve from lane 1 into lane 0.
    expect(rootSvg).toContain('d="M27 0C27 11 9 11 9 22" stroke="#34D399"');
    expect(rootSvg).toContain('r="4.2" fill="#38BDF8"');
    expect(rootSvg).not.toContain('r="5.2"');
    assertValidSvg(rootSvg);
  });

  test("keeps wide octopus rows inside the 16 KB icon budget", () => {
    const parents = Array.from({ length: 8 }, (_, index) => `p${index}`);
    const layout = computeCommitGraphLayout(
      [
        { hash: "M", parents },
        ...parents.map((hash) => ({ hash, parents: [] })),
      ],
      "M",
    );
    const row = layout.rows[0]!;
    const graphWidth = graphWidthForLaneCount(layout.laneCount);
    expect(layout.laneCount).toBe(8);
    expect(graphWidth).toBe(144);
    const svg = renderGraphRowSvg(row, { rowHeight: 44, graphWidth });
    expect(svg.startsWith(
      '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">',
    )).toBe(true);
    assertValidSvg(svg);
    for (let lane = 0; lane < 8; lane += 1) {
      const expectedColor =
        GRAPH_LANE_COLORS[lane % GRAPH_LANE_COLORS.length]!;
      expect(svg).toContain(`stroke="${expectedColor}"`);
    }
    // The 8th parent lane connects the merge node to the last column.
    expect(svg).toContain("135 33 135 44");
  });

  test("renders every lane count without invalid coordinates", () => {
    for (let laneCount = 1; laneCount <= 8; laneCount += 1) {
      const row: GraphRowLayout = {
        hash: "h",
        lane: 0,
        colorIndex: laneCount - 1,
        laneCount,
        isMerge: false,
        isHead: false,
        parents: [],
        segments: [
          {
            kind: "rail",
            colorIndex: 0,
            fromLane: laneCount - 1,
            toLane: laneCount - 1,
          },
        ],
        convergingLanes: [],
        parentLanes: [],
      };
      const graphWidth = graphWidthForLaneCount(laneCount);
      const geometry = resolveGraphRowGeometry(row, { rowHeight: 44 });
      expect(geometry.graphWidth).toBe(graphWidth);
      expect(geometry.squareSize).toBe(Math.max(graphWidth, 44));
      const svg = renderGraphRowSvg(row, { rowHeight: 44 });
      assertValidSvg(svg);
      // Node center plus ring radius stays inside the graph column.
      const nodeX = geometry.nodeX;
      expect(nodeX - 8.3).toBeGreaterThanOrEqual(0);
      expect(nodeX + 8.3).toBeLessThanOrEqual(graphWidth);
    }
  });
});

describe("buildBranchHierarchyTree", () => {
  test("groups slash-delimited names into sorted folders and leaves", () => {
    const branches = [
      { name: "main", id: "main" },
      { name: "feat/login", id: "login" },
      { name: "feat/signup", id: "signup" },
      { name: "feat/ui/button", id: "button" },
      { name: "origin/main", id: "origin-main" },
    ];
    const tree = buildBranchHierarchyTree(branches);

    expect(tree.map((node) => node.name)).toEqual(["feat", "origin", "main"]);
    expect(tree.map((node) => node.kind)).toEqual(["folder", "folder", "leaf"]);

    const feat = tree[0]!;
    expect(feat.path).toBe("feat");
    expect(feat.branch).toBeNull();
    expect(feat.children.map((node) => node.name)).toEqual([
      "ui",
      "login",
      "signup",
    ]);
    const ui = feat.children[0]!;
    expect(ui.kind).toBe("folder");
    expect(ui.path).toBe("feat/ui");
    expect(ui.children).toHaveLength(1);
    expect(ui.children[0]!.kind).toBe("leaf");
    expect(ui.children[0]!.path).toBe("feat/ui/button");
    expect(ui.children[0]!.branch?.id).toBe("button");

    const login = feat.children[1]!;
    expect(login.kind).toBe("leaf");
    expect(login.name).toBe("login");
    expect(login.path).toBe("feat/login");
    expect(login.branch).toEqual({ name: "feat/login", id: "login" });
    expect(login.children).toEqual([]);

    const origin = tree[1]!;
    expect(origin.children[0]!.name).toBe("main");
    expect(origin.children[0]!.branch?.id).toBe("origin-main");
    expect(tree[2]!.branch?.id).toBe("main");
  });

  test("supports a branch that is also a folder prefix", () => {
    const tree = buildBranchHierarchyTree([{ name: "feat" }, { name: "feat/a" }]);
    expect(tree).toHaveLength(1);
    expect(tree[0]!.kind).toBe("leaf");
    expect(tree[0]!.branch).toEqual({ name: "feat" });
    expect(tree[0]!.children).toHaveLength(1);
    expect(tree[0]!.children[0]!.branch).toEqual({ name: "feat/a" });
    expect(tree[0]!.children[0]!.path).toBe("feat/a");
  });

  test("keeps duplicate names single and handles empty input", () => {
    expect(buildBranchHierarchyTree([])).toEqual([]);
    const tree = buildBranchHierarchyTree([
      { name: "main", id: "first" },
      { name: "main", id: "second" },
    ]);
    expect(tree).toHaveLength(1);
    expect(tree[0]!.branch?.id).toBe("first");
  });
});

describe("Git output parsers", () => {
  test("parseGitLogRecords keeps special characters and refs intact", () => {
    const first = [
      "a".repeat(40),
      "aaaaaaa",
      `${"b".repeat(40)} ${"c".repeat(40)}`,
      'Alicé "Q" | <dev>',
      "alice@example.com",
      "2026-01-01T10:00:00+09:00",
      "Alice",
      "2026-01-02T10:00:00+09:00",
      "HEAD -> main, tag: v1.0, origin/main",
      'subject | with `tick` & "quotes"',
    ];
    const second = [
      "d".repeat(40),
      "ddddddd",
      "",
      "Alice",
      "alice@example.com",
      "2026-01-03T10:00:00+09:00",
      "Alice",
      "2026-01-03T10:00:00+09:00",
      "",
      "root commit",
    ];
    const output = `${first.join("\0")}\0${second.join("\0")}\0`;
    const records = parseGitLogRecords(output);

    expect(records).toHaveLength(2);
    expect(records[0]).toEqual({
      hash: "a".repeat(40),
      shortHash: "aaaaaaa",
      parents: ["b".repeat(40), "c".repeat(40)],
      authorName: 'Alicé "Q" | <dev>',
      authorEmail: "alice@example.com",
      authorDate: "2026-01-01T10:00:00+09:00",
      committerName: "Alice",
      committerDate: "2026-01-02T10:00:00+09:00",
      subject: 'subject | with `tick` & "quotes"',
      refs: ["HEAD -> main", "tag: v1.0", "origin/main"],
    });
    expect(records[1]!.parents).toEqual([]);
    expect(records[1]!.refs).toEqual([]);
    expect(records[1]!.subject).toBe("root commit");
    expect(parseGitLogRecords("")).toEqual([]);
    expect(parseGitLogRecords(`${first.slice(0, 5).join("\0")}\0`)).toEqual([]);
  });

  test("parseGitRefsOutput categorizes local, remote, and tag refs", () => {
    const line = (fields: string[]) => fields.join("\0");
    const lines = [
      line([
        "refs/heads/main",
        "main",
        "a".repeat(40),
        "aaaaaaa",
        "origin/main",
        "ahead 2, behind 1",
        "*",
        "commit",
        "merge subject",
        "",
      ]),
      line([
        "refs/heads/behind-only",
        "behind-only",
        "b".repeat(40),
        "bbbbbbb",
        "origin/behind-only",
        "behind 4",
        " ",
        "commit",
        "behind subject",
        "",
      ]),
      line([
        "refs/heads/feat/x",
        "feat/x",
        "c".repeat(40),
        "ccccccc",
        "",
        "",
        " ",
        "commit",
        "feat subject",
        "",
      ]),
      line([
        "refs/remotes/origin/main",
        "origin/main",
        "a".repeat(40),
        "aaaaaaa",
        "",
        "",
        "",
        "commit",
        "remote subject",
        "",
      ]),
      line([
        "refs/remotes/origin/HEAD",
        "origin/HEAD",
        "a".repeat(40),
        "aaaaaaa",
        "",
        "",
        "",
        "commit",
        "",
        "refs/remotes/origin/main",
      ]),
      line([
        "refs/remotes/origin/feat/x",
        "origin/feat/x",
        "c".repeat(40),
        "ccccccc",
        "",
        "",
        "",
        "commit",
        "remote feat",
        "",
      ]),
      line([
        "refs/tags/v1.0",
        "v1.0",
        "e".repeat(40),
        "eeeeeee",
        "",
        "",
        "",
        "tag",
        "release v1.0",
        "",
      ]),
      line([
        "refs/tags/light",
        "light",
        "f".repeat(40),
        "fffffff",
        "",
        "",
        "",
        "commit",
        "lightweight tag",
        "",
      ]),
    ];
    const parsed = parseGitRefsOutput(`${lines.join("\n")}\n`);

    expect(parsed.local).toHaveLength(3);
    expect(parsed.local[0]).toEqual({
      name: "main",
      fullName: "refs/heads/main",
      hash: "a".repeat(40),
      shortHash: "aaaaaaa",
      isCurrent: true,
      isRemote: false,
      remoteName: null,
      upstream: "origin/main",
      ahead: 2,
      behind: 1,
      subject: "merge subject",
    });
    expect(parsed.local[1]!.ahead).toBe(0);
    expect(parsed.local[1]!.behind).toBe(4);
    expect(parsed.local[1]!.isCurrent).toBe(false);
    expect(parsed.local[2]!.upstream).toBeNull();
    expect(parsed.local[2]!.name).toBe("feat/x");

    expect(parsed.remote.map((branch) => branch.name)).toEqual([
      "origin/main",
      "origin/feat/x",
    ]);
    expect(parsed.remote[0]!.isRemote).toBe(true);
    expect(parsed.remote[0]!.remoteName).toBe("origin");
    expect(parsed.remote[0]!.isCurrent).toBe(false);

    expect(parsed.tags).toEqual([
      {
        name: "v1.0",
        hash: "e".repeat(40),
        shortHash: "eeeeeee",
        subject: "release v1.0",
      },
      {
        name: "light",
        hash: "f".repeat(40),
        shortHash: "fffffff",
        subject: "lightweight tag",
      },
    ]);
    expect(parseGitRefsOutput("")).toEqual({
      local: [],
      remote: [],
      tags: [],
    });
  });

  test("parseWorktreePorcelain handles main, linked, detached, bare and unborn worktrees", () => {
    const output = [
      "worktree /repo",
      `HEAD ${"a".repeat(40)}`,
      "branch refs/heads/main",
      "",
      "worktree /repo with space",
      `HEAD ${"b".repeat(40)}`,
      "branch refs/heads/feat/x",
      "locked in use",
      "",
      "worktree /repo-detached",
      `HEAD ${"c".repeat(40)}`,
      "detached",
      "",
      "worktree /repo-bare",
      "bare",
      "",
      "worktree /repo-unborn",
      "HEAD 0000000000000000000000000000000000000000",
      "branch refs/heads/unborn",
      "prunable gitdir file points to non-existent location",
      "",
    ].join("\n");

    const worktrees = parseWorktreePorcelain(output, "/repo/");
    expect(worktrees).toHaveLength(5);
    expect(worktrees[0]).toEqual({
      path: "/repo",
      head: "a".repeat(40),
      branch: "main",
      isBare: false,
      isDetached: false,
      isCurrent: true,
      isLocked: false,
      isPrunable: false,
    });
    expect(worktrees[1]!.path).toBe("/repo with space");
    expect(worktrees[1]!.branch).toBe("feat/x");
    expect(worktrees[1]!.isLocked).toBe(true);
    expect(worktrees[1]!.isCurrent).toBe(false);
    expect(worktrees[2]!.isDetached).toBe(true);
    expect(worktrees[2]!.branch).toBeNull();
    expect(worktrees[3]!.isBare).toBe(true);
    expect(worktrees[3]!.isDetached).toBe(false);
    expect(worktrees[3]!.head).toBeNull();
    expect(worktrees[4]!.head).toBeNull();
    expect(worktrees[4]!.branch).toBe("unborn");
    expect(worktrees[4]!.isDetached).toBe(false);
    expect(worktrees[4]!.isPrunable).toBe(true);
    expect(parseWorktreePorcelain("", "/repo")).toEqual([]);
  });

  test("parseGitStatusPorcelain summarizes staged, unstaged, untracked and conflicted files", () => {
    const output = [
      " M src/a.ts",
      "M  src/b.ts",
      "MM src/c.ts",
      "A  src/d.ts",
      "?? notes.txt",
      "?? dir/file.txt",
      "D  src/e.ts",
      "UU conflict.txt",
      "AA both.txt",
      "R  old.ts -> new.ts",
      "!! ignored.log",
    ].join("\r\n");

    expect(parseGitStatusPorcelain(output)).toEqual({
      staged: 5,
      unstaged: 2,
      untracked: 2,
      conflicted: 2,
      clean: false,
    });
    expect(parseGitStatusPorcelain("")).toEqual({
      staged: 0,
      unstaged: 0,
      untracked: 0,
      conflicted: 0,
      clean: true,
    });
    expect(parseGitStatusPorcelain("!! ignored.log\n")).toEqual({
      staged: 0,
      unstaged: 0,
      untracked: 0,
      conflicted: 0,
      clean: true,
    });
  });

  test("parseCommitFilesOutput merges NUL-delimited numstat and name-status output", () => {
    const numstat = [
      "3\t1\tsrc/app.ts\0",
      "-\t-\tassets/logo.png\0",
      "0\t0\t\0src/old.ts\0src/new.ts\0",
      "5\t0\tsrc/added.ts\0",
    ].join("");
    const nameStatus = [
      "M\0src/app.ts\0",
      "A\0assets/logo.png\0",
      "R100\0src/old.ts\0src/new.ts\0",
      "A\0src/added.ts\0",
    ].join("");

    const files = parseCommitFilesOutput(numstat, nameStatus);
    expect(files).toEqual([
      {
        path: "src/app.ts",
        status: "M",
        additions: 3,
        deletions: 1,
        binary: false,
      },
      {
        path: "assets/logo.png",
        status: "A",
        additions: null,
        deletions: null,
        binary: true,
      },
      {
        path: "src/new.ts",
        oldPath: "src/old.ts",
        status: "R",
        additions: 0,
        deletions: 0,
        binary: false,
      },
      {
        path: "src/added.ts",
        status: "A",
        additions: 5,
        deletions: 0,
        binary: false,
      },
    ]);
  });

  test("parseCommitFilesOutput supports line-based output with rename notations", () => {
    const numstat = [
      "2\t1\tsrc/app.ts",
      "0\t0\tdocs/{old => new}/guide.md",
      "4\t2\told/name.ts => new/name.ts",
      "-\t-\timage.bin",
    ].join("\n");
    const nameStatus = [
      "M\tsrc/app.ts",
      "R096\tdocs/old/guide.md\tdocs/new/guide.md",
      "R100\told/name.ts\tnew/name.ts",
      "A\timage.bin",
    ].join("\n");

    const files = parseCommitFilesOutput(numstat, nameStatus);
    expect(files).toEqual([
      {
        path: "src/app.ts",
        status: "M",
        additions: 2,
        deletions: 1,
        binary: false,
      },
      {
        path: "docs/new/guide.md",
        oldPath: "docs/old/guide.md",
        status: "R",
        additions: 0,
        deletions: 0,
        binary: false,
      },
      {
        path: "new/name.ts",
        oldPath: "old/name.ts",
        status: "R",
        additions: 4,
        deletions: 2,
        binary: false,
      },
      {
        path: "image.bin",
        status: "A",
        additions: null,
        deletions: null,
        binary: true,
      },
    ]);
    expect(parseCommitFilesOutput("", "")).toEqual([]);

    const fallback = parseCommitFilesOutput("1\t0\tfile.txt\n", "");
    expect(fallback).toEqual([
      {
        path: "file.txt",
        status: "M",
        additions: 1,
        deletions: 0,
        binary: false,
      },
    ]);
  });

  test("parseUnifiedDiffLines classifies headers, hunks and changes with line numbers", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "index 1111111..2222222 100644",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,4 +1,4 @@",
      " line1",
      "-old line",
      "+new line",
      "+extra",
      "--- removed line starting with dashes",
      " line3",
      "\\ No newline at end of file",
      "diff --git a/img.png b/img.png",
      "new file mode 100644",
      "Binary files /dev/null and b/img.png differ",
      "",
    ].join("\n");

    const lines = parseUnifiedDiffLines(diff);
    expect(lines.map((line) => line.kind)).toEqual([
      "file",
      "meta",
      "file",
      "file",
      "hunk",
      "context",
      "removed",
      "added",
      "added",
      "removed",
      "context",
      "meta",
      "file",
      "meta",
      "meta",
    ]);
    expect(lines[4]).toEqual({
      kind: "hunk",
      text: "@@ -1,4 +1,4 @@",
      oldLine: 1,
      newLine: 1,
    });
    expect(lines[5]).toEqual({
      kind: "context",
      text: " line1",
      oldLine: 1,
      newLine: 1,
    });
    expect(lines[6]).toEqual({
      kind: "removed",
      text: "-old line",
      oldLine: 2,
      newLine: null,
    });
    expect(lines[7]).toEqual({
      kind: "added",
      text: "+new line",
      oldLine: null,
      newLine: 2,
    });
    expect(lines[8]).toEqual({
      kind: "added",
      text: "+extra",
      oldLine: null,
      newLine: 3,
    });
    expect(lines[9]).toEqual({
      kind: "removed",
      text: "--- removed line starting with dashes",
      oldLine: 3,
      newLine: null,
    });
    expect(lines[10]).toEqual({
      kind: "context",
      text: " line3",
      oldLine: 4,
      newLine: 4,
    });
    expect(lines[11]!.kind).toBe("meta");
    expect(lines[14]!.text).toBe(
      "Binary files /dev/null and b/img.png differ",
    );

    expect(parseUnifiedDiffLines("")).toEqual([]);
    const simple = parseUnifiedDiffLines("@@ -1 +1 @@\r\n-a\r\n+b\r\n");
    expect(simple).toEqual([
      { kind: "hunk", text: "@@ -1 +1 @@", oldLine: 1, newLine: 1 },
      { kind: "removed", text: "-a", oldLine: 1, newLine: null },
      { kind: "added", text: "+b", oldLine: null, newLine: 1 },
    ]);
    const emptyContext = parseUnifiedDiffLines("@@ -1,2 +1,2 @@\n\n+a\n");
    expect(emptyContext[1]).toEqual({
      kind: "context",
      text: " ",
      oldLine: 1,
      newLine: 1,
    });
  });

  test("parseStashList reads selector, hashes, message and date", () => {
    const output = [
      `stash@{0}\u0000${"a".repeat(40)}\u0000aaaaaaa\u0000On main: wip stash\u00002026-01-01T00:00:00+09:00`,
      `stash@{1}\u0000${"b".repeat(40)}\u0000bbbbbbb\u0000WIP on feat: temp\u00002025-12-31T00:00:00+09:00`,
      "",
    ].join("\n");
    const stashes = parseStashList(output);
    expect(stashes).toEqual([
      {
        index: 0,
        selector: "stash@{0}",
        hash: "a".repeat(40),
        shortHash: "aaaaaaa",
        message: "On main: wip stash",
        date: "2026-01-01T00:00:00+09:00",
      },
      {
        index: 1,
        selector: "stash@{1}",
        hash: "b".repeat(40),
        shortHash: "bbbbbbb",
        message: "WIP on feat: temp",
        date: "2025-12-31T00:00:00+09:00",
      },
    ]);
    expect(parseStashList("")).toEqual([]);
  });
});

describe("input validation helpers", () => {
  test("isValidCommitHash accepts hex hashes and stash selectors only", () => {
    expect(isValidCommitHash("abcd")).toBe(true);
    expect(isValidCommitHash("ABCDEF1234")).toBe(true);
    expect(isValidCommitHash("a".repeat(40))).toBe(true);
    expect(isValidCommitHash("stash@{0}")).toBe(true);
    expect(isValidCommitHash("stash@{12}")).toBe(true);

    expect(isValidCommitHash("abc")).toBe(false);
    expect(isValidCommitHash("a".repeat(41))).toBe(false);
    expect(isValidCommitHash("HEAD")).toBe(false);
    expect(isValidCommitHash("stash@{-1}")).toBe(false);
    expect(isValidCommitHash("stash@{x}")).toBe(false);
    expect(isValidCommitHash("deadbeef; rm -rf /")).toBe(false);
    expect(isValidCommitHash("--exec=echo hi")).toBe(false);
    expect(isValidCommitHash("deadbeef^{commit}")).toBe(false);
  });

  test("isValidRefFilter rejects option-like values but allows refs", () => {
    expect(isValidRefFilter("main")).toBe(true);
    expect(isValidRefFilter("refs/heads/feat/x")).toBe(true);
    expect(isValidRefFilter("refs/tags/v1.0")).toBe(true);
    expect(isValidRefFilter(" origin/main ")).toBe(true);

    expect(isValidRefFilter("")).toBe(false);
    expect(isValidRefFilter("   ")).toBe(false);
    expect(isValidRefFilter("-x")).toBe(false);
    expect(isValidRefFilter("--exec=echo hi")).toBe(false);
    expect(isValidRefFilter("  --exec=echo hi")).toBe(false);
  });
});
