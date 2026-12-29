import { describe, expect, it } from "vitest";
import { decideSignInAccess, NOT_INVITED_ERROR, normalizeEmail } from "../src/index.js";

const verified = (email: string) => ({ email, emailVerified: true });
const owner = "owner@example.com";

describe("normalizeEmail", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail("  Owner@Example.COM ")).toBe(owner);
  });
});

describe("decideSignInAccess", () => {
  it("lets the owner in with nothing invited", () => {
    expect(decideSignInAccess(verified(owner), { ownerEmail: owner, isInvited: false })).toBe("allowed");
  });

  it("matches the owner regardless of case and spaces on either side", () => {
    expect(
      decideSignInAccess(verified("Owner@Example.com"), { ownerEmail: " OWNER@example.com ", isInvited: false })
    ).toBe("allowed");
  });

  it("lets an invited email in", () => {
    expect(decideSignInAccess(verified("friend@example.com"), { ownerEmail: owner, isInvited: true })).toBe("allowed");
  });

  it("rejects an email that is neither the owner nor invited", () => {
    expect(decideSignInAccess(verified("stranger@example.com"), { ownerEmail: owner, isInvited: false })).toBe(
      "not_invited"
    );
  });

  it("rejects an unverified email, even the owner's", () => {
    const candidate = { email: owner, emailVerified: false };
    expect(decideSignInAccess(candidate, { ownerEmail: owner, isInvited: true })).toBe("unverified_email");
  });

  it("lets nobody in as owner when the owner email is unset or blank", () => {
    expect(decideSignInAccess(verified(owner), { ownerEmail: undefined, isInvited: false })).toBe("not_invited");
    expect(decideSignInAccess(verified(owner), { ownerEmail: "  ", isInvited: false })).toBe("not_invited");
  });

  it("never matches an empty email to an empty owner", () => {
    expect(decideSignInAccess(verified(""), { ownerEmail: "", isInvited: false })).toBe("not_invited");
  });

  it("still lets invitees in when the owner email is unset", () => {
    expect(decideSignInAccess(verified("friend@example.com"), { ownerEmail: undefined, isInvited: true })).toBe(
      "allowed"
    );
  });
});

describe("NOT_INVITED_ERROR", () => {
  it("is the code sign-in pages look for", () => {
    expect(NOT_INVITED_ERROR).toBe("NOT_INVITED");
  });
});
