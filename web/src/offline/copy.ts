import type { components } from "../api/schema";
import type { Me } from "../api/client";
import { effect, type State } from "./changes";
import { queue } from "./queue";
import { KINDS, clearDevice, readCopy, writeCopy, writeMe, writeResult, type Changes, type FilterResult, type Kind, type Meta } from "./db";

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
  /** As the server last said. */
  private server = empty();
  /** As shown: the same, with the changes still to send. */
  data = this.server;
  /** What those changes took out of `data`, to bring it back. */
  gone: Pick<State, "goneTasks" | "goneComments"> = { goneTasks: new Map(), goneComments: new Map() };
  meta: Meta | null = null;
  /** Changes each time the copy is erased: an answer asked for before then is not kept. */
  erased = 0;
  me: Me | null = null;
  /** What the saved filters found last, by query. */
  results = new Map<string, FilterResult>();
  private loading: Promise<void> | null = null;
  /** The projects shown another way without the network, as the server knows them. */
  private restyled: Objects["project"][] = [];

  /** Reads, once, what the last launch left. */
  load(): Promise<void> {
    this.loading ??= this.read().catch(() => undefined);
    return this.loading;
  }

  private async read(): Promise<void> {
    const { erased } = this;
    const [stored] = await Promise.all([readCopy(), queue.read()]);
    if (!stored || erased !== this.erased || this.meta) return;
    this.meta = stored.meta;
    this.me = stored.me ?? null;
    this.results = new Map(stored.results.map((found) => [found.query, found]));
    for (const kind of KINDS) this.server[kind] = new Map(stored.objects[kind].map((o) => [o.id, o])) as never;
    this.rebuild();
  }

  /** The state shown, to try a change on it. */
  state(): State {
    const { task, comment, project, section } = this.data;
    const { goneTasks, goneComments } = this.gone;
    return { project, section, task: new Map(task), comment: new Map(comment), goneTasks: new Map(goneTasks), goneComments: new Map(goneComments) };
  }

  /** Applies the changes still to send over what the server said. */
  rebuild(): void {
    this.data = this.server;
    this.gone = { goneTasks: new Map(), goneComments: new Map() };
    const changes = [...queue.landed, ...queue.items];
    if (changes.length === 0) return;
    const state = this.state();
    for (const { change } of changes) effect(state, change);
    this.data = { ...this.data, task: state.task, comment: state.comment };
    this.gone = state;
  }

  /** Shows a project as a list, a board... until the server answers again: it keeps that choice. */
  showAs(id: string, view_style: Objects["project"]["view_style"]): void {
    const project = this.server.project.get(id);
    if (!project) return;
    this.restyled.push(project);
    this.server.project.set(id, { ...project, view_style });
  }

  /** Keeps who is signed in; the copy of someone else is erased. */
  async setMe(me: Me): Promise<void> {
    await this.load();
    if (this.meta && this.meta.userId !== me.id) await this.clear();
    this.me = me;
    await writeMe(me).catch(() => undefined);
  }

  /** Keeps what a saved filter found, to show it without the network. */
  async keepResult(query: string, groups: FilterResult["groups"], now = Date.now()): Promise<void> {
    const queries = new Set([...this.data.filter.values()].map((f) => f.query));
    if (!queries.has(query)) return;
    const gone = [...this.results.keys()].filter((known) => !queries.has(known));
    for (const known of gone) this.results.delete(known);
    const found = { query, at: now, groups };
    this.results.set(query, found);
    await writeResult(found, gone).catch(() => undefined);
  }

  /** Applies an answer of GET /api/v1/sync (docs/api.md) and returns the kinds that changed. */
  async apply(found: Sync, userId: string, now = Date.now()): Promise<Set<Kind>> {
    const changed = new Set<Kind>();
    for (const project of this.restyled.splice(0).reverse()) this.server.project.set(project.id, project);
    const saved: Changes = { replace: found.full, put: [], remove: [] };
    const drop = (kind: Kind, id: string) => {
      const gone = this.server[kind].get(id);
      if (!gone) return;
      this.server[kind].delete(id);
      saved.remove.push([kind, id]);
      changed.add(kind);
      if (kind === "project") {
        for (const child of ["section", "task", "comment"] as const) {
          for (const other of [...this.server[child].values()]) if (other.project_id === id) drop(child, other.id);
        }
      } else if (kind === "task") {
        for (const comment of [...this.server.comment.values()]) if (comment.task_id === id) drop("comment", comment.id);
      } else if (kind === "label") {
        const { name } = gone as Objects["label"];
        for (const task of this.server.task.values()) {
          if (task.labels.includes(name)) put("task", { ...task, labels: task.labels.filter((l) => l !== name) });
        }
      }
    };
    const put = <K extends Kind>(kind: K, object: Objects[K]) => {
      const known = same(this.server[kind].get(object.id), object);
      if (!known) {
        this.server[kind].set(object.id, object as never);
        changed.add(kind);
      }
      if (!known || found.full) saved.put.push([kind, object]);
    };
    const lists = { project: found.projects, section: found.sections, label: found.labels, filter: found.filters, task: found.tasks, comment: found.comments };
    if (found.full) {
      for (const kind of KINDS) {
        const ids = new Set(lists[kind].map((o) => o.id));
        for (const id of [...this.server[kind].keys()]) if (!ids.has(id)) drop(kind, id);
      }
    }
    for (const { type, id } of found.deleted) if ((KINDS as readonly string[]).includes(type)) drop(type as Kind, id);
    for (const kind of KINDS) for (const object of lists[kind]) put(kind, object as never);
    this.meta = { userId, cursor: found.cursor, fullAt: found.full ? now : (this.meta?.fullAt ?? now), syncedAt: now };
    queue.landed = [];
    this.rebuild();
    await writeCopy(this.meta, saved).catch(() => undefined); // no room left: kept in memory
    return changed;
  }

  async clear(): Promise<void> {
    this.erased++;
    this.server = empty();
    this.restyled = [];
    queue.items = queue.waiting = queue.landed = [];
    this.rebuild();
    this.meta = null;
    this.me = null;
    this.results.clear();
    await clearDevice();
    queue.clear();
  }
}

export const copy = new DeviceCopy();
