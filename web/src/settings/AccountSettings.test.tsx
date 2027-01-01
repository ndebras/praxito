import "fake-indexeddb/auto";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { Me } from "../api/client";
import { copy, type Sync } from "../offline/copy";
import { queue } from "../offline/queue";
import { fakeApi, me, project } from "../test/fakeApi";
import { AccountSettings } from "./AccountSettings";

const sync = { cursor: "1", full: true, projects: [project({ id: "INBOX", is_inbox: true })], sections: [], labels: [], filters: [], tasks: [], comments: [], deleted: [] } as unknown as Sync;
const answer = (fields: object) => async (request: Request) =>
  ((await request.clone().json()) as { changes: { id: string }[] }).changes.map(({ id }) => ({ id, status: "applied", task_id: null, title: "x", notes: [], discarded: {}, message: null, ...fields }));

const assign = vi.fn();
beforeEach(async () => {
  assign.mockClear();
  vi.stubGlobal("location", { ...window.location, assign, origin: "http://localhost" });
  await copy.clear();
  await copy.setMe(me as Me);
  await copy.apply(sync, me.id);
  await queue.add({ change: { id: crypto.randomUUID(), at: new Date().toISOString(), kind: "quick_add", lines: [{ text: "Bins", indent: 0 }] } });
});

async function signOut(changes: unknown) {
  const { calls } = fakeApi({ "GET /api/v1/me": me, "POST /auth/logout": {}, "POST /api/v1/offline/changes": changes });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AccountSettings />
    </QueryClientProvider>,
  );
  await screen.findByText("octocat");
  await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
  await screen.findByRole("dialog", { name: "1 change is not sent" });
  return { left: () => calls.some((c) => c.url.endsWith("/auth/logout")) };
}

it("sends first, then signs out", async () => {
  const { left } = await signOut(answer({}));
  await userEvent.click(screen.getByRole("button", { name: "Send first" }));
  await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(left()).toBe(true);
});

it("stays when something was refused, until it is given up", async () => {
  const { left } = await signOut(answer({ status: "refused", message: "no" }));
  await userEvent.click(screen.getByRole("button", { name: "Send first" }));
  expect(await screen.findByText(/What is left was refused/)).toBeVisible();
  expect(left()).toBe(false);
  await userEvent.click(screen.getByRole("button", { name: "Sign out and lose it" }));
  await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  expect(queue.all()).toEqual([]);
});

it("keeps everything when cancelled", async () => {
  const { left } = await signOut(() => Response.json({}, { status: 500 }));
  await userEvent.click(screen.getByRole("button", { name: "Send first" }));
  expect(await screen.findByText(/the server does not answer/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(left()).toBe(false);
  expect(queue.all()).toHaveLength(1);
});
