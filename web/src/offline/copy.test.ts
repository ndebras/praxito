import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { me, project, section, task } from "../test/fakeApi";
import { copy, type Sync } from "./copy";
import { readCopy } from "./db";

const answer = (fields: Record<string, unknown>) =>
  ({ cursor: "2027-01-01T10:00:00Z", full: false, projects: [], sections: [], labels: [], filters: [], tasks: [], comments: [], deleted: [], ...fields }) as unknown as Sync;
const label = (id: string, name: string) => ({ id, name, color: "#808080" });
const comment = (id: string, fields: Record<string, unknown>) => ({ id, content: "Hi", task_id: null, project_id: null, attachments: [], ...fields });

const everything = answer({
  full: true,
  projects: [project({ id: "INBOX", is_inbox: true }), project({ id: "P" })],
  sections: [section({ id: "S", project_id: "P" })],
  labels: [label("L", "phone")],
  tasks: [task({ id: "A", labels: ["phone"] }), task({ id: "B", project_id: "P", section_id: "S" })],
  comments: [comment("C", { task_id: "B" }), comment("D", { project_id: "P" })],
});

const ids = async () => {
  const stored = await readCopy();
  return stored && Object.values(stored.objects).flatMap((list) => list.map((o) => o.id)).sort();
};

describe("the copy on the device", () => {
  beforeEach(async () => {
    await copy.clear();
    await copy.apply(everything, "U1");
  });

  it("is found again at the next launch", async () => {
    vi.resetModules();
    const { copy: next } = await import("./copy");
    await next.load();
    expect([...next.data.task.keys()]).toEqual(["A", "B"]);
    expect(next.meta).toMatchObject({ userId: "U1", cursor: "2027-01-01T10:00:00Z" });
  });

  it("is erased when someone else signs in", async () => {
    await copy.setMe({ ...me, id: "U2" });
    expect(copy.data.task.size).toBe(0);
    expect(await ids()).toBeNull();
  });

  it("applies what changed, and tells which kinds did", async () => {
    const changed = await copy.apply(answer({ cursor: "2027-01-01T10:01:00Z", tasks: [task({ id: "A", content: "New" })], projects: [project({ id: "P" })] }), "U1");
    expect([...changed]).toEqual(["task"]);
    expect((await readCopy())?.objects.task.find((t) => t.id === "A")).toMatchObject({ content: "New" });
  });

  it("removes with a project all that it held", async () => {
    await copy.apply(answer({ cursor: "2027-01-01T10:01:00Z", deleted: [{ type: "project", id: "P" }] }), "U1");
    expect(await ids()).toEqual(["A", "INBOX", "L"]);
  });

  it("takes a deleted label off its tasks", async () => {
    await copy.apply(answer({ cursor: "2027-01-01T10:01:00Z", deleted: [{ type: "label", id: "L" }] }), "U1");
    expect((await readCopy())?.objects.task.find((t) => t.id === "A")).toMatchObject({ labels: [] });
  });

  it("forgets with a full answer what is no longer there", async () => {
    await copy.apply(answer({ cursor: "2027-01-02T10:00:00Z", full: true, tasks: [task({ id: "A" })] }), "U1");
    expect(await ids()).toEqual(["A"]);
  });

  it("does not store the answer of a tab that is behind", async () => {
    await copy.apply(answer({ cursor: "2027-01-01T09:00:00Z", tasks: [task({ id: "A", content: "Old" })] }), "U1");
    expect((await readCopy())?.objects.task.find((t) => t.id === "A")).toMatchObject({ content: "Task" });
  });
});
