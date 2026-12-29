import { PGlite } from "@electric-sql/pglite";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api-postgres";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";
import * as schema from "../src/schema.js";
import { createAuth, type ProviderCredentials } from "../src/server.js";

const { invite, user, verification } = schema;

const client = new PGlite();
export const db = drizzle({ client });

export const OWNER = "owner@example.com";
export const BASE_URL = "http://localhost:3000";
export const SECRET = "Zq8vN2rT5yB7mK1pW4xC9dF6gH3jL0sAeUiOtRnY";
export const PROVIDERS = {
  google: { clientId: "google-id", clientSecret: "google-secret" },
  discord: { clientId: "discord-id", clientSecret: "discord-secret" }
};

export const build = (ownerEmail: string | undefined = OWNER, providers: ProviderCredentials = PROVIDERS) =>
  createAuth({ db, ownerEmail, providers, baseURL: BASE_URL, secret: SECRET });

export const auth = build();

export function useTestDatabase() {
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
}

export const post = (path: string, body: unknown) =>
  auth.handler(
    new Request(`${BASE_URL}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL },
      body: JSON.stringify(body)
    })
  );

export async function signInWithDiscord(email: string, verified = true) {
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
    cookie: response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .filter((value) => value?.startsWith("better-auth.session_token="))
      .join("; "),
    location: new URL(response.headers.get("location")!, BASE_URL),
    hasSessionCookie: response.headers
      .getSetCookie()
      .some((value) => value.startsWith("better-auth.session_token="))
  };
}
