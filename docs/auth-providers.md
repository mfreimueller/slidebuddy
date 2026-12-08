# Sign-in providers

Teachers sign in through providers. The core never knows how someone proved who they are; it only receives a
`VerifiedIdentity` and decides whether that identity belongs to a teacher. Today only the e-mail link ships. OIDC
(Entra, Google, Keycloak), SAML (university single sign-on) or LDAP is one new file plus configuration.
Design background: `docs/spec-ownership-public-auth.md` section 2.

## How it works

```
provider (proves identity)  ->  resolveTeacher (who is this? may they in?)  ->  session (bearer token)
backend/src/auth/providers/*.ts   backend/src/auth/identity.ts                  backend/src/lib/teacher_auth.ts
```

- `backend/src/auth/types.ts` defines `VerifiedIdentity { provider, subject, email, emailVerified, displayName }` and
  three provider kinds (`kind` is what `GET /api/teacher/auth/providers` reports and what the login page renders from):
  - `EmailLinkProvider` (`kind: 'email-link'`; `request`, `verify`): the person gets a one-time token by mail.
  - `RedirectProvider` (`kind: 'redirect'`; `start`, `callback`): the browser goes to an external identity provider
    and comes back (OIDC, SAML).
  - `PasswordProvider` (`kind: 'password'`; `verify(username, password)`): the server checks a username and password
    itself (LDAP). It throws `AppError` 401 `INVALID_CREDENTIALS` on a mismatch.
- `backend/src/auth/registry.ts` lists the available providers (`FACTORIES`) and enables those named in
  `AUTH_PROVIDERS`. An unknown id, a bad policy or an empty list stops the server at startup.
- `backend/src/auth/identity.ts` (`resolveTeacher`) looks up `teacher_identities` by `(provider, subject)`:
  1. Found: that teacher signs in.
  2. Not found, `emailVerified` and a teacher with that e-mail exists: the identity is linked to them.
  3. Otherwise the provisioning policy decides: `existing-only` (default) answers 403 `NOT_REGISTERED`;
     `auto-create` creates the teacher if the e-mail's domain is in the allow-list.
  An address the provider did not verify (`emailVerified: false`) never links or creates an account.
- `backend/src/routes/teacher_auth.ts` exposes, below `/api/teacher`:

  | Method and path | Kind | Notes |
  |---|---|---|
  | `GET /auth/providers` | all | `[{ id, label, kind }]` of the enabled providers |
  | `POST /auth/:provider/request`, `/auth/:provider/verify` | email-link | `/auth/request-link` and `/auth/verify` stay as aliases (CLI, mails already sent) |
  | `GET /auth/:provider/start`, `/auth/:provider/callback` | redirect | browser navigations, not fetches |
  | `POST /auth/:provider/login` | password | `{ username, password }`; rate limited, 401 `INVALID_CREDENTIALS`, 403 `NOT_REGISTERED`, 429 `RATE_LIMITED` |

  An unknown provider id, or a route of the wrong kind, answers 404 `NOT_FOUND`.
- Teacher sessions are **bearer tokens**, not cookies. Every successful path ends in `createSession` and answers
  `{ token, expiresAt, teacher }`; the teacher app stores the token and sends it as `Authorization: Bearer`. Providers
  never touch sessions.

### Redirect flow

1. The login page offers one button per redirect provider. It is a plain link (full page load) to
   `/api/teacher/auth/<id>/start`.
