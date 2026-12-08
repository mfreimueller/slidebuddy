import type { Context } from 'hono';

// What a provider proves. Who may actually get in is decided by resolveTeacher, never by the provider.
export interface VerifiedIdentity {
  provider: string;
  /** Stable id at the provider (OIDC sub, LDAP uid, normalised email). */
  subject: string;
  email: string | null;
  /** Only true when the provider vouches for the address; unverified addresses are never used to link accounts. */
  emailVerified: boolean;
  displayName: string | null;
}

export interface ProviderBase {
  id: string;
  label: string;
  kind: 'email-link' | 'redirect' | 'password';
}

/** Mails a one-time link; verify() turns the token into an identity. */
export interface EmailLinkProvider extends ProviderBase {
  kind: 'email-link';
  /** Must not reveal whether the address is known. */
  request(email: string): Promise<void>;
  verify(token: string): Promise<VerifiedIdentity>;
}

/** Browser goes to an external IdP and comes back (OIDC, SAML). */
export interface RedirectProvider extends ProviderBase {
  kind: 'redirect';
  start(ctx: { state: string; redirectUri: string }): Promise<{ url: string; stash?: string }>;
  callback(c: Context, ctx: { redirectUri: string; stash?: string }): Promise<VerifiedIdentity>;
}

/** Username + password checked server-side (LDAP bind). Throws AppError 401 INVALID_CREDENTIALS on a mismatch. */
export interface PasswordProvider extends ProviderBase {
  kind: 'password';
  verify(username: string, password: string): Promise<VerifiedIdentity>;
}

export type LoginProvider = EmailLinkProvider | RedirectProvider | PasswordProvider;

export type ProvisioningPolicy =
  | { provisioning: 'existing-only' }
  | { provisioning: 'auto-create'; allowedEmailDomains: string[] };
