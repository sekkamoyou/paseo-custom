/**
 * Pure Git graph layout, SVG row rendering, branch hierarchy grouping and Git output parsers.
 * No Node or React Native APIs are used here so the module runs on both the host and clients.
 */

export const GRAPH_LANE_COLORS = [
  "#38BDF8",
  "#34D399",
  "#FB923C",
  "#A78BFA",
  "#F472B6",
  "#FBBF24",
  "#2DD4BF",
  "#818CF8",
] as const;

export const GIT_GRAPH_ROW_HEIGHT = 44;
export const GIT_GRAPH_LANE_WIDTH = 18;
export const GIT_GRAPH_STROKE_WIDTH = 2;
export const GIT_GRAPH_NODE_RADIUS = 4.2;
export const GIT_GRAPH_MERGE_RADIUS = 5.2;
export const GIT_GRAPH_MERGE_INNER_RADIUS = 2.2;
export const GIT_GRAPH_HEAD_RING_RADIUS = 7.6;

export const MIN_COMMIT_HASH_LENGTH = 4;
export const MAX_COMMIT_HASH_LENGTH = 40;

const COMMIT_HASH_PATTERN = /^[0-9a-f]{4,40}$/i;
const STASH_SELECTOR_PATTERN = /^stash@\{\d+\}$/;

/** Commit hash or stash selector accepted by commit-scoped RPCs. */
export function isValidCommitHash(value: string): boolean {
  return (
    COMMIT_HASH_PATTERN.test(value) || STASH_SELECTOR_PATTERN.test(value)
  );
}

/**
 * Ref filters are passed to `git log` as revision arguments. Reject leading dashes so a filter
 * can never be interpreted as a Git option, and trim surrounding whitespace.
 */
export function isValidRefFilter(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && !trimmed.startsWith("-");
}

// ---------------------------------------------------------------------------
// Commit graph layout
// ---------------------------------------------------------------------------

export interface GraphCommitInput {
  hash: string;
  parents: readonly string[];
}

export type GraphSegmentKind = "rail" | "incoming" | "outgoing";

export interface GraphRowSegment {
  kind: GraphSegmentKind;
  colorIndex: number;
  /** Lane index at the top edge for rails/incoming lines, or the commit lane for outgoing lines. */
  fromLane: number;
  /** Lane index at the bottom edge for rails/outgoing lines, or the commit lane for incoming lines. */
  toLane: number;
}

export interface GraphRowLayout {
  hash: string;
  lane: number;
  colorIndex: number;
  laneCount: number;
  isMerge: boolean;
  isHead: boolean;
  parents: string[];
  segments: GraphRowSegment[];
  /** Extra active lanes that expected this commit and converge into its node. */
  convergingLanes: number[];
  /** Lane index assigned to each parent, in parent order. */
  parentLanes: number[];
}

export interface CommitGraphLayout {
  rows: GraphRowLayout[];
  laneCount: number;
  headHash: string | null;
}

interface ActiveLane {
  hash: string;
  colorIndex: number;
}

function allocateLane(target: Array<ActiveLane | null>): number {
  for (let index = 0; index < target.length; index += 1) {
    if (target[index] == null) return index;
  }
  target.push(null);
  return target.length - 1;
}

/**
 * Deterministic topological lane layout. Commits are expected newest-first (for example the
 * output of `git log --topo-order`). Lanes track the parent hash they are waiting for and keep a
 * stable palette color index while they stay active.
 */
