import { describe, expect, it } from "vitest";
import type { Task } from "../api/client";
import { task } from "../test/fakeApi";
import { INDENT_PX, project, withDescendants } from "./projection";
import { taskTree } from "./useTasks";

const t = (id: string, parent_id: string | null = null) => task({ id, parent_id }) as Task;
// A, A1 (under A), A1a (under A1), B, C
const tree = taskTree([t("A"), t("A1", "A"), t("A1a", "A1"), t("B"), t("C")]);

describe("drag projection", () => {
  it("finds a task with its sub-tasks", () => {
    expect([...withDescendants(tree, "A")]).toEqual(["A", "A1", "A1a"]);
    expect([...withDescendants(tree, "B")]).toEqual(["B"]);
  });

  it("reorders at the same level", () => {
    expect(project(tree, "C", "B", 0)).toEqual({ depth: 0, parentId: null, index: 1 });
    expect(project(tree, "B", "C", 0)).toEqual({ depth: 0, parentId: null, index: 2 });
  });

  it("nests under the task above when dragged right", () => {
    expect(project(tree, "C", "C", INDENT_PX)).toEqual({ depth: 1, parentId: "B", index: 0 });
    // Never deeper than one level below the task above.
    expect(project(tree, "C", "C", 5 * INDENT_PX)).toEqual({ depth: 1, parentId: "B", index: 0 });
  });

  it("joins the siblings above at their depth", () => {
    // B dropped after A1a, one level left of A1a: a sub-task of A, after A1.
    expect(project(tree, "B", "B", INDENT_PX)).toEqual({ depth: 1, parentId: "A", index: 1 });
    expect(project(tree, "B", "B", 2 * INDENT_PX)).toEqual({ depth: 2, parentId: "A1", index: 1 });
  });

  it("takes a sub-task out when dragged left", () => {
    expect(project(tree, "A1a", "A1a", -INDENT_PX)).toEqual({ depth: 1, parentId: "A", index: 1 });
    expect(project(tree, "A1a", "A1a", -2 * INDENT_PX)).toEqual({ depth: 0, parentId: null, index: 1 });
    // A task cannot go above the depth of the task below it: A2 would lose its parent.
    const flat = taskTree([t("A"), t("A1", "A"), t("A2", "A")]);
    expect(project(flat, "A1", "A1", -INDENT_PX)).toEqual({ depth: 1, parentId: "A", index: 0 });
  });

  it("ignores unknown ids", () => {
    expect(project(tree, "X", "A", 0)).toBeNull();
  });
});
