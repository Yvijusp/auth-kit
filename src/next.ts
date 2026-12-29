import { toNextJsHandler } from "better-auth/next-js";
// "next/headers" without the extension does not resolve in plain Node ESM.
import { headers } from "next/headers.js";
import { getCurrentUserId, type SessionReader } from "./server.js";

export type NextAuth = SessionReader & {
  handler: (request: Request) => Promise<Response>;
};

export function createNextHelpers(auth: NextAuth) {
  const { GET, POST } = toNextJsHandler(auth);

  return {
    GET,
    POST,
    getCurrentUserId: async () => getCurrentUserId(auth, await headers())
  };
}