2. `start` generates a random `state`, calls `provider.start({ state, redirectUri })`, stores `state` (plus the
   provider's `stash`, for example a nonce and PKCE verifier) in a 10 minute httpOnly cookie
   (`slidebuddy_flow_<id>`, path `/api/teacher/auth`, `Secure` when `PUBLIC_TEACHER_URL` is https) and redirects to the IdP.
   The cookie is `SameSite=Lax` because the IdP sends the browser back with a cross-site navigation. A SAML POST
   binding is a cross-site POST, which Lax does not send: for that case use the redirect binding, or change
   `setFlowCookie` in `backend/src/auth/cookies.ts` to `SameSite=None; Secure`.
3. `callback` reads and clears the cookie (one use), compares `state` in constant time (otherwise plain 400
   `STATE_MISMATCH`, no redirect), calls `provider.callback(c, { redirectUri, stash })` and `resolveTeacher`.
4. On success it issues a normal one-time **login token** (the same table and 15 minute lifetime as the mail link) and
   redirects to `<PUBLIC_TEACHER_URL>/auth/verify?token=...`. The teacher app's existing verify page trades it for the
   session, so the session token never appears in a URL.
5. On failure it redirects to `<PUBLIC_TEACHER_URL>/login?error=<CODE>`: the `AppError` code (for example
   `NOT_REGISTERED`), or `LOGIN_FAILED` for anything unexpected. The login page shows a translated message.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `AUTH_PROVIDERS` | `email` | Comma list of enabled provider ids, for example `email,entra`. Order is not significant. |
| `AUTH_<ID>_POLICY` | `existing-only` | `existing-only`: only teachers an administrator added (`npm run teacher:add`) can sign in. `auto-create`: the first sign-in creates the teacher. |
| `AUTH_<ID>_ALLOWED_EMAIL_DOMAINS` | empty | Comma list, required for `auto-create`, for example `uni.example,staff.uni.example`. |
| `PUBLIC_TEACHER_URL` | `http://localhost:5174` | Where the callback sends the browser (`/auth/verify`, `/login`) and where mail links point. |
| `PUBLIC_API_URL` | origin of `PUBLIC_TEACHER_URL` | Origin the browser uses for the API. Only needed when the API is on another origin than the teacher app. |

`<ID>` is the upper-case provider id with every character other than A-Z and 0-9 replaced by `_`
(`entra` becomes `AUTH_ENTRA_POLICY`). Provider-specific settings (issuer, client id and secret, LDAP URL, ...) are
your own env vars, read in the provider file.

The redirect URI to register at the identity provider is fixed:

```
<origin of PUBLIC_API_URL, default origin of PUBLIC_TEACHER_URL>/api/teacher/auth/<id>/callback
```

For example `https://slides.example/api/teacher/auth/entra/callback`. It is never taken from the request.

`auto-create` gives every person from those domains teacher access, including the ability to create decks and
courses. Use it only when the identity provider already restricts who can authenticate (staff only, not students).
Linking to an existing teacher by verified e-mail works under both policies.

Create a teacher by hand (also the only way in under `existing-only`):

```bash
cd backend && npm run teacher:add -- you@school.example "Your Name"
```

## Adding an OIDC provider

1. Create `backend/src/auth/providers/oidc_<name>.ts` exporting a `RedirectProvider`, for example `id: 'entra'`,
   `label: 'University login'`. The label is what the button shows ("Anmelden mit University login").
   - `start({ state, redirectUri })`: generate `nonce` and a PKCE verifier, build the authorization URL
     (`response_type=code`, `scope=openid email profile`, `state`, `nonce`, `code_challenge`, `redirect_uri`) and
     return `{ url, stash: JSON.stringify({ nonce, verifier }) }`.
   - `callback(c, { redirectUri, stash })`: exchange `code` at the token endpoint (with the PKCE verifier), validate the
     ID token, and return `{ provider: 'entra', subject: claims.sub, email: claims.email, emailVerified: claims.email_verified === true, displayName: claims.name }`.
2. Add it to `FACTORIES` in `backend/src/auth/registry.ts`.
3. Read the issuer, client id and secret from your own env vars (add them to `backend/src/config.ts`,
   `backend/.env.example` and `docs/deployment.md`).
4. Enable it: `AUTH_PROVIDERS=email,entra`.
5. Register the redirect URI (see above) at the identity provider.
6. Choose the provisioning policy.

Do not add a dependency lightly. A maintained OIDC library (for example `jose` for ID token verification) is usually
safer than hand-rolled JWT checks.

## Adding a SAML provider

Same shape: `start` builds the AuthnRequest and returns the IdP's SSO URL (`state` becomes RelayState), `callback`
validates the signed response and returns the NameID as `subject` plus the e-mail attribute. Verify the XML signature
against the IdP certificate, the `Audience`, `Recipient`, `InResponseTo` and the validity window. Use a maintained SAML
library; never parse and trust the assertion by hand.

## Adding an LDAP provider

LDAP is a `PasswordProvider`: the login page shows a username/password form under the provider's label and posts to
`/api/teacher/auth/<id>/login`. The password reaches the server, so treat it as the most sensitive input.

1. Create `backend/src/auth/providers/ldap.ts` exporting a `PasswordProvider` (`id: 'ldap'`, `label: 'School login'`,
   `kind: 'password'`) and add it to `FACTORIES` in `backend/src/auth/registry.ts`. Enable with `AUTH_PROVIDERS=email,ldap`.
2. `verify(username, password)` has two usual shapes:
   - **Bind as the user**: build the DN from a template (`uid=<escaped username>,ou=people,dc=school,dc=example`) and
     bind with the password. Simple, needs a uniform DN layout.
   - **Search, then bind**: bind with a read-only **service account**, search for the user
     (`(&(objectClass=person)(uid=<escaped username>))`, scoped to the people subtree, size limit 2), require exactly one
     hit, then bind as that entry's DN with the password. Use this when the DN is not derivable from the username.
3. On a wrong password or unknown user throw `new AppError(401, 'INVALID_CREDENTIALS', ...)` with the **same message in
   both cases**. The route counts these failures per username (10 per 15 minutes, then 429) on top of its per-IP limit
   (10 requests per minute).
4. Return the identity:
   - `subject`: a stable, immutable attribute (`entryUUID` for OpenLDAP, `objectGUID` for Active Directory, or at least
     the DN), **not** the e-mail or a renameable login name. Include the directory in it if you ever use two.
   - `email`: the `mail` attribute (may be null).
   - `emailVerified`: true only if the directory is authoritative for the address (users cannot edit `mail`
     themselves). Otherwise leave it false: the identity then matches an existing teacher only through an earlier
     link, and `auto-create` will not apply.
   - `displayName`: `displayName` or `cn`.
5. Configure through your own env vars (URL, base DN, service account DN and password, filter) and document them in
   `backend/.env.example` and `docs/deployment.md`.

LDAP security points:

- **TLS is required**: `ldaps://` or `ldap://` with StartTLS, certificate and host name verified. Never bind over
  plain LDAP, the password would travel in clear text. Refuse to start if the URL is plain `ldap://` without StartTLS.
- **Escape filter input** (RFC 4515: `\`, `*`, `(`, `)`, NUL) and DN components (RFC 4514). A username is attacker input;
  an unescaped `*` or `)(uid=*` turns the search into an injection.
- **Reject an empty password** before binding: many servers treat a bind with a DN and an empty password as an
  anonymous bind and report success. (The route already requires a non-empty password; keep the check in the provider.)
- **Never log the password**, and no bind request or error object that contains it. Log the provider id and the outcome only.
- Set connect and operation timeouts and fail closed (an unreachable directory is an error, never a successful login).
- Keep the service account read-only, scoped to the people subtree, and its password in the env file only.

## Security checklist for a new provider

- Bind the flow to the browser: `state` is checked by the core; for OIDC also send and verify a `nonce`, and use PKCE;
  for SAML check `InResponseTo`.
- Verify the token signature against the provider's published keys, and check `iss` (issuer), `aud` (your client id),
  `exp` and `nonce`. Reject `alg: none` and unexpected algorithms.
- Never trust an unverified e-mail for account linking. Set `emailVerified` to true only when the provider says so
  (`email_verified === true`; for Entra the `email` claim is not guaranteed verified, so prefer `sub`/`oid` plus `tid`
  and a tenant restriction). Otherwise someone who can register `victim@uni.example` at a lax provider takes over
  the account.
- Use a stable `subject` (`sub`, `oid`, NameID, `entryUUID`), never the e-mail, so an address change does not change
  identity. If the provider has several tenants, include the issuer or tenant in the subject.
- Accept only the exact redirect URI registered at the provider; do not take it from the request.
- Do not log tokens, codes, assertions, ID tokens or passwords. Errors thrown from `callback()` that are not an
  `AppError` are logged by message only and shown to the user as `LOGIN_FAILED`; throw `AppError` only for messages and
  codes that are safe to show (its code ends up in the login URL).
- Keep timeouts on calls to the provider and fail closed.
- Add a test like the existing auth tests in `backend/tests/` with a fake provider (`registerProvider`) covering state
  mismatch, an unverified e-mail, and an unregistered teacher.
