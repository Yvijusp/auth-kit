# auth-kit

Reusable invite-only sign-in for TypeScript apps, built on [Better Auth](https://www.better-auth.com/).

## Status

Early work in progress: not ready to use yet, and not published to npm. So far it contains the
framework-free rules, the database tables and the two queries the sign-in check needs. There is no
Better Auth configuration or framework helper yet.

| Entry              | Contents             | Needs `drizzle-orm` |
| ------------------ | -------------------- | ------------------- |
| `auth-kit`         | framework-free rules | no                  |
| `auth-kit/schema`  | Postgres tables      | yes                 |
| `auth-kit/invites` | database queries     | yes                 |

`drizzle-orm` is an optional peer dependency. The supported range is `^1.0.0-rc.4`; 0.45 is not
supported.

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
