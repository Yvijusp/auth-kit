import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import type { PgAsyncDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { decideSignInAccess, NOT_INVITED_ERROR, type SignInCandidate } from "./access.js";
import { findUserEmail, isEmailInvited } from "./invites.js";
import { account, session, user, verification } from "./schema.js";

export type OAuthCredentials = {
  clientId: string;
  clientSecret: string;
};

export type ProviderCredentials = {
  google?: OAuthCredentials | undefined;
  discord?: OAuthCredentials | undefined;
};

export type CreateAuthOptions = {
  db: PgAsyncDatabase<PgQueryResultHKT, any>;
  ownerEmail: string | undefined;
  providers: ProviderCredentials;
  baseURL?: string | undefined;
  secret?: string | undefined;
};

export type SessionReader = {
  api: {
    getSession(input: {
      headers: Headers;
      query: { disableRefresh: boolean };
    }): Promise<{ user: { id: string } } | null>;
  };
};

export async function getCurrentUserId(auth: SessionReader, headers: Headers): Promise<string | null> {
  // A refresh here would extend the session in the database while the new cookie is thrown away.
  const session = await auth.api.getSession({ headers, query: { disableRefresh: true } });
  return session?.user.id ?? null;
}

export function createAuth({ db, ownerEmail, providers, baseURL, secret }: CreateAuthOptions) {
  const socialProviders = readProviders(providers);

  async function assertMayEnter(candidate: SignInCandidate | null): Promise<void> {
    if (candidate) {
      const isInvited = await isEmailInvited(db, candidate.email);
      if (decideSignInAccess(candidate, { ownerEmail, isInvited }) === "allowed") {
        return;
      }
    }
    // The same answer for every refusal, so a stranger cannot probe who is invited.
    throw APIError.from("FORBIDDEN", { code: NOT_INVITED_ERROR, message: "Sign-in is invite-only." });
  }

  return betterAuth({
    ...(baseURL === undefined ? {} : { baseURL }),
    ...(secret === undefined ? {} : { secret }),
    database: drizzleAdapter(db, { provider: "pg", schema: { user, session, account, verification } }),
    socialProviders,
    databaseHooks: {
      user: {
        create: {
          before: async (newUser) => {
            await assertMayEnter(newUser);
          }
        }
      },
      session: {
        create: {
          before: async (newSession) => {
            await assertMayEnter(await findUserEmail(db, newSession.userId));
          }
        }
      }
    }
  });
}

// Only the two credentials are copied: other provider options can override what the guards read.
function readProviders({ google, discord }: ProviderCredentials) {
  const configured: { google?: OAuthCredentials; discord?: OAuthCredentials } = {};
  if (google) {
    configured.google = readCredentials("google", google);
  }
  if (discord) {
    configured.discord = readCredentials("discord", discord);
  }
  if (!configured.google && !configured.discord) {
    throw new Error("createAuth needs at least one provider: google or discord.");
  }
  return configured;
}

function readCredentials(provider: string, { clientId, clientSecret }: OAuthCredentials): OAuthCredentials {
  if (!clientId?.trim() || !clientSecret?.trim()) {
    throw new Error(`The ${provider} provider needs both a clientId and a clientSecret.`);
  }
  return { clientId, clientSecret };
}
