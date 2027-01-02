export function isClearableWorkspaceIndicator(
  indicator: string | null | undefined,
): boolean {
  return indicator === "attention" || indicator === "failed";
}

export function canMarkWorkspaceUnread(
  indicator: string | null | undefined,
): boolean {
  return indicator === "done";
}

export function collectSubtreeWorkspaceKeys(
  rootKey: string,
  childKeysByParentKey: ReadonlyMap<string, readonly string[]>,
): string[] {
  const result: string[] = [];
  const visited = new Set<string>();
  const stack: string[] = [rootKey];
  while (stack.length > 0) {
    const key = stack.pop();
    if (key === undefined || visited.has(key)) {
      continue;
    }
    visited.add(key);
    result.push(key);
    const children = childKeysByParentKey.get(key) ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const childKey = children[index];
      if (childKey !== undefined && !visited.has(childKey)) {
        stack.push(childKey);
      }
    }
  }
  return result;
}

export function collectClearableWorkspaceKeys(
  candidateKeys: readonly string[],
  indicatorByWorkspaceKey: ReadonlyMap<string, string>,
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const key of candidateKeys) {
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    if (isClearableWorkspaceIndicator(indicatorByWorkspaceKey.get(key))) {
      result.push(key);
    }
  }
  return result;
}

export function hasClearableAttentionInSubtree(
  rootKey: string,
  childKeysByParentKey: ReadonlyMap<string, readonly string[]>,
  indicatorByWorkspaceKey: ReadonlyMap<string, string>,
): boolean {
  return (
    collectClearableWorkspaceKeys(
      collectSubtreeWorkspaceKeys(rootKey, childKeysByParentKey),
      indicatorByWorkspaceKey,
    ).length > 0
  );
}

export function computeMenuPosition(
  anchor: { x: number; y: number },
  container: { width: number; height: number },
  menu: { width: number; height: number },
  margin = 8,
): { left: number; top: number } {
  const safeMargin = Math.max(0, margin);
  const maxLeft = Math.max(0, container.width - menu.width - safeMargin);
  const maxTop = Math.max(0, container.height - menu.height - safeMargin);
  const left = Math.min(Math.max(anchor.x, safeMargin), maxLeft);
  const top = Math.min(Math.max(anchor.y, safeMargin), maxTop);
  return { left, top };
}
