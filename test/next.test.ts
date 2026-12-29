import { beforeEach, describe, expect, it, vi } from "vitest";
import { createNextHelpers } from "../src/next.js";
import * as schema from "../src/schema.js";
import { auth, BASE_URL, db, signInWithDiscord, useTestDatabase } from "./helpers.js";

const request = vi.hoisted(() => ({ headers: vi.fn<() => Promise<Headers>>() }));
vi.mock("next/headers.js", () => request);

useTestDatabase();

beforeEach(() => {
  request.headers.mockReset().mockResolvedValue(new Headers());
});

describe("createNextHelpers", () => {
  it("reads the signed-in user from the current request's headers", async () => {
    const { getCurrentUserId } = createNextHelpers(auth);
    await db.insert(schema.invite).values({ email: "friend@example.com" });
    const { cookie } = await signInWithDiscord("friend@example.com");

    expect(await getCurrentUserId()).toBeNull();

    request.headers.mockResolvedValue(new Headers({ cookie }));
    const [row] = await db.select({ id: schema.user.id }).from(schema.user);

    expect(await getCurrentUserId()).toBe(row!.id);
  });

  it("lets the errors Next throws from headers() through", async () => {
    const dynamic = Object.assign(new Error("Dynamic server usage"), { digest: "DYNAMIC_SERVER_USAGE" });
    request.headers.mockRejectedValue(dynamic);

    await expect(createNextHelpers(auth).getCurrentUserId()).rejects.toBe(dynamic);
  });

  it.each(["GET", "POST"] as const)("passes %s requests to the auth handler", async (method) => {
    const response = new Response("handled");
    const handler = vi.fn(async () => response);
    const helpers = createNextHelpers({ api: auth.api, handler });
    const incoming = new Request(`${BASE_URL}/api/auth/ok`, { method });

    expect(await helpers[method](incoming)).toBe(response);
    expect(handler).toHaveBeenCalledExactlyOnceWith(incoming);
  });
});
