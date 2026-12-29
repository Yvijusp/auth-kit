# auth-kit

Reusable invite-only sign-in for TypeScript apps, built on [Better Auth](https://www.better-auth.com/).

## Status

Early work in progress, and not published to npm. So far it contains the
framework-free rules, the database tables, the two queries the sign-in check needs, the Better Auth
setup and a small Next.js helper.

| Entry              | Contents                         | Needs `drizzle-orm` | Needs `better-auth` | Needs `next` |
| ------------------ | -------------------------------- | ------------------- | ------------------- | ------------ |
| `auth-kit`         | framework-free rules             | no                  | no                  | no           |
| `auth-kit/schema`  | Postgres tables                  | yes                 | no                  | no           |
| `auth-kit/invites` | database queries                 | yes                 | no                  | no           |
| `auth-kit/server`  | `createAuth`, `getCurrentUserId` | yes                 | yes                 | no           |
| `auth-kit/next`    | `createNextHelpers`              | yes                 | yes                 | yes          |

All three are optional peer dependencies. The supported ranges are `drizzle-orm` `^1.0.0-rc.4`
(0.45 is not supported), `better-auth` `^1.7.7` and `next` `^16.0.0`.

## Install

Each [release](https://github.com/Yvijusp/auth-kit/releases) has the built package attached. Install
it from its link, along with the peer dependencies you need from the table above:

```sh
npm install https://github.com/Yvijusp/auth-kit/releases/download/v0.1.0/auth-kit-0.1.0.tgz
bun add https://github.com/Yvijusp/auth-kit/releases/download/v0.1.0/auth-kit-0.1.0.tgz
```

To update, install the link of a newer release.

## `createAuth`

Returns a [Better Auth](https://www.better-auth.com/docs) instance with invite-only Google and/or
Discord sign-in. Your database needs the [tables](#tables) below.

```ts
import { createAuth } from "auth-kit/server";

export const auth = createAuth({
  db,
  ownerEmail: process.env.OWNER_EMAIL,
  providers: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!
    }
  },
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET
});
```

auth-kit reads no environment variables; your app passes the values. Better Auth itself does: it
falls back to `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` when `secret` and `baseURL` are omitted,
and `BETTER_AUTH_SECRETS`, if set, takes precedence over `secret`. Set the base URL in production.

Configure at least one provider, and leave out the ones you don't use. A provider with an empty or
missing id or secret throws.

Mount `auth.handler` at `/api/auth` and register these callback URLs with the providers:

- `https://your-app.example.com/api/auth/callback/google`
- `https://your-app.example.com/api/auth/callback/discord`

A refused sign-in redirects to the `errorCallbackURL` you passed when starting it, with
`?error=NOT_INVITED` (without one, to Better Auth's `/api/auth/error` page). The code and message
are the same whatever the reason.

## Reading the current user

`getCurrentUserId` returns the signed-in user's id, or `null`. It throws if the session can't be
checked, for example when the database is down.

```ts
import { getCurrentUserId } from "auth-kit/server";

const userId = await getCurrentUserId(auth, request.headers);
```

It only reads: it does not extend the session, because it has no way to send back a new cookie.
Better Auth extends sessions when the browser calls `/api/auth/get-session`, for example through
`useSession` in its client. Without that, a session ends 7 days after sign-in.

## Next.js

For the App Router. Create `auth` with [`createAuth`](#createauth), then the helpers:

```ts
// lib/auth.ts
import { createNextHelpers } from "auth-kit/next";
import { createAuth } from "auth-kit/server";

export const auth = createAuth({ /* as above */ });
export const { GET, POST, getCurrentUserId } = createNextHelpers(auth);
```

```ts
// app/api/auth/[...all]/route.ts
export { GET, POST } from "@/lib/auth";
```

```ts
// in a server component, server action or route handler
const userId = await getCurrentUserId();
```

## Other frameworks

`auth.handler` takes a standard `Request` and returns a `Response`, so it mounts directly in, for
example, Hono:

```ts
app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));
```

For Node-style `req`/`res`, such as Express, use `toNodeHandler`. Mount it before any body parsing
middleware:

```ts
import { toNodeHandler } from "better-auth/node";

app.all("/api/auth/*splat", toNodeHandler(auth)); // Express 4: "/api/auth/*"
app.use(express.json());
```

On the server, use `getCurrentUserId(auth, request.headers)`; for Node's header object, convert it
first with `fromNodeHeaders` from `better-auth/node`. In the browser, use `createAuthClient` from
`better-auth/react`, `better-auth/vue`, `better-auth/svelte` or `better-auth/client`.

## `decideSignInAccess`

Decides whether a person may sign in. The email must be verified, and must belong to the owner or
to an invited person. Looking up the invite is the caller's job.

```ts
import { decideSignInAccess, normalizeEmail } from "auth-kit";

const access = decideSignInAccess(
  { email: "friend@example.com", emailVerified: true },
  { ownerEmail: "owner@example.com", isInvited: true },
); // "allowed" | "unverified_email" | "not_invited"
```

Use `normalizeEmail` when storing and looking up invites. `NOT_INVITED_ERROR` is the error code
for a refused sign-in.

## `safeCallbackPath`

Turns an untrusted "where to go after sign-in" value into a same-origin path, or `"/"`.

```ts
import { safeCallbackPath } from "auth-kit";

safeCallbackPath("/items?tab=new#top"); // "/items?tab=new#top"
safeCallbackPath("//evil.example"); // "/"
```

## Tables

`auth-kit/schema` defines Better Auth's `user`, `session`, `account` and `verification` tables, and
an `invite` table with one row per invited email. Re-export them from your app's Drizzle schema, so
`drizzle-kit` includes them in your migrations:

```ts
// db/schema.ts
export * from "auth-kit/schema";
```

Then generate and apply a migration as usual.

## Queries

Both take your app's Drizzle Postgres database (node-postgres, Neon, PGlite, ...) or a transaction.

```ts
import { findUserEmail, isEmailInvited } from "auth-kit/invites";

await isEmailInvited(db, "Friend@Example.com"); // true if that address has an invite
await findUserEmail(db, userId); // { email, emailVerified }, or null for an unknown user
```

## Inviting and revoking

There is no helper for these yet. Store invite emails normalised; the table rejects anything else.

```ts
import { normalizeEmail } from "auth-kit";
import { invite, session, user } from "auth-kit/schema";
import { eq, inArray, sql } from "drizzle-orm";

const email = normalizeEmail("Friend@Example.com");

// Invite
await db.insert(invite).values({ email }).onConflictDoNothing();

// Revoke: remove the invite first, so no new session can be created, then end the existing ones.
await db.delete(invite).where(eq(invite.email, email));
const revoked = db
  .select({ id: user.id })
  .from(user)
  .where(eq(sql`lower(trim(${user.email}))`, email));
await db.delete(session).where(inArray(session.userId, revoked));
```

Deleting the sessions is required: the invite is not checked again for an existing session.

## Development

Requires Node 22 or newer.

```sh
npm install
npm run build      # compile to dist/
npm test
npm run typecheck
```

To release, change the version with `npm version <version> --no-git-tag-version`, merge that to
`main`, then push a matching tag such as `v0.2.0`. GitHub Actions tests it, builds it and creates
the release. Don't replace the file of an existing release: apps pin its checksum in their lockfile.
