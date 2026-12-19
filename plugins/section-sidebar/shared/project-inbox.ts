export interface InboxProjectRef {
  readonly key: string;
  readonly id: string;
  readonly hostId: string;
}

export interface InboxHostSummary {
  readonly serverId: string;
  readonly status: string;
}

export interface DetectNewProjectRefsInput<Ref extends InboxProjectRef = InboxProjectRef> {
  readonly ready: boolean;
  readonly projectRefs: readonly Ref[];
  readonly hosts: readonly InboxHostSummary[];
  readonly queue: readonly Ref[];
  readonly baselineInitialized: boolean;
  readonly seenProjectKeys: ReadonlySet<string>;
  readonly seenHostIds: ReadonlySet<string>;
  readonly suppressedProjectIds: ReadonlySet<string>;
  /** More than this many new projects on one host in a tick are treated as a bulk sync. */
  readonly bulkLimit?: number;
}

export interface DetectNewProjectRefsResult<Ref extends InboxProjectRef = InboxProjectRef> {
  readonly baselineInitialized: boolean;
  readonly seenProjectKeys: Set<string>;
  readonly seenHostIds: Set<string>;
  readonly queue: readonly Ref[];
  /** Newly accepted project refs appended to the queue on this tick. */
  readonly detected: readonly Ref[];
}

/**
 * Tracks newly appearing projects so only projects created after the initial
 * hydration surface a quick-assign prompt. Pure: inputs are never mutated.
 */
export function detectNewProjectRefs<Ref extends InboxProjectRef>(
  input: DetectNewProjectRefsInput<Ref>,
): DetectNewProjectRefsResult<Ref> {
  const {
    ready,
    projectRefs,
    hosts,
    queue,
    suppressedProjectIds,
  } = input;
  const bulkLimit = input.bulkLimit ?? 3;

  if (!ready) {
    return {
      baselineInitialized: input.baselineInitialized,
      seenProjectKeys: new Set(input.seenProjectKeys),
      seenHostIds: new Set(input.seenHostIds),
      queue,
      detected: [],
    };
  }

  if (!input.baselineInitialized) {
    const seenProjectKeys = new Set<string>();
    const seenHostIds = new Set<string>();
    for (const ref of projectRefs) {
      seenProjectKeys.add(ref.key);
      seenHostIds.add(ref.hostId);
    }
    for (const host of hosts) {
      if (host.status === "online") {
        seenHostIds.add(host.serverId);
      }
    }
    return {
      baselineInitialized: true,
      seenProjectKeys,
      seenHostIds,
      queue,
      detected: [],
    };
  }

  const seenProjectKeys = new Set(input.seenProjectKeys);
  const seenHostIds = new Set(input.seenHostIds);

  const presentKeys = new Set<string>();
  const projectCountByHost = new Map<string, number>();
  for (const ref of projectRefs) {
    presentKeys.add(ref.key);
    projectCountByHost.set(
      ref.hostId,
      (projectCountByHost.get(ref.hostId) ?? 0) + 1,
    );
  }

  // An online host that currently reports no projects is hydrated: its first
  // later project should notify instead of being treated as host hydration.
  for (const host of hosts) {
    if (
      host.status === "online" &&
      (projectCountByHost.get(host.serverId) ?? 0) === 0
    ) {
      seenHostIds.add(host.serverId);
    }
  }

  let nextQueue: Ref[] = queue.filter((ref) => presentKeys.has(ref.key));
  const queueChanged = nextQueue.length !== queue.length;
  const queueKeys = new Set(nextQueue.map((ref) => ref.key));

  const unseenByHost = new Map<string, Ref[]>();
  for (const ref of projectRefs) {
    if (seenProjectKeys.has(ref.key)) {
      continue;
    }
    const group = unseenByHost.get(ref.hostId);
    if (group) {
      group.push(ref);
    } else {
      unseenByHost.set(ref.hostId, [ref]);
    }
  }

  const detected: Ref[] = [];
  for (const [hostId, refs] of unseenByHost) {
    if (!seenHostIds.has(hostId)) {
      // First project list for this host: hydrate without notifying.
      for (const ref of refs) {
        seenProjectKeys.add(ref.key);
      }
      seenHostIds.add(hostId);
      continue;
    }

    for (const ref of refs) {
      seenProjectKeys.add(ref.key);
    }

    // Bulk sync/import guard: avoid flooding the queue.
    if (refs.length > bulkLimit) {
      continue;
    }

    for (const ref of refs) {
      if (
        suppressedProjectIds.has(ref.key) ||
        suppressedProjectIds.has(ref.id)
      ) {
        continue;
      }
      if (queueKeys.has(ref.key)) {
        continue;
      }
      queueKeys.add(ref.key);
      nextQueue.push(ref);
      detected.push(ref);
    }
  }

  if (!queueChanged && detected.length === 0) {
    return {
      baselineInitialized: true,
      seenProjectKeys,
      seenHostIds,
      queue,
      detected,
    };
  }

  return {
    baselineInitialized: true,
    seenProjectKeys,
    seenHostIds,
    queue: nextQueue,
    detected,
  };
}
