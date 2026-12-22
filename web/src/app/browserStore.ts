import { useSyncExternalStore } from "react";

/**
 * A value this browser remembers, shared by every component that uses it and by the other tabs.
 * `parse` checks what was saved; anything it refuses, by throwing, gives the fallback.
 */
export function browserStore<T>(key: string, fallback: T, parse: (saved: unknown) => T) {
  const listeners = new Set<() => void>();
  let saved: string | null = null;
  let value = fallback;

  const get = (): T => {
    let now: string | null;
    try {
      now = localStorage.getItem(key);
    } catch {
      return value; // Private browsing: remembered for the session only.
    }
    if (now !== saved) {
      saved = now;
      try {
        value = now === null ? fallback : parse(JSON.parse(now));
      } catch {
        value = fallback;
      }
    }
    return value;
  };
  const set = (next: T, json: unknown = next) => {
    value = next;
    try {
      const text = JSON.stringify(json);
      localStorage.setItem(key, text);
      saved = text;
    } catch {
      // Private browsing.
    }
    listeners.forEach((listener) => listener());
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    window.addEventListener("storage", listener);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", listener);
    };
  };
  const useValue = () => useSyncExternalStore(subscribe, get);
  return { get, set, useValue };
}
