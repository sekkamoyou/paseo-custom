import { describe, expect, test } from "bun:test";
import { detectNewProjectRefs } from "../shared/project-inbox";

interface TestProjectRef {
  readonly kind: "project";
  readonly key: string;
  readonly hostId: string;
  readonly id: string;
}

function projectRef(hostId: string, id: string): TestProjectRef {
  return {
    kind: "project",
    key: JSON.stringify([hostId, id]),
    hostId,
    id,
  };
}

const onlineLocal = { serverId: "local", status: "online" };
const offlineRemote = { serverId: "remote", status: "offline" };
const onlineRemote = { serverId: "remote", status: "online" };

function emptySets() {
  return {
    seenProjectKeys: new Set<string>(),
    seenHostIds: new Set<string>(),
    suppressedProjectIds: new Set<string>(),
  };
}

describe("detectNewProjectRefs", () => {
  test("waits for ready, then hydrates baseline without enqueueing", () => {
    const existing = projectRef("local", "p1");
    const notReady = detectNewProjectRefs({
      ready: false,
      projectRefs: [existing],
      hosts: [onlineLocal],
      queue: [],
      baselineInitialized: false,
      ...emptySets(),
    });
    expect(notReady.baselineInitialized).toBe(false);
    expect(notReady.queue).toEqual([]);
    expect([...notReady.seenProjectKeys]).toEqual([]);

    const baseline = detectNewProjectRefs({
      ready: true,
      projectRefs: [existing],
      hosts: [onlineLocal, offlineRemote],
      queue: [],
      baselineInitialized: notReady.baselineInitialized,
      seenProjectKeys: notReady.seenProjectKeys,
      seenHostIds: notReady.seenHostIds,
      suppressedProjectIds: new Set(),
    });
    expect(baseline.baselineInitialized).toBe(true);
    expect([...baseline.seenProjectKeys]).toEqual([existing.key]);
    expect(baseline.seenHostIds.has("local")).toBe(true);
    expect(baseline.seenHostIds.has("remote")).toBe(false);
    expect(baseline.queue).toEqual([]);
  });

  test("notifies for the first project on an online host with zero projects at baseline", () => {
    const baseline = detectNewProjectRefs({
      ready: true,
      projectRefs: [],
      hosts: [onlineLocal],
      queue: [],
      baselineInitialized: false,
      ...emptySets(),
    });
    expect(baseline.seenHostIds.has("local")).toBe(true);

    const first = projectRef("local", "first");
    const next = detectNewProjectRefs({
      ready: true,
      projectRefs: [first],
      hosts: [onlineLocal],
      queue: baseline.queue,
      baselineInitialized: baseline.baselineInitialized,
      seenProjectKeys: baseline.seenProjectKeys,
      seenHostIds: baseline.seenHostIds,
      suppressedProjectIds: new Set(),
    });
    expect(next.queue.map((item) => item.key)).toEqual([first.key]);
    expect(next.detected.map((item) => item.key)).toEqual([first.key]);
  });

  test("treats the first project list of a connecting host as hydration", () => {
    const baseline = detectNewProjectRefs({
      ready: true,
      projectRefs: [],
      hosts: [onlineLocal, offlineRemote],
      queue: [],
      baselineInitialized: false,
      ...emptySets(),
    });
    expect(baseline.seenHostIds.has("remote")).toBe(false);

    const remoteA = projectRef("remote", "a");
    const remoteB = projectRef("remote", "b");
    const connected = detectNewProjectRefs({
      ready: true,
      projectRefs: [remoteA, remoteB],
      hosts: [onlineLocal, onlineRemote],
      queue: baseline.queue,
      baselineInitialized: baseline.baselineInitialized,
      seenProjectKeys: baseline.seenProjectKeys,
      seenHostIds: baseline.seenHostIds,
      suppressedProjectIds: new Set(),
    });
    expect(connected.queue).toEqual([]);
    expect(connected.seenHostIds.has("remote")).toBe(true);
    expect(connected.seenProjectKeys.has(remoteA.key)).toBe(true);
    expect(connected.seenProjectKeys.has(remoteB.key)).toBe(true);

    const remoteC = projectRef("remote", "c");
    const afterHydration = detectNewProjectRefs({
      ready: true,
      projectRefs: [remoteA, remoteB, remoteC],
      hosts: [onlineLocal, onlineRemote],
      queue: connected.queue,
      baselineInitialized: connected.baselineInitialized,
      seenProjectKeys: connected.seenProjectKeys,
      seenHostIds: connected.seenHostIds,
      suppressedProjectIds: new Set(),
    });
    expect(afterHydration.queue.map((item) => item.key)).toEqual([remoteC.key]);
  });

  test("notifies on the first project after an empty remote host comes online", () => {
    const baseline = detectNewProjectRefs({
      ready: true,
      projectRefs: [],
      hosts: [onlineLocal, offlineRemote],
      queue: [],
      baselineInitialized: false,
      ...emptySets(),
    });
    const cameOnline = detectNewProjectRefs({
      ready: true,
      projectRefs: [],
      hosts: [onlineLocal, onlineRemote],
      queue: baseline.queue,
      baselineInitialized: baseline.baselineInitialized,
      seenProjectKeys: baseline.seenProjectKeys,
      seenHostIds: baseline.seenHostIds,
      suppressedProjectIds: new Set(),
    });
    expect(cameOnline.seenHostIds.has("remote")).toBe(true);

    const first = projectRef("remote", "first");
    const next = detectNewProjectRefs({
      ready: true,
      projectRefs: [first],
      hosts: [onlineLocal, onlineRemote],
      queue: cameOnline.queue,
      baselineInitialized: cameOnline.baselineInitialized,
      seenProjectKeys: cameOnline.seenProjectKeys,
      seenHostIds: cameOnline.seenHostIds,
      suppressedProjectIds: new Set(),
    });
    expect(next.queue.map((item) => item.key)).toEqual([first.key]);
  });

  test("reconnect with already seen projects does not re-notify", () => {
    const existing = projectRef("remote", "p1");
    const baseline = detectNewProjectRefs({
      ready: true,
      projectRefs: [existing],
      hosts: [onlineLocal, onlineRemote],
      queue: [],
      baselineInitialized: false,
      ...emptySets(),
    });
    const disconnected = detectNewProjectRefs({
      ready: true,
      projectRefs: [],
      hosts: [onlineLocal, offlineRemote],
      queue: baseline.queue,
      baselineInitialized: baseline.baselineInitialized,
      seenProjectKeys: baseline.seenProjectKeys,
      seenHostIds: baseline.seenHostIds,
      suppressedProjectIds: new Set(),
    });
    const reconnected = detectNewProjectRefs({
      ready: true,
      projectRefs: [existing],
      hosts: [onlineLocal, onlineRemote],
      queue: disconnected.queue,
      baselineInitialized: disconnected.baselineInitialized,
      seenProjectKeys: disconnected.seenProjectKeys,
      seenHostIds: disconnected.seenHostIds,
      suppressedProjectIds: new Set(),
    });
    expect(reconnected.queue).toEqual([]);
    expect(reconnected.detected).toEqual([]);
  });

  test("accepts up to three new projects per host and skips bulk syncs over three", () => {
    const baseline = detectNewProjectRefs({
      ready: true,
      projectRefs: [],
      hosts: [onlineLocal],
      queue: [],
      baselineInitialized: false,
      ...emptySets(),
    });
    const three = [
      projectRef("local", "p1"),
      projectRef("local", "p2"),
      projectRef("local", "p3"),
    ];
    const threeResult = detectNewProjectRefs({
      ready: true,
      projectRefs: three,
      hosts: [onlineLocal],
      queue: baseline.queue,
      baselineInitialized: baseline.baselineInitialized,
      seenProjectKeys: baseline.seenProjectKeys,
      seenHostIds: baseline.seenHostIds,
      suppressedProjectIds: new Set(),
    });
    expect(threeResult.queue.length).toBe(3);

    const four = [
      ...three,
      projectRef("local", "p4"),
      projectRef("local", "p5"),
    ];
    const bulkResult = detectNewProjectRefs({
      ready: true,
      projectRefs: four,
      hosts: [onlineLocal],
      queue: baseline.queue,
      baselineInitialized: baseline.baselineInitialized,
      seenProjectKeys: baseline.seenProjectKeys,
      seenHostIds: baseline.seenHostIds,
      suppressedProjectIds: new Set(),
    });
    expect(bulkResult.queue).toEqual([]);
    expect(bulkResult.detected).toEqual([]);
    for (const ref of four) {
      expect(bulkResult.seenProjectKeys.has(ref.key)).toBe(true);
    }
  });

  test("filters projects suppressed by id or ref key and marks them seen", () => {
    const baseline = detectNewProjectRefs({
      ready: true,
      projectRefs: [],
      hosts: [onlineLocal],
      queue: [],
      baselineInitialized: false,
      ...emptySets(),
    });
    const byId = projectRef("local", "created-1");
    const byKey = projectRef("local", "created-2");
    const allowed = projectRef("local", "created-3");
    const suppressed = new Set<string>([byId.id, byKey.key]);
    const result = detectNewProjectRefs({
      ready: true,
      projectRefs: [byId, byKey, allowed],
      hosts: [onlineLocal],
      queue: baseline.queue,
      baselineInitialized: baseline.baselineInitialized,
      seenProjectKeys: baseline.seenProjectKeys,
      seenHostIds: baseline.seenHostIds,
      suppressedProjectIds: suppressed,
    });
    expect(result.queue.map((item) => item.key)).toEqual([allowed.key]);
    expect(result.seenProjectKeys.has(byId.key)).toBe(true);
    expect(result.seenProjectKeys.has(byKey.key)).toBe(true);

    const again = detectNewProjectRefs({
      ready: true,
      projectRefs: [byId, byKey, allowed],
      hosts: [onlineLocal],
      queue: result.queue,
      baselineInitialized: result.baselineInitialized,
      seenProjectKeys: result.seenProjectKeys,
      seenHostIds: result.seenHostIds,
      suppressedProjectIds: suppressed,
    });
    expect(again.queue.map((item) => item.key)).toEqual([allowed.key]);
    expect(again.detected).toEqual([]);
  });

  test("prunes queued projects that disappear from the project list", () => {
    const baseline = detectNewProjectRefs({
      ready: true,
      projectRefs: [],
      hosts: [onlineLocal],
      queue: [],
      baselineInitialized: false,
      ...emptySets(),
    });
    const p1 = projectRef("local", "p1");
    const p2 = projectRef("local", "p2");
    const added = detectNewProjectRefs({
      ready: true,
      projectRefs: [p1, p2],
      hosts: [onlineLocal],
      queue: baseline.queue,
      baselineInitialized: baseline.baselineInitialized,
      seenProjectKeys: baseline.seenProjectKeys,
      seenHostIds: baseline.seenHostIds,
      suppressedProjectIds: new Set(),
    });
    expect(added.queue.map((item) => item.key)).toEqual([p1.key, p2.key]);

    const pruned = detectNewProjectRefs({
      ready: true,
      projectRefs: [p2],
      hosts: [onlineLocal],
      queue: added.queue,
      baselineInitialized: added.baselineInitialized,
      seenProjectKeys: added.seenProjectKeys,
      seenHostIds: added.seenHostIds,
      suppressedProjectIds: new Set(),
    });
    expect(pruned.queue.map((item) => item.key)).toEqual([p2.key]);
    expect(pruned.detected).toEqual([]);
  });

  test("dedupes new refs against the existing queue", () => {
    const baseline = detectNewProjectRefs({
      ready: true,
      projectRefs: [],
      hosts: [onlineLocal],
      queue: [],
      baselineInitialized: false,
      ...emptySets(),
    });
    const p1 = projectRef("local", "p1");
    const seeded = detectNewProjectRefs({
      ready: true,
      projectRefs: [p1],
      hosts: [onlineLocal],
      queue: baseline.queue,
      baselineInitialized: baseline.baselineInitialized,
      seenProjectKeys: baseline.seenProjectKeys,
      seenHostIds: baseline.seenHostIds,
      suppressedProjectIds: new Set(),
    });
    expect(seeded.queue.map((item) => item.key)).toEqual([p1.key]);

    const duplicate = detectNewProjectRefs({
      ready: true,
      projectRefs: [p1],
      hosts: [onlineLocal],
      queue: seeded.queue,
      baselineInitialized: seeded.baselineInitialized,
      seenProjectKeys: baseline.seenProjectKeys,
      seenHostIds: seeded.seenHostIds,
      suppressedProjectIds: new Set(),
    });
    expect(duplicate.queue.map((item) => item.key)).toEqual([p1.key]);
    expect(duplicate.detected).toEqual([]);
  });
});