export function computeCommitGraphLayout(
  commits: readonly GraphCommitInput[],
  headHash?: string | null,
): CommitGraphLayout {
  const lanes: Array<ActiveLane | null> = [];
  const rows: GraphRowLayout[] = [];
  const normalizedHead = headHash ? headHash.toLowerCase() : null;
  let nextColorIndex = 0;
  let maxLaneCount = 0;

  for (const commit of commits) {
    const hash = commit.hash;
    const parents = [...commit.parents];
    const topLanes = lanes.map((lane) => (lane ? { ...lane } : null));

    const matching: number[] = [];
    for (let index = 0; index < topLanes.length; index += 1) {
      const lane = topLanes[index];
      if (lane && lane.hash === hash) matching.push(index);
    }

    let commitLane: number;
    let commitColor: number;
    if (matching.length > 0) {
      commitLane = matching[0]!;
      commitColor = topLanes[commitLane]!.colorIndex;
    } else {
      commitLane = allocateLane(lanes);
      commitColor = nextColorIndex % GRAPH_LANE_COLORS.length;
      nextColorIndex += 1;
    }

    const matchingSet = new Set(matching);
    const convergingLanes = matching.slice(1);
    const segments: GraphRowSegment[] = [];

    // Keep pass-through lanes, drop lanes consumed by this commit.
    const nextLanes: Array<ActiveLane | null> = topLanes.map((lane, index) => {
      if (!lane) return null;
      if (matchingSet.has(index)) return null;
      return lane;
    });
    while (nextLanes.length <= commitLane) nextLanes.push(null);

    // Lines arriving at this row from the top edge.
    for (let index = 0; index < topLanes.length; index += 1) {
      const lane = topLanes[index];
      if (!lane) continue;
      if (lane.hash === hash) {
        segments.push({
          kind: "incoming",
          colorIndex: lane.colorIndex,
          fromLane: index,
          toLane: commitLane,
        });
      } else {
        segments.push({
          kind: "rail",
          colorIndex: lane.colorIndex,
          fromLane: index,
          toLane: index,
        });
      }
    }

    // Lines leaving the commit node toward its parents.
    const parentLanes: number[] = [];
    if (parents.length > 0) {
      const firstParent = parents[0]!;
      nextLanes[commitLane] = {
        hash: firstParent,
        colorIndex: commitColor,
      };
      parentLanes.push(commitLane);
      segments.push({
        kind: "outgoing",
        colorIndex: commitColor,
        fromLane: commitLane,
        toLane: commitLane,
      });

      for (let parentIndex = 1; parentIndex < parents.length; parentIndex += 1) {
        const parentHash = parents[parentIndex]!;
        const laneIndex = allocateLane(nextLanes);
        const color = nextColorIndex % GRAPH_LANE_COLORS.length;
        nextColorIndex += 1;
        nextLanes[laneIndex] = { hash: parentHash, colorIndex: color };
        parentLanes.push(laneIndex);
        segments.push({
          kind: "outgoing",
          colorIndex: color,
          fromLane: commitLane,
          toLane: laneIndex,
        });
      }
    } else {
      nextLanes[commitLane] = null;
    }

    while (
      nextLanes.length > 0 &&
      nextLanes[nextLanes.length - 1] == null
    ) {
      nextLanes.pop();
    }
    lanes.length = 0;
    for (const lane of nextLanes) lanes.push(lane);

    let rowLaneCount = commitLane + 1;
    for (let index = 0; index < topLanes.length; index += 1) {
      if (topLanes[index]) rowLaneCount = Math.max(rowLaneCount, index + 1);
    }
    for (let index = 0; index < nextLanes.length; index += 1) {
      if (nextLanes[index]) rowLaneCount = Math.max(rowLaneCount, index + 1);
    }
    maxLaneCount = Math.max(maxLaneCount, rowLaneCount);

    rows.push({
      hash,
      lane: commitLane,
      colorIndex: commitColor,
      laneCount: rowLaneCount,
      isMerge: parents.length > 1,
      isHead:
        normalizedHead !== null && hash.toLowerCase() === normalizedHead,
      parents,
      segments,
      convergingLanes,
      parentLanes,
    });
  }

  return {
    rows,
    laneCount: Math.max(1, maxLaneCount),
    headHash: headHash ?? null,
  };
}

// ---------------------------------------------------------------------------
// SVG row rendering
// ---------------------------------------------------------------------------

export interface GraphRowRenderOptions {
  rowHeight?: number;
  /** Fixed graph column width; defaults to the row's lane count times lane width. */
  graphWidth?: number;
  laneWidth?: number;
}

export interface GraphRowGeometry {
  rowHeight: number;
  laneWidth: number;
  graphWidth: number;
  /**
   * Paseo's `<Icon icon={{ svg }} size={S} />` always renders a square. The SVG viewBox is sized
   * to this value and the client clips it down to `graphWidth` x `rowHeight`.
   */
  squareSize: number;
  nodeX: number;
  nodeY: number;
}

export function graphWidthForLaneCount(
  laneCount: number,
  laneWidth: number = GIT_GRAPH_LANE_WIDTH,
): number {
  return Math.max(1, laneCount) * laneWidth;
}

