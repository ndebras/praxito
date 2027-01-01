import type { components } from "../api/schema";
import { KINDS, clearDevice, readCopy, writeCopy, type Changes, type Kind, type Meta } from "./db";

type Schemas = components["schemas"];
export type Sync = Schemas["SyncOut"];
export type Objects = {
  project: Schemas["ProjectOut"];
  section: Schemas["SectionOut"];
  label: Schemas["LabelOut"];
  filter: Schemas["FilterOut"];
  task: Schemas["TaskOut"];
  comment: Schemas["CommentOut"];
};
type Maps = { [K in Kind]: Map<string, Objects[K]> };

const empty = (): Maps => ({ project: new Map(), section: new Map(), label: new Map(), filter: new Map(), task: new Map(), comment: new Map() });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * What this device keeps to work without the network: open tasks with their comments, projects,
 * sections, labels and filters (docs/web.md). Each tab has its own, saved for the next launch.
 */
class DeviceCopy {
  data = empty();
  meta: Meta | null = null;
  /** Changes each time the copy is erased: an answer asked for before then is not kept. */
  erased = 0;

  /** Reads what the last launch left, if it belongs to this user. */
  async load(userId: string): Promise<void> {
    const stored = await readCopy();
    if (!stored) return;
    if (stored.meta.userId !== userId) return this.clear();
    this.meta = stored.meta;
    for (const kind of KINDS) this.data[kind] = new Map(stored.objects[kind].map((o) => [o.id, o])) as never;
  }

  /** Applies an answer of GET /api/v1/sync (docs/api.md) and returns the kinds that changed. */
  async apply(found: Sync, userId: string, now = Date.now()): Promise<Set<Kind>> {
    const changed = new Set<Kind>();
    const saved: Changes = { replace: found.full, put: [], remove: [] };
    const drop = (kind: Kind, id: string) => {
      const gone = this.data[kind].get(id);
      if (!gone) return;
      this.data[kind].delete(id);
      saved.remove.push([kind, id]);
      changed.add(kind);
      if (kind === "project") {
        for (const child of ["section", "task", "comment"] as const) {
          for (const other of [...this.data[child].values()]) if (other.project_id === id) drop(child, other.id);
        }
      } else if (kind === "task") {
        for (const comment of [...this.data.comment.values()]) if (comment.task_id === id) drop("comment", comment.id);
      } else if (kind === "label") {
        const { name } = gone as Objects["label"];
        for (const task of this.data.task.values()) {
          if (task.labels.includes(name)) put("task", { ...task, labels: task.labels.filter((l) => l !== name) });
        }
      }
    };
    const put = <K extends Kind>(kind: K, object: Objects[K]) => {
      const known = same(this.data[kind].get(object.id), object);
      if (!known) {
        this.data[kind].set(object.id, object as never);
        changed.add(kind);
      }
      if (!known || found.full) saved.put.push([kind, object]);
    };
    const lists = { project: found.projects, section: found.sections, label: found.labels, filter: found.filters, task: found.tasks, comment: found.comments };
    if (found.full) {
      for (const kind of KINDS) {
        const ids = new Set(lists[kind].map((o) => o.id));
        for (const id of [...this.data[kind].keys()]) if (!ids.has(id)) drop(kind, id);
      }
    }
    for (const { type, id } of found.deleted) if ((KINDS as readonly string[]).includes(type)) drop(type as Kind, id);
    for (const kind of KINDS) for (const object of lists[kind]) put(kind, object as never);
    this.meta = { userId, cursor: found.cursor, fullAt: found.full ? now : (this.meta?.fullAt ?? now), syncedAt: now };
    await writeCopy(this.meta, saved).catch(() => undefined); // no room left: kept in memory
    return changed;
  }

  async clear(): Promise<void> {
    this.erased++;
    this.data = empty();
    this.meta = null;
    await clearDevice();
  }
}

export const copy = new DeviceCopy();
