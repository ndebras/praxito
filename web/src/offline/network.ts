import { useSyncExternalStore } from "react";

/** What cannot be done or shown without the server. */
export class OfflineError extends Error {
  constructor(message = "You are offline. This needs the network.") {
    super(message);
  }
}

/**
 * Whether the server answers. A Wi-Fi without Internet, or Praxito restarting, counts as offline:
 * what the browser says about the connection is not enough.
 */
let offline = false;
const listeners = new Set<() => void>();

export const isOffline = () => offline;

export function setOffline(value: boolean): void {
  if (offline === value) return;
  offline = value;
  for (const listener of listeners) listener();
}

export function onNetworkChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const useOffline = () => useSyncExternalStore(onNetworkChange, isOffline);
