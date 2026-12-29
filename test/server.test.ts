import { isAPIError } from "better-auth/api";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { NOT_INVITED_ERROR } from "../src/index.js";
import * as schema from "../src/schema.js";
import { createAuth, getCurrentUserId, type ProviderCredentials } from "../src/server.js";
import {
  auth,
  BASE_URL,
  build,
  db,
  OWNER,
  post,
  PROVIDERS,
  SECRET,
  signInWithDiscord,
  useTestDatabase
} from "./helpers.js";

const { account, invite, session, user } = schema;
const FROM_GOOGLE = { method: "oauth", oauth: { providerId: "google" } } as const;

useTestDatabase();

const internalAdapter = async (instance = auth) => (await instance.$context).internalAdapter;

const addUser = (id: string, email: string, emailVerified = true) =>
  db.insert(user).values({ id, name: "Test", email, emailVerified });

const addInvite = (email: string) => db.insert(invite).values({ email });

async function refusal(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason
  );
  if (!isAPIError(error)) {
    throw new Error("expected sign-in to be refused", { cause: error });
  }
  return { status: error.status, code: error.body?.code, message: error.body?.message };
}

const REFUSED = { status: "FORBIDDEN", code: NOT_INVITED_ERROR, message: "Sign-in is invite-only." };

async function rowCounts() {
  return {
    users: (await db.select().from(user)).length,
    sessions: (await db.select().from(session)).length,
    accounts: (await db.select().from(account)).length
  };
}

describe("creating a user", () => {
  const create = async (email: string, emailVerified = true, instance = auth) =>
    (await internalAdapter(instance)).createUser({ name: "Test", email, emailVerified }, FROM_GOOGLE);

  it("lets the owner in without an invite", async () => {
    const created = await create(OWNER);
    await (await internalAdapter()).createSession(created!.id);

    expect(await rowCounts()).toMatchObject({ users: 1, sessions: 1 });
  });

  it("lets an invited email in", async () => {
    await addInvite("friend@example.com");

    const created = await create("friend@example.com");
    await (await internalAdapter()).createSession(created!.id);

    expect(await rowCounts()).toMatchObject({ users: 1, sessions: 1 });
  });

  it("refuses a stranger and writes no user row", async () => {
    expect(await refusal(create("stranger@example.com"))).toEqual(REFUSED);
    expect(await rowCounts()).toMatchObject({ users: 0 });
  });

  it("refuses an unverified email even when it is invited", async () => {
    await addInvite("friend@example.com");

    expect(await refusal(create("friend@example.com", false))).toEqual(REFUSED);
    expect(await rowCounts()).toMatchObject({ users: 0 });
  });

  it("refuses the owner's email when no owner email is given", async () => {
    const ownerless = createAuth({ db, ownerEmail: undefined, providers: PROVIDERS, secret: SECRET });

    expect(await refusal(create(OWNER, true, ownerless))).toEqual(REFUSED);
    expect(await rowCounts()).toMatchObject({ users: 0 });
  });
});

describe("creating a session", () => {
  const signIn = async (userId: string) => (await internalAdapter()).createSession(userId);

  it("refuses an existing user who was never invited", async () => {
    await addUser("early", "early@example.com");

    expect(await refusal(signIn("early"))).toEqual(REFUSED);
    expect(await rowCounts()).toMatchObject({ users: 1, sessions: 0 });
  });

  it("refuses an existing user after their invite is removed", async () => {
    await addInvite("friend@example.com");
    await addUser("friend", "friend@example.com");
    await signIn("friend");

    await db.delete(invite).where(eq(invite.email, "friend@example.com"));

    expect(await refusal(signIn("friend"))).toEqual(REFUSED);
    expect(await rowCounts()).toMatchObject({ users: 1, sessions: 1 });
  });

  it("refuses an invited user whose email is unverified", async () => {
    await addInvite("friend@example.com");
    await addUser("friend", "friend@example.com", false);

    expect(await refusal(signIn("friend"))).toEqual(REFUSED);
    expect(await rowCounts()).toMatchObject({ sessions: 0 });
  });

  it("refuses a user id that does not exist", async () => {
    expect(await refusal(signIn("ghost"))).toEqual(REFUSED);
  });
});

