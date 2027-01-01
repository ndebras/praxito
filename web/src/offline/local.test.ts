import { beforeAll, describe, expect, it } from "vitest";
import type { Me } from "../api/client";
import { copy, type Sync } from "./copy";
import { answerLocally } from "./local";
import fixture from "./views.fixture.json";

// What the server answered for these tasks (api/tests/test_offline_views.py).
const now = new Date(fixture.now);
const ask = (path: string) => answerLocally(new URL(`/api/v1/${path}`, "http://localhost"), now);

describe("the answers of the device", () => {
  beforeAll(async () => {
    await copy.setMe(fixture.me as Me);
    await copy.apply(fixture.sync as unknown as Sync, fixture.me.id);
  });

  it.each(Object.entries(fixture.answers))("are those of the server: %s", (path, answer) => {
    expect(ask(path)).toEqual(answer);
  });

  it.each(Object.entries(fixture.searches))("find the same tasks: %s", (words, titles) => {
    const found = ask(`search?q=${encodeURIComponent(words)}`) as { content: string }[];
    expect(found.map((t) => t.content).sort()).toEqual([...titles].sort());
  });

  it("show the last result of a saved filter, without the tasks completed since", async () => {
    const query = "@phone & today";
    const address = `views/filter?query=${encodeURIComponent(query)}`;
    expect(() => ask(address)).toThrow("no result kept");
    const [bank, late] = ["Call the bank", "Late"].map((title) => fixture.sync.tasks.find((t) => t.content === title)!);
    await copy.keepResult(query, [{ query, tasks: [{ ...bank, content: "Old title" }, late] as never }]);
    copy.data.task.delete(late.id);
    expect(ask(address)).toEqual([{ query, tasks: [bank] }]);
  });

  it("do not pretend to know the rest", () => {
    expect(() => ask("activity")).toThrow("needs the network");
    expect(() => ask("tasks/unknown")).toThrow("not on this device");
  });
});
