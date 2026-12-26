import { useSyncExternalStore } from "react";

const STORAGE_KEY = "remote-preview:local-host-ids:v1";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

let currentLocalHostIds: string[] | null = null;
const subscribers = new Set<() => void>();

function getStorage(): StorageLike | null {
  try {
    const candidate = (globalThis as { localStorage?: unknown }).localStorage;
    if (
      candidate &&
      typeof candidate === "object" &&
      typeof (candidate as StorageLike).getItem === "function" &&
      typeof (candidate as StorageLike).setItem === "function"
    ) {
      return candidate as StorageLike;
    }
  } catch {
    // Accessing localStorage can throw in restricted environments.
  }
  return null;
}

function readStoredHostIds(): string[] | null {
  try {
    const storage = getStorage();
    if (!storage) return null;
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const ids: string[] = [];
    for (const value of parsed) {
      if (
        typeof value === "string" &&
        value.trim().length > 0 &&
        !ids.includes(value)
      ) {
        ids.push(value);
      }
    }
    return ids;
  } catch {
    return null;
  }
}

function loadLocalHostIds(): string[] {
  if (currentLocalHostIds !== null) return currentLocalHostIds;
  currentLocalHostIds = readStoredHostIds() ?? [];
  return currentLocalHostIds;
}

function writeStoredHostIds(ids: readonly string[]): void {
  try {
    const storage = getStorage();
    if (!storage) return;
    storage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Keep the in-memory fallback when storage is unavailable.
  }
}

export function getLocalHostIds(): readonly string[] {
  return loadLocalHostIds();
}

export function setHostMarkedLocal(hostId: string, isLocal: boolean): void {
  const normalized = hostId.trim();
  if (!normalized) return;
  const current = loadLocalHostIds();
  const alreadyLocal = current.includes(normalized);
  if (alreadyLocal === isLocal) return;
  const next = isLocal
    ? [...current, normalized]
    : current.filter((id) => id !== normalized);
  currentLocalHostIds = next;
  writeStoredHostIds(next);
  for (const listener of [...subscribers]) {
    try {
      listener();
    } catch {
      // Ignore failing subscribers and update the rest.
    }
  }
}

function subscribe(listener: () => void): () => void {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

export function useLocalHostIds(): readonly string[] {
  return useSyncExternalStore(subscribe, getLocalHostIds, getLocalHostIds);
}
