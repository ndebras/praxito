import "fake-indexeddb/auto";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fakeApi, project, task } from "../test/fakeApi";
import { copy } from "./copy";
import { useLiveUpdates } from "./useLiveUpdates";

const answer = (fields: Record<string, unknown>) => ({ cursor: "1", full: false, projects: [], sections: [], labels: [], filters: [], tasks: [], comments: [], deleted: [], ...fields });

let content = "Before";
let reads = 0;
function Screen() {
  useLiveUpdates("U1", "Europe/Brussels");
  const { data } = useQuery({ queryKey: ["tasks", "x"], queryFn: () => (reads++, content) });
  return <p>{data}</p>;
}

const show = (state: string) => {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(async () => {
  await copy.clear();
  content = "Before";
  reads = 0;
});
afterEach(() => {
  show("visible");
  vi.unstubAllGlobals();
});

it("shows what changed elsewhere, and reads nothing again otherwise", async () => {
  let next = answer({ full: true, projects: [project({ id: "P" })], tasks: [task({ id: "A" })] });
  const { calls } = fakeApi({ "GET /api/v1/sync": () => next });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Screen />
    </QueryClientProvider>,
  );
  await screen.findByText("Before");
  await waitFor(() => expect(copy.meta?.cursor).toBe("1"));
  expect(new URL(calls[0].url).search).toBe("?completed=false");

  // Nothing new.
  next = answer({ cursor: "2" });
  act(() => show("visible"));
  await waitFor(() => expect(copy.meta?.cursor).toBe("2"));
  expect(new URL(calls[1].url).searchParams.get("since")).toBe("1");
  expect(reads).toBe(1);

  // Hidden, the app asks for nothing.
  act(() => show("hidden"));
  expect(calls).toHaveLength(2);

  next = answer({ cursor: "3", tasks: [task({ id: "A", content: "After" })] });
  content = "After";
  act(() => show("visible"));
  expect(await screen.findByText("After")).toBeVisible();
});
