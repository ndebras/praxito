import { useSyncExternalStore } from "react";
import type { Task } from "../api/client";
import type { Change } from "./changes";
import { addToQueue, changeQueue, readQueue, removeNews } from "./db";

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
  /** Why the server refused it: it is not sent again until the user corrects it (quick add). */
  reason?: string;
};

/** What a quick add answers when it has to wait for the network. */
export const WAITING = { waiting: true };
export const isWaiting = (answer: unknown): boolean => typeof answer === "object" && answer !== null && "waiting" in answer;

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
  /** Those to send. */
  items: Queued[] = [];
  /** The sentences of quick add, to send or refused, which the user can still correct. */
  waiting: Queued[] = [];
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
    if (!stored) return;
    this.news = stored.news;
    this.hold(stored.items);
  }

  private hold(all: Queued[]): void {
    this.items = all.filter((i) => i.reason === undefined);
    this.waiting = all.filter((i) => i.change.kind === "quick_add");
  }

  /** All that would be lost with the copy: changes to send, and sentences that were refused. */
  all = (): Queued[] => [...this.items, ...this.waiting.filter((i) => i.reason !== undefined)].sort((a, b) => a.seq - b.seq);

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
    this.hold([...this.all(), { ...item, seq }]);
    this.tell("added");
  }

  /** Takes a change back, unless it is being sent or was sent; true when done. */
  takeBack = ({ seq }: Queued): Promise<boolean> => this.correct(seq, () => null);

  /** Changes the sentences of a quick add that waits; false when it is being sent or was sent. */
  rewrite = ({ seq }: Queued, lines: NonNullable<Change["lines"]>): Promise<boolean> =>
    // Another id: the server remembers what it refused.
    this.correct(seq, (item) => ({ ...item, reason: undefined, change: { ...item.change, id: crypto.randomUUID(), lines, ignored: [] } }));

  private async correct(seq: number, to: (item: Queued) => Queued | null): Promise<boolean> {
    const done = await alone(async () => {
      await this.read();
      const item = this.all().find((i) => i.seq === seq);
      if (!item) return false;
      const next = to(item);
      await this.change(next ? { put: [next] } : { remove: [seq] });
      return true;
    }, false);
    if (done) this.tell("taken back");
    return done ?? false;
  }

  /** The server has these changes, and this is what it said; `refused` stay, with the reason. */
  async sent(items: Queued[], news: News[], refused: Queued[] = []): Promise<void> {
    const kept = new Set(refused.map((i) => i.seq));
    const gone = items.filter((i) => !kept.has(i.seq));
    await this.change({ remove: gone.map((i) => i.seq), put: refused, news });
    this.land(gone);
    this.tell("sent");
  }

  private land(items: Queued[]): void {
    this.landed = [...this.landed, ...items];
  }

  private async change({ remove = [], put = [], news = [] }: Parameters<typeof changeQueue>[0]): Promise<void> {
    await changeQueue({ remove, put, news });
    const changed = new Map(put.map((i) => [i.seq, i]));
    this.hold(
      this.all()
        .filter((i) => !remove.includes(i.seq))
        .map((i) => changed.get(i.seq) ?? i),
    );
    if (news.length > 0) this.news = [...this.news, ...news];
  }

  async dismiss(ids: string[]): Promise<void> {
    this.news = this.news.filter((n) => !ids.includes(n.id));
    await removeNews(ids).catch(() => undefined);
    this.tell("news");
  }

  /** The device was erased. */
  clear(): void {
    this.items = this.waiting = this.landed = [];
    this.news = [];
    this.tell("taken back");
  }

  isPending = (taskId: string): boolean => this.items.some((i) => i.change.task_id === taskId);
}

export const queue = new Queue();

/** Whether a change to this task waits for the network. */
export const usePending = (taskId: string) => useSyncExternalStore((listener) => queue.onChange(listener), () => queue.isPending(taskId));
/** How many changes to send, without the sentences of quick add, which are in Waiting. */
export const usePendingCount = () => useSyncExternalStore((listener) => queue.onChange(listener), () => queue.items.filter((i) => i.change.kind !== "quick_add").length);
export const useUnsentCount = () => useSyncExternalStore((listener) => queue.onChange(listener), () => queue.all().length);
export const useWaiting = () => useSyncExternalStore((listener) => queue.onChange(listener), () => queue.waiting);
export const useNews = () => useSyncExternalStore((listener) => queue.onChange(listener), () => queue.news);
