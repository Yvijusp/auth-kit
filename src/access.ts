// Sign-in pages receive this as the error code, e.g. /sign-in?error=NOT_INVITED.
export const NOT_INVITED_ERROR = "NOT_INVITED";

export type SignInAccess = "allowed" | "unverified_email" | "not_invited";

export type SignInCandidate = {
  email: string;
  emailVerified: boolean;
};

export type AccessList = {
  // May be unset, and then only invited people get in.
  ownerEmail: string | undefined;
  isInvited: boolean;
};

// Invites and the owner email are typed by hand, so compare and store emails in this form.
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function decideSignInAccess(candidate: SignInCandidate, list: AccessList): SignInAccess {
  // An allowlist keyed by email is only as strong as the provider's proof of the email.
  // Without this, an unverified provider account using an invited address would get in.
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
