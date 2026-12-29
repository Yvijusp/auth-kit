# auth-kit

Reusable invite-only sign-in for TypeScript apps, built on [Better Auth](https://www.better-auth.com/).

## Status

Early work in progress: not ready to use yet, and not published to npm. So far it contains only
the framework-free rules below. There is no database schema, Better Auth configuration or
framework helper yet.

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

## Development

Requires Node 22 or newer.

```sh
npm install
npm run build      # compile to dist/
npm test
npm run typecheck
```
