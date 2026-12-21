import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes, Providers } from "./App";
import { fakeApi, me, project } from "./test/fakeApi";

function renderAt(path: string) {
  return render(
    <Providers>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </Providers>,
  );
}

const projects = [
  project({ id: "INBOX", name: "Inbox", is_inbox: true }),
  project({ id: "HOME", name: "Home", child_order: 1 }),
  project({ id: "WORK", name: "Work", child_order: 0 }),
  project({ id: "GARDEN", name: "Garden", parent_id: "HOME" }),
];

describe("App", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("asks to sign in when there is no session", async () => {
    fakeApi({ "GET /api/v1/me": () => Response.json({ detail: "sign in first" }, { status: 401 }) });
    renderAt("/projects/HOME?x=1");
    const link = await screen.findByRole("link", { name: "Sign in with GitHub" });
    expect(link).toHaveAttribute("href", "/auth/login?next=%2Fprojects%2FHOME%3Fx%3D1");
  });

  it("reports an unreachable API", async () => {
    fakeApi({ "GET /api/v1/me": () => Response.json({}, { status: 502 }) });
    renderAt("/today");
    expect(await screen.findByRole("alert", {}, { timeout: 3000 })).toHaveTextContent("unreachable");
  });

  it("opens Today and lists projects with their sub-projects", async () => {
    fakeApi({ "GET /api/v1/me": me, "GET /api/v1/projects": projects });
    renderAt("/");
    expect(await screen.findByRole("heading", { name: "Today" })).toBeVisible();
    const nav = screen.getByRole("navigation", { name: "Main" });
    await within(nav).findByRole("link", { name: "Work" });
    const names = within(nav).getAllByRole("link").map((link) => link.textContent);
    expect(names).toEqual(["Inbox", "Today", "Upcoming", "Calendar", "Search", "Work", "Home", "Garden", "Productivity", "Activity", "Trash", "Settings"]);
  });

  it("navigates to a project", async () => {
    fakeApi({ "GET /api/v1/me": me, "GET /api/v1/projects": projects });
    renderAt("/today");
    await userEvent.click(await screen.findByRole("link", { name: "Garden" }));
    expect(await screen.findByRole("heading", { name: "Garden" })).toBeVisible();
    await userEvent.click(screen.getByRole("link", { name: "Inbox" }));
    expect(await screen.findByRole("heading", { name: "Inbox" })).toBeVisible();
  });

  it("shows an unknown project as not found", async () => {
    fakeApi({ "GET /api/v1/me": me, "GET /api/v1/projects": projects });
    renderAt("/projects/NOPE");
    expect(await screen.findByRole("heading", { name: "Project not found" })).toBeVisible();
  });

  it("signs out with the CSRF token", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, origin: "http://localhost" });
    const { calls } = fakeApi({
      "GET /api/v1/me": me,
      "GET /api/v1/projects": projects,
      "POST /auth/logout": { signed_out: true },
    });
    renderAt("/today");
    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
    const logout = calls.find((c) => c.url.endsWith("/auth/logout"));
    expect(logout?.headers.get("X-CSRF-Token")).toBe("csrf-1");
  });
});
