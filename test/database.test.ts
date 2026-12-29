import { PGlite } from "@electric-sql/pglite";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api-postgres";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { findUserEmail, isEmailInvited } from "../src/invites.js";
import * as schema from "../src/schema.js";

const { account, invite, session, user, verification } = schema;

const client = new PGlite();
const db = drizzle({ client });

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

afterAll(() => client.close());

const addUser = (id: string, email: string, emailVerified = true) =>
  db.insert(user).values({ id, name: "Test", email, emailVerified });

describe("isEmailInvited", () => {
  beforeEach(async () => {
    await db.insert(invite).values({ email: "friend@example.com" });
  });

  it("finds an invited email", async () => {
    expect(await isEmailInvited(db, "friend@example.com")).toBe(true);
  });

  it("normalises the email before looking it up", async () => {
    expect(await isEmailInvited(db, "  Friend@Example.COM ")).toBe(true);
  });

  it("refuses an email without an invite", async () => {
    expect(await isEmailInvited(db, "stranger@example.com")).toBe(false);
  });

  it.each(["", "   "])("never treats %j as invited", async (email) => {
    expect(await isEmailInvited(db, email)).toBe(false);
  });

  it("works inside a transaction", async () => {
    expect(await db.transaction((tx) => isEmailInvited(tx, "friend@example.com"))).toBe(true);
  });
});

describe("findUserEmail", () => {
  it.each([true, false])("returns the email with emailVerified %s", async (emailVerified) => {
    await addUser("u1", "friend@example.com", emailVerified);

    expect(await findUserEmail(db, "u1")).toEqual({ email: "friend@example.com", emailVerified });
  });

  it("returns null for an unknown user", async () => {
    await addUser("u1", "friend@example.com");

    expect(await findUserEmail(db, "nobody")).toBeNull();
  });
});

describe("invite table", () => {
  it.each(["Friend@example.com", " friend@example.com", "friend@example.com ", ""])("rejects %j", async (email) => {
    await expect(db.insert(invite).values({ email })).rejects.toMatchObject({
      cause: { constraint: "invite_email_normalised" }
    });
  });
});

describe("deleting a user", () => {
  it("deletes only that user's sessions and accounts", async () => {
    for (const id of ["u1", "u2"]) {
      await addUser(id, `${id}@example.com`);
      await db.insert(session).values({ id, token: id, userId: id, expiresAt: new Date(), updatedAt: new Date() });
      await db.insert(account).values({ id, accountId: id, providerId: "test", userId: id, updatedAt: new Date() });
    }

    await db.delete(user).where(eq(user.id, "u1"));

    expect(await db.select({ userId: session.userId }).from(session)).toEqual([{ userId: "u2" }]);
    expect(await db.select({ userId: account.userId }).from(account)).toEqual([{ userId: "u2" }]);
  });
});
