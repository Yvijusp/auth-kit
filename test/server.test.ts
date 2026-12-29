import { PGlite } from "@electric-sql/pglite";
import { isAPIError } from "better-auth/api";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api-postgres";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NOT_INVITED_ERROR } from "../src/index.js";
import * as schema from "../src/schema.js";
import { createAuth, type ProviderCredentials } from "../src/server.js";

const { account, invite, session, user, verification } = schema;

const client = new PGlite();
const db = drizzle({ client });

const OWNER = "owner@example.com";
const BASE_URL = "http://localhost:3000";
const SECRET = "Zq8vN2rT5yB7mK1pW4xC9dF6gH3jL0sAeUiOtRnY";
const FROM_GOOGLE = { method: "oauth", oauth: { providerId: "google" } } as const;
const PROVIDERS = {
  google: { clientId: "google-id", clientSecret: "google-secret" },
  discord: { clientId: "discord-id", clientSecret: "discord-secret" }
};

const build = (ownerEmail: string | undefined = OWNER, providers: ProviderCredentials = PROVIDERS) =>
  createAuth({ db, ownerEmail, providers, baseURL: BASE_URL, secret: SECRET });

const auth = build();

beforeAll(async () => {
  const statements = await generateMigration(await generateDrizzleJson({}), await generateDrizzleJson(schema));
  for (const statement of statements) {
    await client.exec(statement);
  }
});

beforeEach(async () => {
  await db.delete(user);
  await db.delete(invite);
  await db.delete(verification);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(() => client.close());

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

const post = (path: string, body: unknown) =>
  auth.handler(
    new Request(`${BASE_URL}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL },
      body: JSON.stringify(body)
    })
  );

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
  async function signInWithDiscord(email: string, verified = true) {
    vi.stubGlobal("fetch", async (input: string | URL | Request) => {
      const url = decodeURIComponent(input instanceof Request ? input.url : String(input));
      if (url === "https://discord.com/api/oauth2/token") {
        return Response.json({ access_token: "token", token_type: "Bearer" });
      }
      if (url === "https://discord.com/api/users/@me") {
        return Response.json({ id: "100000000000000000", username: "test", discriminator: "0", avatar: null, email, verified });
      }
      throw new Error(`unexpected request to ${url}`);
    });

    const started = await post("/sign-in/social", {
      provider: "discord",
      callbackURL: "/home",
      errorCallbackURL: "/sign-in"
    });
    const { url } = (await started.json()) as { url: string };
    const state = new URL(url).searchParams.get("state")!;
    const cookie = started.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");

    const response = await auth.handler(
      new Request(`${BASE_URL}/api/auth/callback/discord?code=code&state=${encodeURIComponent(state)}`, {
        headers: { cookie }
      })
    );
    return {
      location: new URL(response.headers.get("location")!, BASE_URL),
      hasSessionCookie: response.headers
        .getSetCookie()
        .some((value) => value.startsWith("better-auth.session_token="))
    };
  }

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
