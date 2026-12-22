import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Providers } from "../App";
import { fakeApi, task } from "../test/fakeApi";
import type { Task } from "../api/client";
import { parentsOf, setFolded, unfoldedRows } from "./folding";
import { TaskList } from "./TaskList";
import { taskTree } from "./useTasks";

const tasks = [
  task({ id: "TRIP", content: "Trip" }),
  task({ id: "TRAIN", content: "Train", parent_id: "TRIP" }),
  task({ id: "SEAT", content: "Seat", parent_id: "TRAIN" }),
  task({ id: "HOTEL", content: "Hotel", parent_id: "TRIP" }),
  task({ id: "BREAD", content: "Bread" }),
] as Task[];
const ids = (folded: string[]) => unfoldedRows(taskTree(tasks), new Set(folded)).map((t) => t.id);

describe("folded sub-tasks", () => {
  beforeEach(() => void fakeApi({}));
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("hides everything below a folded task, and nothing else", () => {
    expect(ids([])).toHaveLength(5);
    expect(ids(["TRIP"])).toEqual(["TRIP", "BREAD"]);
    expect(ids(["TRAIN"])).toEqual(["TRIP", "TRAIN", "HOTEL", "BREAD"]);
    expect(ids(["TRIP", "TRAIN", "BREAD"])).toEqual(["TRIP", "BREAD"]);
    expect([...parentsOf(taskTree(tasks))]).toEqual(["TRIP", "TRAIN"]);
  });

  it("folds from the list, with the keyboard too, and remembers it", async () => {
    const show = () =>
      render(
        <Providers>
          <MemoryRouter>
            <TaskList label="Tasks" tasks={tasks} today="2026-12-22" />
          </MemoryRouter>
        </Providers>,
      );
    const { unmount } = show();
    expect(screen.queryByRole("button", { name: "Sub-tasks of Bread" })).toBeNull();
    const arrow = screen.getByRole("button", { name: "Sub-tasks of Trip", expanded: true });
    await userEvent.click(arrow);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(JSON.parse(localStorage.getItem("praxis.folded") ?? "")).toEqual(["TRIP"]);
    unmount();

    show();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    screen.getByRole("button", { name: "Sub-tasks of Trip", expanded: false }).focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
  });

  it("forgets the oldest ones, and copes with a damaged memory", () => {
    localStorage.setItem("praxis.folded", "{");
    for (let i = 0; i < 505; i += 1) setFolded(`T${i}`, true);
    const kept = JSON.parse(localStorage.getItem("praxis.folded") ?? "") as string[];
    expect(kept).toHaveLength(500);
    expect(kept.at(-1)).toBe("T504");
  });
});
