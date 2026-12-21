import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeApi } from "../test/fakeApi";
import { ApiError, api, setCsrfToken, unwrap } from "./client";

describe("api client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setCsrfToken(null);
  });

  it("sends the CSRF token on writes only", async () => {
    const { calls } = fakeApi({ "GET /api/v1/labels": [], "POST /api/v1/labels": { id: "L" } });
    setCsrfToken("t0k");
    await unwrap(api.GET("/api/v1/labels"));
    await unwrap(api.POST("/api/v1/labels", { body: { name: "home" } }));
    expect(calls[0].headers.get("X-CSRF-Token")).toBeNull();
    expect(calls[1].headers.get("X-CSRF-Token")).toBe("t0k");
  });

  it("raises the API's error message", async () => {
    fakeApi({
      "POST /api/v1/labels": () =>
        Response.json({ error: { message: "name already used", field: "name" } }, { status: 422 }),
      "GET /api/v1/labels": () => Response.json({ detail: "sign in first" }, { status: 401 }),
      "GET /api/v1/projects": () => new Response("oops", { status: 500 }),
    });
    await expect(unwrap(api.POST("/api/v1/labels", { body: { name: "x" } }))).rejects.toBeInstanceOf(
      ApiError,
    );
    const error = await unwrap(api.POST("/api/v1/labels", { body: { name: "x" } })).catch((e) => e);
    expect(error.message).toBe("name already used");
    expect((await unwrap(api.GET("/api/v1/labels")).catch((e) => e)).message).toBe("sign in first");
    expect((await unwrap(api.GET("/api/v1/projects")).catch((e) => e)).message).toBe("Request failed (500)");
  });
});
