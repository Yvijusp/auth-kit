export const NOT_INVITED_ERROR = "NOT_INVITED";

export type SignInAccess = "allowed" | "unverified_email" | "not_invited";

export type SignInCandidate = {
  email: string;
  emailVerified: boolean;
};

export type AccessList = {
  ownerEmail: string | undefined;
  isInvited: boolean;
};

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function decideSignInAccess(candidate: SignInCandidate, list: AccessList): SignInAccess {
  // Otherwise anyone could claim an invited address on a provider that does not verify emails.
  if (!candidate.emailVerified) {
    return "unverified_email";
  }

  const email = normalizeEmail(candidate.email);
  if (email === "") {
    return "not_invited";
  }

  const owner = list.ownerEmail === undefined ? "" : normalizeEmail(list.ownerEmail);
  if (owner !== "" && email === owner) {
    return "allowed";
  }

  return list.isInvited ? "allowed" : "not_invited";
}