export function graphLaneX(
  lane: number,
  laneWidth: number = GIT_GRAPH_LANE_WIDTH,
): number {
  return laneWidth / 2 + lane * laneWidth;
}

export function resolveGraphRowGeometry(
  row: GraphRowLayout,
  options: GraphRowRenderOptions = {},
): GraphRowGeometry {
  const rowHeight = options.rowHeight ?? GIT_GRAPH_ROW_HEIGHT;
  const laneWidth = options.laneWidth ?? GIT_GRAPH_LANE_WIDTH;
  const graphWidth =
    options.graphWidth ?? graphWidthForLaneCount(row.laneCount, laneWidth);
  const squareSize = Math.max(graphWidth, rowHeight);
  return {
    rowHeight,
    laneWidth,
    graphWidth,
    squareSize,
    nodeX: graphLaneX(row.lane, laneWidth),
    nodeY: rowHeight / 2,
  };
}

function formatNumber(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function graphColor(colorIndex: number): string {
  return GRAPH_LANE_COLORS[
    ((colorIndex % GRAPH_LANE_COLORS.length) + GRAPH_LANE_COLORS.length) %
      GRAPH_LANE_COLORS.length
  ]!;
}

/**
 * Render one commit row as a square SVG document. Everything is drawn inside
 * `[0..graphWidth, 0..rowHeight]`; the remainder of the square stays empty and is clipped by the
 * client's wrapper View.
 */
export function renderGraphRowSvg(
  row: GraphRowLayout,
  options: GraphRowRenderOptions = {},
): string {
  const geometry = resolveGraphRowGeometry(row, options);
  const { rowHeight, laneWidth, squareSize, nodeX, nodeY } = geometry;
  const parts: string[] = [];

  for (const segment of row.segments) {
    const stroke = graphColor(segment.colorIndex);
    const fromX = graphLaneX(segment.fromLane, laneWidth);
    const toX = graphLaneX(segment.toLane, laneWidth);
    if (segment.kind === "rail") {
      parts.push(
        `<path d="M${formatNumber(fromX)} 0V${formatNumber(rowHeight)}" stroke="${stroke}"/>`,
      );
      continue;
    }
    if (segment.kind === "incoming") {
      if (segment.fromLane === segment.toLane) {
        parts.push(
          `<path d="M${formatNumber(fromX)} 0V${formatNumber(nodeY)}" stroke="${stroke}"/>`,
        );
      } else {
        const midY = formatNumber(nodeY / 2);
        parts.push(
          `<path d="M${formatNumber(fromX)} 0C${formatNumber(fromX)} ${midY} ${formatNumber(toX)} ${midY} ${formatNumber(toX)} ${formatNumber(nodeY)}" stroke="${stroke}"/>`,
        );
      }
      continue;
    }
    // outgoing
    if (segment.fromLane === segment.toLane) {
      parts.push(
        `<path d="M${formatNumber(fromX)} ${formatNumber(nodeY)}V${formatNumber(rowHeight)}" stroke="${stroke}"/>`,
      );
    } else {
      const midY = formatNumber((nodeY + rowHeight) / 2);
      parts.push(
        `<path d="M${formatNumber(fromX)} ${formatNumber(nodeY)}C${formatNumber(fromX)} ${midY} ${formatNumber(toX)} ${midY} ${formatNumber(toX)} ${formatNumber(rowHeight)}" stroke="${stroke}"/>`,
      );
    }
  }

  const nodeColor = graphColor(row.colorIndex);
  const x = formatNumber(nodeX);
  const y = formatNumber(nodeY);
  if (row.isHead) {
    parts.push(
      `<circle cx="${x}" cy="${y}" r="${GIT_GRAPH_HEAD_RING_RADIUS}" fill="none" stroke="${nodeColor}" stroke-width="1.4"/>`,
    );
  }
  if (row.isMerge) {
    parts.push(
      `<circle cx="${x}" cy="${y}" r="${GIT_GRAPH_MERGE_RADIUS}" fill="none" stroke="${nodeColor}" stroke-width="1.8"/>`,
    );
    parts.push(
      `<circle cx="${x}" cy="${y}" r="${GIT_GRAPH_MERGE_INNER_RADIUS}" fill="${nodeColor}"/>`,
    );
  } else {
    parts.push(
      `<circle cx="${x}" cy="${y}" r="${GIT_GRAPH_NODE_RADIUS}" fill="${nodeColor}"/>`,
    );
  }

  const size = formatNumber(squareSize);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<g fill="none" stroke-width="${GIT_GRAPH_STROKE_WIDTH}" stroke-linecap="butt" stroke-linejoin="round">` +
    parts.join("") +
    `</g></svg>`
  );
}

// ---------------------------------------------------------------------------
// Branch hierarchy tree
// ---------------------------------------------------------------------------

export interface BranchHierarchyInput {
  name: string;
}

export interface BranchHierarchyNode<
  T extends BranchHierarchyInput = BranchHierarchyInput,
> {
  kind: "folder" | "leaf";
  /** Display segment name. */
  name: string;
  /** Full slash-delimited path, for example `feat/login`. */
  path: string;
  /** Branch ending at this node. A leaf can still have children when names overlap. */
  branch: T | null;
  children: BranchHierarchyNode<T>[];
}

interface MutableHierarchyNode<T extends BranchHierarchyInput> {
  name: string;
  path: string;
  branch: T | null;
  children: Map<string, MutableHierarchyNode<T>>;
}

/** Group slash-delimited branch names into sorted collapsible folder and leaf nodes. */
export function buildBranchHierarchyTree<T extends BranchHierarchyInput>(
  branches: readonly T[],
): BranchHierarchyNode<T>[] {
  const roots = new Map<string, MutableHierarchyNode<T>>();

  for (const branch of branches) {
    const segments = branch.name
      .split("/")
      .filter((segment) => segment.length > 0);
    if (segments.length === 0) segments.push(branch.name);

    let level = roots;
    let path = "";
    let node: MutableHierarchyNode<T> | null = null;
    for (const segment of segments) {
      path = path ? `${path}/${segment}` : segment;
      let next = level.get(segment);
      if (!next) {
        next = { name: segment, path, branch: null, children: new Map() };
        level.set(segment, next);
      }
      node = next;
      level = next.children;
    }
    if (node && node.branch === null) node.branch = branch;
  }

  const finalize = (
    nodes: Map<string, MutableHierarchyNode<T>>,
  ): BranchHierarchyNode<T>[] =>
    [...nodes.values()]
      .sort((left, right) => {
        const leftFolder = left.branch === null ? 0 : 1;
        const rightFolder = right.branch === null ? 0 : 1;
        if (leftFolder !== rightFolder) return leftFolder - rightFolder;
        return left.name < right.name
          ? -1
          : left.name > right.name
            ? 1
            : 0;
      })
      .map((node) => ({
        kind: node.branch !== null ? "leaf" : "folder",
        name: node.name,
        path: node.path,
        branch: node.branch,
        children: finalize(node.children),
      }));

  return finalize(roots);
}

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

export interface GitLogRecord {
  hash: string;
  shortHash: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authorDate: string;
  committerName: string;
  committerDate: string;
  subject: string;
  refs: string[];
}

export const GIT_LOG_FIELD_COUNT = 10;

export function parseDecorationRefs(raw: string): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/**
 * Parse `git log -z --format=%H%x00%h%x00%P%x00%an%x00%ae%x00%aI%x00%cn%x00%cI%x00%D%x00%s`.
 * NUL delimiters keep subjects and author names with newlines, pipes, quotes, or backticks intact.
 */
export function parseGitLogRecords(output: string): GitLogRecord[] {
  if (!output) return [];
  const tokens = output.split("\0");
  while (tokens.length > 0 && tokens[tokens.length - 1] === "") tokens.pop();

  const records: GitLogRecord[] = [];
  for (
    let index = 0;
    index + GIT_LOG_FIELD_COUNT <= tokens.length;
    index += GIT_LOG_FIELD_COUNT
  ) {
    const hash = tokens[index] ?? "";
    if (!hash) continue;
    const shortHash = tokens[index + 1] ?? "";
    const parentsRaw = tokens[index + 2] ?? "";
    const authorName = tokens[index + 3] ?? "";
    const authorEmail = tokens[index + 4] ?? "";
    const authorDate = tokens[index + 5] ?? "";
    const committerName = tokens[index + 6] ?? "";
    const committerDate = tokens[index + 7] ?? "";
    const refsRaw = tokens[index + 8] ?? "";
    const subject = tokens[index + 9] ?? "";
    records.push({
      hash,
      shortHash,
      parents: parentsRaw.split(/\s+/).filter((part) => part.length > 0),
      authorName,
      authorEmail,
      authorDate,
      committerName,
      committerDate,
      subject,
      refs: parseDecorationRefs(refsRaw),
    });
  }
  return records;
}

export interface GitBranchRecord {
  name: string;
  fullName: string;
  hash: string;
  shortHash: string;
  isCurrent: boolean;
  isRemote: boolean;
  remoteName: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  subject: string;
}

export interface GitTagRecord {
  name: string;
  hash: string;
  shortHash: string;
  subject: string;
}

export interface ParsedGitRefs {
  local: GitBranchRecord[];
  remote: GitBranchRecord[];
  tags: GitTagRecord[];
}

function parseAheadBehind(track: string): { ahead: number; behind: number } {
  const aheadMatch = /ahead (\d+)/.exec(track);
  const behindMatch = /behind (\d+)/.exec(track);
  return {
    ahead: aheadMatch ? Number(aheadMatch[1]) : 0,
    behind: behindMatch ? Number(behindMatch[1]) : 0,
  };
}

/**
 * Parse `git for-each-ref` output with NUL-separated fields:
 * refname, short name, object hash, short hash, upstream, upstream track, HEAD marker, object
 * type, subject, symref.
 */
export function parseGitRefsOutput(output: string): ParsedGitRefs {
  const result: ParsedGitRefs = { local: [], remote: [], tags: [] };
  if (!output) return result;

  for (const rawLine of output.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (!line) continue;
    const fields = line.split("\0");
    const refname = fields[0] ?? "";
    const shortName = fields[1] ?? "";
    const objectName = fields[2] ?? "";
    const shortObject = fields[3] ?? "";
    const upstreamRaw = fields[4] ?? "";
    const trackRaw = fields[5] ?? "";
    const headMarker = fields[6] ?? "";
    const subject = fields[8] ?? "";
    const symref = fields[9] ?? "";
    if (!refname) continue;

    if (refname.startsWith("refs/heads/")) {
      const { ahead, behind } = parseAheadBehind(trackRaw);
      result.local.push({
        name: shortName || refname.slice("refs/heads/".length),
        fullName: refname,
        hash: objectName,
        shortHash: shortObject,
        isCurrent: headMarker.trim() === "*",
        isRemote: false,
        remoteName: null,
        upstream: upstreamRaw || null,
        ahead,
        behind,
        subject,
      });
    } else if (refname.startsWith("refs/remotes/")) {
      if (symref || shortName.endsWith("/HEAD")) continue;
      const name = shortName || refname.slice("refs/remotes/".length);
      const slash = name.indexOf("/");
      const { ahead, behind } = parseAheadBehind(trackRaw);
      result.remote.push({
        name,
        fullName: refname,
        hash: objectName,
        shortHash: shortObject,
        isCurrent: false,
        isRemote: true,
        remoteName: slash > 0 ? name.slice(0, slash) : null,
        upstream: upstreamRaw || null,
        ahead,
        behind,
        subject,
      });
    } else if (refname.startsWith("refs/tags/")) {
      result.tags.push({
        name: shortName || refname.slice("refs/tags/".length),
        hash: objectName,
        shortHash: shortObject,
        subject,
      });
    }
  }
  return result;
}

export interface GitWorktreeRecord {
  path: string;
  head: string | null;
  branch: string | null;
  isBare: boolean;
  isDetached: boolean;
  isCurrent: boolean;
  isLocked: boolean;
  isPrunable: boolean;
}

function stripTrailingSeparators(value: string): string {
  const trimmed = value.replace(/[\\/]+$/, "");
  return trimmed.length > 0 ? trimmed : value;
}

/** Parse `git worktree list --porcelain` blocks. */
export function parseWorktreePorcelain(
  output: string,
  currentRoot?: string,
): GitWorktreeRecord[] {
  if (!output.trim()) return [];
  const current = currentRoot ? stripTrailingSeparators(currentRoot) : null;
  const blocks = output.split(/\r?\n\r?\n/);
  const worktrees: GitWorktreeRecord[] = [];

  for (const block of blocks) {
    const lines = block
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0);
    if (lines.length === 0) continue;

    let worktreePath = "";
    let head: string | null = null;
    let branch: string | null = null;
    let isBare = false;
    let sawDetached = false;
    let isLocked = false;
    let isPrunable = false;

    for (const line of lines) {
      if (line.startsWith("worktree ")) {
        worktreePath = line.slice("worktree ".length);
      } else if (line.startsWith("HEAD ")) {
        const value = line.slice("HEAD ".length).trim();
        head = value.length > 0 && !/^0+$/.test(value) ? value : null;
      } else if (line.startsWith("branch ")) {
        const ref = line.slice("branch ".length).trim();
        branch = ref.startsWith("refs/heads/")
          ? ref.slice("refs/heads/".length)
          : ref;
      } else if (line === "bare") {
        isBare = true;
      } else if (line === "detached") {
        sawDetached = true;
      } else if (line === "locked" || line.startsWith("locked ")) {
        isLocked = true;
      } else if (line === "prunable" || line.startsWith("prunable ")) {
        isPrunable = true;
      }
    }

    if (!worktreePath) continue;
    worktrees.push({
      path: worktreePath,
      head,
      branch,
      isBare,
      isDetached: sawDetached || (branch === null && !isBare),
      isCurrent:
        current !== null &&
        stripTrailingSeparators(worktreePath) === current,
      isLocked,
      isPrunable,
    });
  }
  return worktrees;
}

export interface GitWorkingTreeRecord {
  staged: number;
  unstaged: number;
  untracked: number;
  conflicted: number;
  clean: boolean;
}

const UNMERGED_CODES = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);

/** Summarize `git status --porcelain=v1` output. */
export function parseGitStatusPorcelain(output: string): GitWorkingTreeRecord {
  let staged = 0;
  let unstaged = 0;
  let untracked = 0;
  let conflicted = 0;

  for (const rawLine of output.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (line.length < 2) continue;
    const x = line[0]!;
    const y = line[1]!;
    const code = `${x}${y}`;
    if (code === "??") {
      untracked += 1;
      continue;
    }
    if (code === "!!") continue;
    if (UNMERGED_CODES.has(code) || x === "U" || y === "U") {
      conflicted += 1;
      continue;
    }
    if (x !== " " && x !== "?") staged += 1;
    if (y !== " " && y !== "?") unstaged += 1;
  }

  return {
    staged,
    unstaged,
    untracked,
    conflicted,
    clean: staged + unstaged + untracked + conflicted === 0,
  };
}

export type GitFileStatus = "A" | "M" | "D" | "R" | "C" | "T" | "U";

export interface GitCommitFileRecord {
  path: string;
  oldPath?: string;
  status: GitFileStatus;
  additions: number | null;
  deletions: number | null;
  binary: boolean;
}

interface NameStatusEntry {
  status: GitFileStatus;
  path: string;
  oldPath?: string;
}

interface NumstatEntry {
  additions: number | null;
  deletions: number | null;
  binary: boolean;
  path: string;
  oldPath?: string;
}

function normalizeFileStatus(raw: string): GitFileStatus {
  switch (raw.trim().charAt(0).toUpperCase()) {
    case "A":
      return "A";
    case "M":
      return "M";
    case "D":
      return "D";
    case "R":
      return "R";
    case "C":
      return "C";
    case "T":
      return "T";
    case "U":
      return "U";
    default:
      return "M";
  }
}

function parseNameStatusOutput(output: string): NameStatusEntry[] {
  const entries: NameStatusEntry[] = [];
  if (!output) return entries;

  if (output.includes("\0")) {
    const tokens = output.split("\0").filter((token) => token.length > 0);
    let index = 0;
    while (index < tokens.length) {
      const status = normalizeFileStatus(tokens[index++] ?? "");
      if (status === "R" || status === "C") {
        const oldPath = tokens[index++] ?? "";
        const newPath = tokens[index++] ?? "";
        if (newPath) {
          entries.push(
            oldPath ? { status, path: newPath, oldPath } : { status, path: newPath },
          );
        }
      } else {
        const path = tokens[index++] ?? "";
        if (path) entries.push({ status, path });
      }
    }
    return entries;
  }

  for (const rawLine of output.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (!line.trim()) continue;
    const parts = line.split("\t");
    const status = normalizeFileStatus(parts[0] ?? "");
    if (status === "R" || status === "C") {
      const oldPath = parts[1] ?? "";
      const newPath = parts[2] ?? "";
      if (newPath) {
        entries.push(
          oldPath ? { status, path: newPath, oldPath } : { status, path: newPath },
        );
      }
    } else {
      const path = parts.slice(1).join("\t");
      if (path) entries.push({ status, path });
    }
  }
  return entries;
}

function parseNumstatValue(raw: string): number | null {
  return /^\d+$/.test(raw) ? Number(raw) : null;
}

function parseNumstatOutput(output: string): NumstatEntry[] {
  const entries: NumstatEntry[] = [];
  if (!output) return entries;

  if (output.includes("\0")) {
    const tokens = output.split("\0");
    if (tokens.length > 0 && tokens[tokens.length - 1] === "") tokens.pop();
    let index = 0;
    while (index < tokens.length) {
      const token = tokens[index++] ?? "";
      const match = /^(\d+|-)\t(\d+|-)\t(.*)$/.exec(token);
      if (!match) continue;
      const additionsText = match[1]!;
      const deletionsText = match[2]!;
      const firstPath = match[3] ?? "";
      let path = firstPath;
      let oldPath: string | undefined;
      if (firstPath === "") {
        const from = tokens[index++] ?? "";
        const to = tokens[index++] ?? "";
        oldPath = from || undefined;
        path = to;
      }
      if (!path) continue;
      const binary = additionsText === "-" || deletionsText === "-";
      const additions = binary ? null : parseNumstatValue(additionsText);
      const deletions = binary ? null : parseNumstatValue(deletionsText);
      entries.push(
        oldPath
          ? { additions, deletions, binary, path, oldPath }
          : { additions, deletions, binary, path },
      );
    }
    return entries;
  }

  for (const rawLine of output.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (!line) continue;
    const firstTab = line.indexOf("\t");
    const secondTab = line.indexOf("\t", firstTab + 1);
    if (firstTab < 0 || secondTab < 0) continue;
    const additionsText = line.slice(0, firstTab);
    const deletionsText = line.slice(firstTab + 1, secondTab);
    const rawPath = line.slice(secondTab + 1);
    if (!rawPath) continue;
    const binary = additionsText === "-" || deletionsText === "-";
    const additions = binary ? null : parseNumstatValue(additionsText);
    const deletions = binary ? null : parseNumstatValue(deletionsText);

    let path = rawPath;
    let oldPath: string | undefined;
    const braceRename = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(rawPath);
    if (braceRename) {
      const prefix = braceRename[1] ?? "";
      const from = braceRename[2] ?? "";
      const to = braceRename[3] ?? "";
      const suffix = braceRename[4] ?? "";
      oldPath = `${prefix}${from}${suffix}`;
      path = `${prefix}${to}${suffix}`;
    } else {
      const arrowIndex = rawPath.indexOf(" => ");
      if (arrowIndex >= 0) {
        oldPath = rawPath.slice(0, arrowIndex);
        path = rawPath.slice(arrowIndex + 4);
      }
    }
    entries.push(
      oldPath
        ? { additions, deletions, binary, path, oldPath }
        : { additions, deletions, binary, path },
    );
  }
  return entries;
}

/**
 * Merge `git show --numstat` and `git show --name-status -M` output into per-file change rows.
 * Both NUL-delimited (`-z`) and line-oriented output are supported.
 */
export function parseCommitFilesOutput(
  numstatOutput: string,
  nameStatusOutput: string,
): GitCommitFileRecord[] {
  const nameEntries = parseNameStatusOutput(nameStatusOutput);
  const numEntries = parseNumstatOutput(numstatOutput);

  if (nameEntries.length === 0) {
    return numEntries.map((entry) => {
      const file: GitCommitFileRecord = {
        path: entry.path,
        status: "M",
        additions: entry.additions,
        deletions: entry.deletions,
        binary: entry.binary,
      };
      if (entry.oldPath !== undefined) file.oldPath = entry.oldPath;
      return file;
    });
  }

  const files: GitCommitFileRecord[] = [];
  const pairedByIndex = numEntries.length === nameEntries.length;
  for (let index = 0; index < nameEntries.length; index += 1) {
    const nameEntry = nameEntries[index]!;
    let numEntry = pairedByIndex ? numEntries[index] : undefined;
    if (!numEntry) {
      numEntry = numEntries.find(
        (candidate) =>
          candidate.path === nameEntry.path &&
          candidate.oldPath === nameEntry.oldPath,
      );
    }
    if (!numEntry) numEntry = numEntries[index];
    const binary = numEntry?.binary ?? false;
    const additions = binary ? null : (numEntry?.additions ?? 0);
    const deletions = binary ? null : (numEntry?.deletions ?? 0);
    const file: GitCommitFileRecord = {
      path: nameEntry.path,
      status: nameEntry.status,
      additions,
      deletions,
      binary,
    };
    if (nameEntry.oldPath !== undefined) file.oldPath = nameEntry.oldPath;
    files.push(file);
  }

  if (numEntries.length > nameEntries.length) {
    for (let index = nameEntries.length; index < numEntries.length; index += 1) {
      const entry = numEntries[index]!;
      const file: GitCommitFileRecord = {
        path: entry.path,
        status: "M",
        additions: entry.additions,
        deletions: entry.deletions,
        binary: entry.binary,
      };
      if (entry.oldPath !== undefined) file.oldPath = entry.oldPath;
      files.push(file);
    }
  }

  return files;
}

export interface GitStashRecord {
  index: number;
  selector: string;
  hash: string;
  shortHash: string;
  message: string;
  date: string;
}

/** Parse `git stash list --format=%gd%x00%H%x00%h%x00%gs%x00%cI`. */
export function parseStashList(output: string): GitStashRecord[] {
  const stashes: GitStashRecord[] = [];
  if (!output) return stashes;
  for (const rawLine of output.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (!line) continue;
    const fields = line.split("\0");
    const selector = fields[0] ?? "";
    const hash = fields[1] ?? "";
    if (!selector || !hash) continue;
    const match = /^stash@\{(\d+)\}$/.exec(selector);
    stashes.push({
      index: match ? Number(match[1]) : stashes.length,
      selector,
      hash,
      shortHash: fields[2] || hash.slice(0, 7),
      message: fields[3] ?? "",
      date: fields[4] ?? "",
    });
  }
  return stashes;
}

export type UnifiedDiffLineKind =
  | "added"
  | "removed"
  | "context"
  | "hunk"
  | "file"
  | "meta";

export interface UnifiedDiffLine {
  kind: UnifiedDiffLineKind;
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

/** Parse unified patch text into colored row descriptors for the inline diff viewer. */
export function parseUnifiedDiffLines(diff: string): UnifiedDiffLine[] {
  if (!diff) return [];
  const rawLines = diff.split("\n");
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") rawLines.pop();

  const lines: UnifiedDiffLine[] = [];
  let inHunk = false;
  let oldLine = 0;
  let newLine = 0;

  for (const rawLine of rawLines) {
    const text = rawLine.replace(/\r$/, "");
    if (text.startsWith("diff --git ")) {
      inHunk = false;
      lines.push({ kind: "file", text, oldLine: null, newLine: null });
      continue;
    }
    if (text.startsWith("@@")) {
      const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
      if (match) {
        inHunk = true;
        oldLine = Number(match[1]);
        newLine = Number(match[2]);
      }
      lines.push({
        kind: "hunk",
        text,
        oldLine: match ? oldLine : null,
        newLine: match ? newLine : null,
      });
      continue;
    }
    if (!inHunk) {
      if (text.startsWith("--- ") || text.startsWith("+++ ")) {
        lines.push({ kind: "file", text, oldLine: null, newLine: null });
      } else {
        lines.push({ kind: "meta", text, oldLine: null, newLine: null });
      }
      continue;
    }

    if (text.startsWith("+")) {
      lines.push({ kind: "added", text, oldLine: null, newLine });
      newLine += 1;
    } else if (text.startsWith("-")) {
      lines.push({ kind: "removed", text, oldLine, newLine: null });
      oldLine += 1;
    } else if (text.startsWith("\\")) {
      lines.push({ kind: "meta", text, oldLine: null, newLine: null });
    } else if (text.startsWith(" ")) {
      lines.push({ kind: "context", text, oldLine, newLine });
      oldLine += 1;
      newLine += 1;
    } else if (text.length === 0) {
      lines.push({ kind: "context", text: " ", oldLine, newLine });
      oldLine += 1;
      newLine += 1;
    } else if (text.startsWith("--- ") || text.startsWith("+++ ")) {
      inHunk = false;
      lines.push({ kind: "file", text, oldLine: null, newLine: null });
    } else {
      lines.push({ kind: "meta", text, oldLine: null, newLine: null });
    }
  }
  return lines;
}
