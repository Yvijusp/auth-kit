import { eq } from "drizzle-orm";
import type { PgAsyncDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { normalizeEmail } from "./access.js";
import { invite, user } from "./schema.js";

export type InviteDatabase = Pick<PgAsyncDatabase<PgQueryResultHKT, any>, "select">;

export async function isEmailInvited(db: InviteDatabase, email: string): Promise<boolean> {
  const normalised = normalizeEmail(email);
  if (normalised === "") {
    return false;
  }

  const [row] = await db.select({ email: invite.email }).from(invite).where(eq(invite.email, normalised));
  return row !== undefined;
}

export async function findUserEmail(
  db: InviteDatabase,
  userId: string
): Promise<{ email: string; emailVerified: boolean } | null> {
  const [row] = await db
    .select({ email: user.email, emailVerified: user.emailVerified })
    .from(user)
    .where(eq(user.id, userId));
  return row ?? null;
}