describe("providers", () => {
  it.each([{}, { google: undefined, discord: undefined }])("requires at least one in %j", (providers) => {
    expect(() => build(OWNER, providers)).toThrow("at least one provider");
  });

  it.each([
    ["google", { clientId: "", clientSecret: "hidden-value" }],
    ["google", { clientId: "hidden-value", clientSecret: "   " }],
    ["discord", { clientId: "hidden-value" }],
    ["discord", { clientSecret: "hidden-value" }]
  ])("rejects half-configured %s without echoing values", (name, credentials) => {
    const providers = { ...PROVIDERS, [name]: credentials } as ProviderCredentials;

    expect(() => build(OWNER, providers)).toThrow(
      new Error(`The ${name} provider needs both a clientId and a clientSecret.`)
    );
  });

  it("passes on nothing but the credentials", async () => {
    const extra = { ...PROVIDERS.discord, mapProfileToUser: () => ({ emailVerified: true }) };

    const { options } = await build(OWNER, { discord: extra }).$context;

    expect(options.socialProviders).toEqual({ discord: PROVIDERS.discord });
  });
});

describe("starting sign-in", () => {
  it.each([
    ["google", "https://accounts.google.com/"],
    ["discord", "https://discord.com/"]
  ])("returns the %s redirect URL without a network call", async (provider, origin) => {
    const fetch = vi.fn(() => Promise.reject(new Error("no network in tests")));
    vi.stubGlobal("fetch", fetch);

    const response = await post("/sign-in/social", { provider, callbackURL: "/" });
    const { url } = (await response.json()) as { url: string };

    expect(response.status).toBe(200);
    expect(url.startsWith(origin)).toBe(true);
    expect(new URL(url).searchParams.get("redirect_uri")).toBe(`${BASE_URL}/api/auth/callback/${provider}`);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("the OAuth callback", () => {
  const expectRefused = ({ location, hasSessionCookie }: Awaited<ReturnType<typeof signInWithDiscord>>) => {
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("error")).toBe(NOT_INVITED_ERROR);
    expect(location.searchParams.get("error_description")).toBe(REFUSED.message);
    expect(hasSessionCookie).toBe(false);
  };

  it("redirects a stranger with the error and writes nothing", async () => {
    expectRefused(await signInWithDiscord("stranger@example.com"));
    expect(await rowCounts()).toEqual({ users: 0, sessions: 0, accounts: 0 });
  });

  it("redirects an invited but unverified email with the same error", async () => {
    await addInvite("friend@example.com");

    expectRefused(await signInWithDiscord("friend@example.com", false));
    expect(await rowCounts()).toEqual({ users: 0, sessions: 0, accounts: 0 });
  });

  it("gives an invited person a session, until the invite is removed", async () => {
    await addInvite("friend@example.com");

    const first = await signInWithDiscord("friend@example.com");

    expect(first.location.pathname).toBe("/home");
    expect(first.hasSessionCookie).toBe(true);
    expect(await rowCounts()).toEqual({ users: 1, sessions: 1, accounts: 1 });

    await db.delete(invite);

    expectRefused(await signInWithDiscord("friend@example.com"));
    expect(await rowCounts()).toEqual({ users: 1, sessions: 1, accounts: 1 });
  });
});

describe("getCurrentUserId", () => {
  async function signedIn() {
    await addInvite("friend@example.com");
    const { cookie } = await signInWithDiscord("friend@example.com");
    const [row] = await db.select({ id: user.id }).from(user);
    return { cookie, userId: row!.id };
  }

  const read = (cookie: string) => getCurrentUserId(auth, new Headers({ cookie }));

  it("returns the id of the signed-in user", async () => {
    const { cookie, userId } = await signedIn();

    expect(await read(cookie)).toBe(userId);
  });

  it("returns null without a cookie", async () => {
    await signedIn();

    expect(await getCurrentUserId(auth, new Headers())).toBeNull();
  });

  it("returns null for a tampered cookie", async () => {
    const { cookie } = await signedIn();
    const tampered = cookie.replace("session_token=", "session_token=x");

    expect(tampered).not.toBe(cookie);
    expect(await read(tampered)).toBeNull();
  });

  it("returns null once the session is deleted", async () => {
    const { cookie } = await signedIn();

    await db.delete(session);

    expect(await read(cookie)).toBeNull();
  });

  it("does not extend a session that is due for a refresh", async () => {
    const { cookie, userId } = await signedIn();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    await db.update(session).set({ expiresAt });

    expect(await read(cookie)).toBe(userId);
    expect(await db.select({ expiresAt: session.expiresAt }).from(session)).toEqual([{ expiresAt }]);
  });

  it("throws instead of reporting signed out when the database fails", async () => {
    const { cookie } = await signedIn();
    const failure = new Error("database down");
    const adapter = await internalAdapter();
    const findSession = vi.spyOn(adapter, "findSession").mockRejectedValue(failure);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(read(cookie)).rejects.toMatchObject({ status: "INTERNAL_SERVER_ERROR", cause: failure });

    findSession.mockRestore();
    log.mockRestore();
  });
});
