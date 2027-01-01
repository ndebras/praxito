import { useSyncExternalStore } from "react";
import type { Task } from "../api/client";
import type { Change } from "./changes";
import { addToQueue, readQueue, removeFromQueue, removeNews } from "./db";

/** A change the server does not have yet. */
export type Queued = {
  /** Its rank; the order is the one of the actions, in all tabs. */
  seq: number;
  change: Change;
  /** The task as it was shown before: an action that brings it back takes the change back. */
  before?: Task;
  /** Words only the server understands, read when the change is sent: a title, from the one it
   * had, or how often the task repeats. */
  typed?: { title: string } | { repeat: string };
};

/** What the user does not expect of a change that was sent; shown until dismissed. */
export type News = { id: string; text: string; lost?: { name: string; value: string }[]; task_id?: string | null };

type Word = "added" | "taken back" | "sent" | "news";

const LOCK = "praxito-send";
let sending = false; // where the browser has no locks

/**
 * Runs `work` alone among the tabs of the device: changes are sent by one at a time. With
 * `wait` false, does nothing when another is at it, and answers undefined.
 */
export async function alone<T>(work: () => Promise<T>, wait: boolean): Promise<T | undefined> {
  if (globalThis.navigator?.locks) {
    return navigator.locks.request(LOCK, { ifAvailable: !wait }, (lock) => (lock ? work() : undefined)) as Promise<T | undefined>;
  }
  if (sending) return undefined;
  sending = true;
  try {
    return await work();
  } finally {
    sending = false;
  }
}

/** The changes waiting for the network, shared by the tabs of the device (docs/offline.md). */
class Queue {
  items: Queued[] = [];
  news: News[] = [];
  /** Sent, but not in the copy yet: shown until the next synchronisation. */
  landed: Queued[] = [];
  private listeners = new Set<(word: Word, elsewhere: boolean) => void>();
  private channel: BroadcastChannel | null = null;
  private last = 0;

  constructor() {
    if (typeof BroadcastChannel === "undefined") return;
    this.channel = new BroadcastChannel("praxito-queue");
    // In Node (tests), an open channel keeps the process alive.
    (this.channel as unknown as { unref?: () => void }).unref?.();
    this.channel.onmessage = ({ data }: MessageEvent<Word>) => {
      const before = this.items;
      void this.read().then(() => {
        if (data === "sent") this.land(before.filter((old) => !this.items.some((i) => i.seq === old.seq)));
        this.tell(data, true);
      });
    };
  }

  /** Reads what the other tabs and the last launch left. */
  async read(): Promise<void> {
    const stored = await readQueue().catch(() => null);
    if (stored) ({ items: this.items, news: this.news } = stored);
  }

  onChange(listener: (word: Word, elsewhere: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  private tell(word: Word, elsewhere = false): void {
    if (!elsewhere) this.channel?.postMessage(word);
    for (const listener of this.listeners) listener(word, elsewhere);
  }

  /** Throws when the device cannot keep the change: the action then fails, visibly. */
  async add(item: Omit<Queued, "seq">): Promise<void> {
    const seq = (await addToQueue(item)) ?? this.last + 1;
    this.last = Math.max(this.last, seq);
    this.items = [...this.items, { ...item, seq }];
    this.tell("added");
  }

  /** Takes a change back, unless it is being sent or was sent; true when done. */
  async takeBack({ seq }: Queued): Promise<boolean> {
    const done = await alone(async () => {
      await this.read();
      if (!this.items.some((i) => i.seq === seq)) return false;
      await this.forget([seq], []);
      return true;
    }, false);
    if (done) this.tell("taken back");
    return done ?? false;
  }

  /** The server has these changes, and this is what it said. */
  async sent(items: Queued[], news: News[]): Promise<void> {
    await this.forget(items.map((i) => i.seq), news);
    this.land(items);
    this.tell("sent");
  }

  private land(items: Queued[]): void {
    this.landed = [...this.landed, ...items];
  }

  private async forget(seqs: number[], news: News[]): Promise<void> {
    await removeFromQueue(seqs, news);
    this.items = this.items.filter((i) => !seqs.includes(i.seq));
    if (news.length > 0) this.news = [...this.news, ...news];
  }

  async dismiss(ids: string[]): Promise<void> {
    this.news = this.news.filter((n) => !ids.includes(n.id));
    await removeNews(ids).catch(() => undefined);
    this.tell("news");
  }

  /** The device was erased. */
  clear(): void {
    this.items = this.landed = [];
    this.news = [];
    this.tell("taken back");
  }

  isPending = (taskId: string): boolean => this.items.some((i) => i.change.task_id === taskId);
}

export const queue = new Queue();

/** Whether a change to this task waits for the network. */
export const usePending = (taskId: string) => useSyncExternalStore((listener) => queue.onChange(listener), () => queue.isPending(taskId));
export const usePendingCount = () => useSyncExternalStore((listener) => queue.onChange(listener), () => queue.items.length);
export const useNews = () => useSyncExternalStore((listener) => queue.onChange(listener), () => queue.news);
