import { describe, expect, test } from "bun:test";
import { shouldAutoPinGitTreeInExplorer } from "../shared/explorer-auto-pin";

const eligible = {
  enabled: true,
  explorerVisible: true,
  hasGitTreeTab: false,
  hasRepo: true,
  workspaceId: "ws-alpha",
  dismissedWorkspaceIds: [] as string[],
  alreadyAttemptedInSession: false,
};

describe("shouldAutoPinGitTreeInExplorer", () => {
  test("returns true for an eligible Git workspace", () => {
    expect(shouldAutoPinGitTreeInExplorer(eligible)).toBe(true);
  });

  test("does not auto-pin when the setting is off (default)", () => {
    expect(
      shouldAutoPinGitTreeInExplorer({ ...eligible, enabled: false }),
    ).toBe(false);
  });

  test("does not auto-pin when the Explorer is hidden", () => {
    expect(
      shouldAutoPinGitTreeInExplorer({
        ...eligible,
        explorerVisible: false,
      }),
    ).toBe(false);
  });

  test("does not auto-pin when the Git Tree tab is already open", () => {
    expect(
      shouldAutoPinGitTreeInExplorer({ ...eligible, hasGitTreeTab: true }),
    ).toBe(false);
  });

  test("does not auto-pin a non-git workspace", () => {
    expect(
      shouldAutoPinGitTreeInExplorer({ ...eligible, hasRepo: false }),
    ).toBe(false);
  });

  test("does not auto-pin a dismissed workspace", () => {
    expect(
      shouldAutoPinGitTreeInExplorer({
        ...eligible,
        dismissedWorkspaceIds: ["ws-alpha"],
      }),
    ).toBe(false);
    expect(
      shouldAutoPinGitTreeInExplorer({
        ...eligible,
        dismissedWorkspaceIds: ["ws-beta"],
      }),
    ).toBe(true);
  });

  test("does not auto-pin again after an attempt in this session", () => {
    expect(
      shouldAutoPinGitTreeInExplorer({
        ...eligible,
        alreadyAttemptedInSession: true,
      }),
    ).toBe(false);
  });
});
