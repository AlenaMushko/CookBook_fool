# Plan: Google sign-in
Spec: [`spec.md`](spec.md)
Created: 2026-12-24
Status: approved
Execution: single (the groups could run in parallel, but almost all backend tasks form one chain, and nothing says that time matters more than tokens)
Architecture review of the plan: recommended (security, a schema change, and a new contract between the backend and the frontend)

## Goal
A person can register and sign in with Google from the login and registration pages. One email keeps one account, and a Google session behaves like a
password session. The work ships as two separate merges to `main`: first a backend that can handle an account without a password, then Google sign-in itself.

## Non-goals
Everything listed in the spec under "Non-goals". Also: no new dependency, no new test framework, no change to the Pages proxy, `nginx.conf` or CI.

## Releases

| | Release 1: accounts without a password | Release 2: Google sign-in |
|---|---|---|
| Tasks | T1, T2, T3 | T4, T5, T6, T7, T8, T9, T10 |
| Locked tests | rows marked R1 | rows marked R2 |
| Before the merge (owner, by hand) | Apply the T1 migration to Neon with the direct URL (`docs/production/CI_CD_GUIDE.md:98-106`) | Release 1 is live. `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` are set in Render. The return address is registered at Google |
| Visible to users | nothing | the button on both pages |
| Way back | the version before release 1, only while no account without a password exists | release 1 for Render and Pages together, which also hides the button; never further |

**No file belongs to both releases.** Release 1 is therefore exactly this list, and everything else that changes is release 2:

- `backend/prisma/schema/user.prisma`
- `backend/prisma/schema/migrations/20261224120000_google_sign_in/migration.sql`
- `backend/tsconfig.build.json`
- `backend/src/modules/auth/services/auth.service.ts`
- `backend/src/modules/auth/services/auth.service.spec.ts`
- `backend/src/modules/auth/testing/auth-test-context.spec-support.ts`
- `backend/src/modules/auth/testing/fake-prisma.spec-support.ts`
- `docs/production/CI_CD_GUIDE.md`
- documents in `specs/google-sign-in/`

Release 1 files never import a release 2 file. The whole schema change is in release 1, so release 2 needs no migration.
How this fits one run of the plan: see "Open questions", Q1.

## Requirements review
- **AC-4 and the email rules:** an email that does not fit the format is a failure, but a linked identity signs in even if its email changed. Assumption: the
  format, length and confirmation of the email are checked only when the identity is not linked yet.
- **EC-18, "nothing is changed and no session starts":** the link, the password removal and the ending of sessions and reset links are one transaction. The new session
  is saved after it. If only that last step fails, the account stays linked and the failure message is shown; the next attempt signs in. See Risks.
- **AC-8 and AC-10:** a cancellation that comes back after 10 minutes no longer belongs to a valid attempt. Assumption: AC-10 wins, and the general failure message is shown.
- **EC-10:** when the limit is reached on the return from Google, the attempt is not read, so the `redirect` is lost. When it is reached on the start, `redirect` is kept.
- **AC-21 and Docker Compose:** `docker-compose.yml:12` runs the backend with `NODE_ENV: production`. After release 2 the local Docker setup also needs the three
  Google variables, or the backend does not start. This follows from AC-21; T4 documents it.
- **Verification levels:** AC-8, AC-9, AC-16 and AC-20 are `unit` in the spec. Part of their backend checks go through HTTP on the same Node test runner. This is stricter, not weaker.
- **Google rules** (endpoints, branding, consent screen) were not checked, neither in the spec nor for this plan. T6 names the endpoints from general knowledge; the owner
  compares them with `https://accounts.google.com/.well-known/openid-configuration` before release 2.

## Decisions
| # | Topic | Options | Chosen | Trade-offs |
|---|---|---|---|---|
| D1 | Where the link is stored | a) column `users.googleSub`, unique; b) separate identity table | a | One provider and no unlinking, so one nullable column is enough. A second provider later would need a table |
| D2 | One-time attempt (AC-10) | a) row in PostgreSQL; b) only a signed cookie; c) memory | a | A cookie alone cannot prove "already used"; memory is lost on every deploy. Costs one small table, created in release 1 |
| D3 | How sign-in starts | a) browser navigation to `GET /v1/auth/google/start`; b) `POST` with `fetch`, then navigation | a | One way back for every result, and no "loading" state that could stay after Back (AC-13). A `GET` can be opened by another site, so a request with `Sec-Fetch-Site: cross-site` is refused |
| D4 | Verifying the ID token | a) installed `@nestjs/jwt` and Node `crypto`; b) `google-auth-library`; c) `jose` | a | No new dependency, the 10 second limit and offline tests are simple. We must choose the key by `kid` and require `exp` ourselves; the signature check stays in `jsonwebtoken` |
| D5 | Way back to the app | a) always `/login?google=<code>`; b) directly to the target page | a | One place chooses the message, removes the code and checks `redirect` again |
| D6 | Several tabs (EC-5) | a) one attempt cookie per attempt; b) one shared cookie | a | With one cookie the second tab would break the first |

## Constraints
- Release 1 and release 2 own different files. A release 2 task never changes a file of the release 1 list, and the other way round.
- Release 1 code and tests do not import a symbol or a file from release 2.
- The backend never sends raw JSON to the browser during the Google navigation. Every result of `start` and `callback`, also an unexpected error, is a 302 to
  `/login?google=<code>`. The controller catches everything, because `GlobalExceptionFilter` logs `request.url` (`backend/src/common/expections/global-exception.filter.ts:82-90`), which would contain the code.
- `start` and `callback` read `req.query` by hand and accept only strings. No query DTO: the global `ValidationPipe` rejects unknown parameters
  (`backend/src/main.ts:120-129`), and Google adds its own.
- Never log codes, tokens, `state`, the client secret, a Google response, a caught error object or a full address. Log only the result, the reason code and the account ID.
- Never use error text from Google. The browser gets one of the fixed codes under "Interfaces".
- Only `redirectUri`, `clientId` and `clientSecret` from the configuration are used. Nothing is derived from the `Host` header.
- `prisma` is used only in repositories. The multi-table write is an interactive `$transaction` inside the repository, as in `backend/src/modules/dish/repositories/dish.repository.ts:229`.
- Queries of the auth module use only what the fake storage supports: `findFirst`, `findUnique`, `create`, `update`, `updateMany`, `delete`, `deleteMany`; `where` with
  equality, `null`, `gt` and `lt`; `select`; interactive `$transaction`. No raw SQL.
- Current time comes from `Date`, so that tests can control it.
- Follow the existing role folders (`services/`, `repositories/`, `interfaces/`, `utils/`). Stubs and locked tests must pass lint and the type check from the start.
- Automated tests send nothing to Google and set every environment variable they need themselves, including `NODE_ENV=test` before the first import (`backend/src/logger.ts:3-14`).

## Interfaces

**Database** (NEW, T1): `User.password String?`, `User.googleSub String? @unique`, and

```prisma
model GoogleSignInAttempt {
  id           String   @id @default(uuid()) @db.Uuid
  created      DateTime @default(now())
  expiresAt    DateTime
  stateHash    String   @unique
  nonce        String
  codeVerifier String
  deviceId     String
  redirect     String?

  @@index([expiresAt])
  @@map("google-sign-in-attempts")
}
```

**HTTP** (NEW, T8; used by T9)
- `GET /v1/auth/google/start?deviceId=<string>&redirect=<path>` → 302 to Google with the attempt cookie, or 302 to the return address of the app
- `GET /v1/auth/google/callback?state=&code=` or `?state=&error=` → 302 to the return address of the app
- Return address: `<FRONTEND_URL>/login?google=<code>[&redirect=<path>]`

**Backend**
- `type GoogleReturnCode = 'success' | 'password_removed' | 'cancelled' | 'failed' | 'email_unverified' | 'identity_mismatch' | 'rate_limited'` and
  `buildGoogleReturnUrl(frontendUrl: string, code: GoogleReturnCode, redirect?: string): string`: NEW `backend/src/common/helpers/google-return-url.helper.ts`; T5, used by T5, T8
- `class GoogleSignInError extends Error { constructor(readonly reason: GoogleSignInFailure) }` with
  `type GoogleSignInFailure = 'cancelled' | 'failed' | 'email_unverified' | 'identity_mismatch'`: NEW `backend/src/modules/auth/types/google-sign-in-error.ts`; T5, used by T6, T7, T8
- NEW `backend/src/modules/auth/interfaces/google-identity-provider.interface.ts`; T5, used by T6, T7, T8:

```ts
export type GoogleIdentity = {
  sub: string;
  email: string;
  emailVerified: boolean;
  givenName?: string;
  familyName?: string;
};

export abstract class GoogleIdentityProvider {
  abstract isConfigured(): boolean;
  abstract buildAuthorizationUrl(params: {
    state: string;
    nonce: string;
    codeChallenge: string;
  }): string;
  abstract fetchIdentity(params: {
    code: string;
    codeVerifier: string;
    nonce: string;
  }): Promise<GoogleIdentity>;
}
```

- `class GoogleOidcService extends GoogleIdentityProvider { constructor(jwtService: JwtService, configService: ConfigService<Config>) }`: NEW `backend/src/modules/auth/services/google-oidc.service.ts`; T6, used by T8
- `type GoogleConfig = { clientId: string; clientSecret: string; redirectUri: string }` under the key `google` of `Config`: NEW in `backend/src/config/config.type.ts`; T4, used by T6
- `AuthService.startSession(user: User, deviceId: string): Promise<AuthSessionWithTokens>`: NEW in `backend/src/modules/auth/services/auth.service.ts`; T2, used by T7
- `class GoogleAccountRepository { constructor(prisma: PrismaService); createFromGoogle(data: { googleSub: string; email: string; firstName: string; lastName: string | null }): Promise<User | null>; linkIdentity(userId: string, googleSub: string): Promise<{ linked: boolean; passwordRemoved: boolean }> }`:
  NEW `backend/src/modules/auth/repositories/google-account.repository.ts`; T7
- `class GoogleAccountService { constructor(userRepository: UserRepository, googleAccountRepository: GoogleAccountRepository, authService: AuthService); signIn(identity: GoogleIdentity, deviceId: string): Promise<{ session: AuthSessionWithTokens; passwordRemoved: boolean }> }`:
  NEW `backend/src/modules/auth/services/google-account.service.ts`; T7, used by T8
- Test support (R1, locked): `createAuthTestContext()` starts a Nest application on a free port with the real `AuthModule`, the fake storage, a fake email service that keeps the
  sent messages, and the cookie parser, filter and pipes of `backend/src/main.ts:41,118-129`

**Frontend** (NEW `fe/src/features/auth/lib/google-sign-in.ts`; T9, used by T10)

```ts
export type GoogleReturnCode =
  | 'success' | 'password_removed' | 'cancelled' | 'failed'
  | 'email_unverified' | 'identity_mismatch' | 'rate_limited'

export type GoogleReturnOutcome =
  | { kind: 'none' }
  | { kind: 'enter'; to: string; noticeKey?: string }
  | { kind: 'message'; messageKey: string }

export function parseGoogleReturnCode(value: unknown): GoogleReturnCode | undefined
export function resolveGoogleReturn(input: {
  code?: GoogleReturnCode
  redirect?: string
  hasSession: boolean
  origin?: string
}): GoogleReturnOutcome
export function dropGoogleReturn(search: {
  google?: GoogleReturnCode
  redirect?: string
}): { redirect?: string }
export function buildGoogleStartUrl(input: {
  apiUrl: string
  deviceId: string
  redirect?: string
}): string
```

## Acceptance tests (locked)

Backend command, shortened below to `BT <file>`:
`cd backend && TS_NODE_PROJECT=tsconfig.spec.json node --require ts-node/register/transpile-only --test <file>`

| Test file | Track | Covers | Command | Stubs |
|---|---|---|---|---|
| **R1** `backend/src/modules/auth/services/auth.service.spec.ts`; support files `backend/src/modules/auth/testing/auth-test-context.spec-support.ts`, `backend/src/modules/auth/testing/fake-prisma.spec-support.ts` | backend | AC-11, AC-12, AC-17, AC-22 | `BT src/modules/auth/services/auth.service.spec.ts` | none |
| **R2** `backend/src/config/validate-production-config.spec.ts` (modify: Google variables in `ENV_KEYS` and `fillProductionEnv`, new cases) | backend | AC-21 | `BT src/config/validate-production-config.spec.ts` | none |
| **R2** `backend/src/common/rate-limit.spec.ts` | backend | AC-20 (request limit, EC-10) | `BT src/common/rate-limit.spec.ts` | none |
| **R2** `backend/src/modules/auth/services/google-oidc.service.spec.ts`; support file `backend/src/modules/auth/testing/fake-google.spec-support.ts` | backend | AC-9 (EC-9) | `BT src/modules/auth/services/google-oidc.service.spec.ts` | `GoogleOidcService`; complete declarations in `google-identity-provider.interface.ts` and `google-sign-in-error.ts` (T5) |
| **R2** `backend/src/modules/auth/services/google-account.service.spec.ts` | backend | AC-2, AC-3, AC-4, AC-5, AC-15, AC-16, AC-18, AC-19 | `BT src/modules/auth/services/google-account.service.spec.ts` | `GoogleAccountService`, `GoogleAccountRepository` |
| **R2** `backend/src/modules/auth/google-auth.controller.spec.ts` | backend | AC-6, AC-8, AC-9, AC-10, AC-16, AC-20 | `BT src/modules/auth/google-auth.controller.spec.ts` | none: before T8 the routes answer 404 instead of 302 |
| **R2** `fe/src/features/auth/lib/google-sign-in.test.ts` | ui | AC-7, AC-8, AC-9, AC-14, AC-16, AC-20 | `cd fe && npx vitest run src/features/auth/lib/google-sign-in.test.ts` | the four functions in `google-sign-in.ts` |

What the tests must contain beyond the text of the criteria:

- **`auth.service.spec.ts`:** AC-12, AC-17 and AC-22 describe behaviour that exists today. They pass from the start and guard it; only AC-11 is red. AC-17 also checks that
  `googleSub` stays and that password sign-in then works. The fake storage treats rows loosely, so that the file also passes the type check before T1.
- **`fake-prisma.spec-support.ts`:** models `user`, `accessToken`, `refreshToken`, `passwordResetToken`, `googleSignInAttempt`; the operations listed under "Constraints"; unique
  `email`, `googleSub`, `stateHash` and `tokenHash` that fail with `Prisma.PrismaClientKnownRequestError` code `P2002`; transactions that run one at a time and undo their
  writes on an error; a way to make a chosen operation fail; every operation waits one tick, so that parallel calls really mix.
- **`rate-limit.spec.ts`:** a bare Nest application with `authBurstLimit`. The ninth request to each Google path is a 302 to `/login?google=rate_limited`, with `redirect` kept on `start`.
  `sign-in` still gets the JSON body of `backend/src/common/rate-limit.ts:6-10`. Reset the counters between cases with `resetKey`, or use separate addresses.
- **`google-oidc.service.spec.ts`:** a local RSA key and a replaced `globalThis.fetch`; any other address fails the test. Rejected with reason `failed`: wrong signature, unknown `kid`, `alg` `none` and `HS256`, wrong issuer,
  audience or nonce, expired token, token without `exp`, missing `sub` or `email`, HTTP error, invalid JSON, network error, timeout. The timeout is checked through
  `AbortSignal.timeout`, which must be called with 10000 for each request. The authorization address has PKCE `S256`, `state`, `nonce` and exactly the scopes `openid email profile`.
- **`google-account.service.spec.ts`:** built with the real `UserRepository`, `AuthService` and `GoogleAccountRepository` on the fake storage. Includes EC-1, EC-3, EC-4, EC-5 (parallel first sign-ins; parallel linking), EC-16
  and EC-19. For EC-18 every write of the linking transaction fails once: the password, the sessions of both devices, the reset link and the empty `googleSub` are all still there, and the next attempt links.
- **`google-auth.controller.spec.ts`:** complete runs over HTTP with fake Google. For AC-6 the same expectations run for password and Google sign-in: cookie names, attributes, lifetimes, refresh, logout, and
  replacement of another account on the device (EC-13). AC-10: missing cookie, foreign cookie, second use with the same cookie, 10 minutes passed on the controlled clock; attempt cookie attributes and removal. Cancelling
  keeps the current session cookies and the `redirect` (EC-11). Missing configuration (EC-17), extra parameters from Google, repeated parameters and `Sec-Fetch-Site: cross-site` on `start`.
- **`google-sign-in.test.ts`:** also reads both locale files with `node:fs` (`/// <reference types="node" />`, because `fe/tsconfig.app.json:7` loads only the Vite types) and checks that every message key and the two button texts of AC-1 exist.
  An unknown code gives the general failure message. `success` without a session gives the failure message. Another origin in `redirect` leads to `/recipes`.

**Without an automated test**

| Criterion | Reason | How to check |
|---|---|---|
| AC-1 | no component or browser tests in the project | Open both pages in both languages; reach the button with Tab; use Enter and Space; measure 44 px on mobile and desktop width. The texts themselves are covered by the locked frontend test |
| AC-13 | browser history | From both pages: press the button, press Back at Google, press the button again |
| EC-5, EC-18 on a real database | the storage in tests is fake | On a local database: two parallel first sign-ins give one row; a failing statement inside the linking transaction leaves all rows unchanged |
| AC-6, AC-15, AC-16 in a real browser | tests do not show how a browser treats `SameSite` | Manual run from the spec with a real Google account: registration, linking, cancelling, refresh, logout |

## Tasks

### Release 1

### T1: Schema and migration
- **Track:** backend
- **Release:** 1
- **Depends on:** none
- **Covers:** AC-2, AC-10, AC-15 (storage); compatibility from "Dependencies and rollout"
- **Files owned:** modify `backend/prisma/schema/user.prisma`; create `backend/prisma/schema/migrations/20261224120000_google_sign_in/migration.sql`
- **Read first:** `backend/prisma/schema/user.prisma:1-65`; `backend/prisma/schema/migrations/20261020140000_auth_tokens_postgres/migration.sql:1-20`
- **Steps:**
  1. Change `User` and add `GoogleSignInAttempt` as under "Interfaces".
  2. Write the SQL by hand in the style of the existing migrations: `password` drops `NOT NULL`; add `"googleSub" TEXT`; unique index `users_googleSub_key`; table `google-sign-in-attempts` with its primary key, unique index
     `google-sign-in-attempts_stateHash_key` and index `google-sign-in-attempts_expiresAt_idx`. `TIMESTAMP(3)` and `UUID` as in the other tables.
  3. Do not touch existing rows, and do not add a statement that rewrites or deletes data.
  4. Regenerate the Prisma client. Do not run any command against a database.
- **Skills:** `engineering-paved-path:postgresql-table-design`
- **Risk:** high (production database; the password column cannot become mandatory again later)
- **Acceptance:**
  - T1.A1: the schema is valid, and the client has `googleSub`, a nullable `password` and `googleSignInAttempt`.
  - T1.A2: the migration only drops one `NOT NULL` and adds one column, one table and their indexes (read the SQL).
  - T1.A3: owner, before the merge: `npm run prisma:migrate:deploy` succeeds on a local copy with existing users, and their passwords still work.
- **Verify:** `cd backend && npm run prisma:validate`; `cd backend && npm run prisma:generate`; `cd backend && npm run typecheck`

### T2: Accounts without a password in the auth service
- **Track:** backend
- **Release:** 1
- **Depends on:** T1
- **Covers:** AC-11, AC-12, AC-17, AC-22, EC-8; prepares AC-6
- **Files owned:** modify `backend/src/modules/auth/services/auth.service.ts`; modify `backend/tsconfig.build.json`
- **Read first:** `backend/src/modules/auth/services/auth.service.ts:61-122,258-282,335-368`; `backend/tsconfig.build.json:1-10`
- **Steps:**
  1. In `signIn`, answer with the existing 401 `AUTH_INVALID_CREDENTIALS` when the account has no password, before `bcrypt.compare`.
  2. Move the code that `signUp` and `signIn` share (generate tokens, `revokeDevice`, `persistSession`, map) into the public `startSession`, and use it in both. No change in behaviour or order.
  3. Exclude `**/*.spec-support.ts` in `tsconfig.build.json`, so that test support is not built into `dist`.
- **Skills:** `engineering-paved-path:onion-architecture`
- **Risk:** normal
- **Acceptance:**
  - T2.A1: `auth.service.spec.ts` passes.
  - T2.A2: after the build, `backend/dist` contains no `spec-support` file.
- **Verify:** `cd backend && TS_NODE_PROJECT=tsconfig.spec.json node --require ts-node/register/transpile-only --test src/modules/auth/services/auth.service.spec.ts`; `cd backend && npm run typecheck`; `cd backend && npx eslint src/modules/auth/services/auth.service.ts`; `cd backend && npm run build`

### T3: Rollout guide
- **Track:** backend
- **Release:** 1
- **Depends on:** T1
- **Covers:** "Dependencies and rollout" of the spec; AC-21 (the owner knows the variables before release 2)
- **Files owned:** modify `docs/production/CI_CD_GUIDE.md`
- **Read first:** `docs/production/CI_CD_GUIDE.md:33-46,64-128`
- **Steps:**
  1. Add a section "Google sign-in" with the two releases in order: migration by hand, merge release 1, check it; Google Cloud credentials and return address, variables in Render, merge release 2, manual run.
  2. Name the three variables without values and say that they are required from release 2. The production return address is `<Pages origin>/api/v1/auth/google/callback`; explain why it must be on the Pages host.
  3. Extend "Rollback": how far back is allowed, that Pages and Render go back together, and that restoring the database is not the way to undo Google sign-in.
  4. Mention the consent screen in testing mode, the possible need for a privacy policy, and SES sandbox mode for people who set a password by email.
- **Skills:** none
- **Risk:** low
- **Acceptance:**
  - T3.A1: the section covers every point of "Dependencies and rollout" that needs an action by the owner, and contains no secret value (read it).
- **Verify:** `grep -n "GOOGLE_REDIRECT_URI" docs/production/CI_CD_GUIDE.md`

### Release 2

### T4: Google configuration and start check
- **Track:** backend
- **Release:** 2
- **Depends on:** none
- **Covers:** AC-21, EC-17 (configuration part)
- **Files owned:** modify `backend/src/config/config.type.ts`, `backend/src/config/configs.ts`, `backend/src/config/validate-production-config.ts`, `.env.example`, `README.md`
- **Read first:** `backend/src/config/validate-production-config.ts:10-37`; `backend/src/config/configs.ts:11-51`; `.env.example:29-54`; `README.md:49-57,142-151`
- **Steps:**
  1. Add `GoogleConfig` and read `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`; a missing value becomes an empty string.
  2. Add the three names to `REQUIRED_PRODUCTION_ENV`.
  3. List them without values in `.env.example`, with a comment on the return address for local development (`http://localhost:3000/v1/auth/google/callback`) and for Docker (`/api/v1/auth/google/callback` on `WEB_PORT`).
  4. In `README.md`, describe the local setup: without the variables development starts and the button leads to a message; the Docker setup runs in production mode and needs all three.
- **Skills:** `engineering-paved-path:security`
- **Risk:** normal (production does not start without the variables)
- **Acceptance:**
  - T4.A1: `validate-production-config.spec.ts` passes.
  - T4.A2: `.env.example` has the three names and no values, and no `VITE_` variable was added.
- **Verify:** `cd backend && TS_NODE_PROJECT=tsconfig.spec.json node --require ts-node/register/transpile-only --test src/config/validate-production-config.spec.ts`; `cd backend && npm run typecheck`; `cd backend && npx eslint src/config/*.ts`

### T5: Shared Google types, return address and request limits
- **Track:** backend
- **Release:** 2
- **Depends on:** none
- **Covers:** AC-20 (request limit), EC-10, the abuse limit
- **Files owned:** create `backend/src/common/helpers/google-return-url.helper.ts`; create (stubs exist) `backend/src/modules/auth/interfaces/google-identity-provider.interface.ts`, `backend/src/modules/auth/types/google-sign-in-error.ts`; modify `backend/src/common/rate-limit.ts`
- **Read first:** `backend/src/common/rate-limit.ts:1-102`; `backend/src/main.ts:58-65`; `backend/src/modules/auth/services/auth.service.ts:231-239`
- **Steps:**
  1. `buildGoogleReturnUrl`: remove a trailing slash from the frontend address, encode with `URLSearchParams`, add `redirect` only if it is given.
  2. Complete the port and the error class as under "Interfaces".
  3. Add `/v1/auth/google/start` and `/v1/auth/google/callback` to `AUTH_PATHS`.
  4. Give all limiters one `handler`. For the two Google paths it answers 302 to `rate_limited`, with `redirect` from the query if it is a string of at most 2048 characters. For all other paths it sends the current status and body unchanged.
     Take the frontend address from `configs()` when the request arrives, not when the module loads.
- **Skills:** `engineering-paved-path:onion-architecture`, `engineering-paved-path:security`
- **Risk:** normal
- **Acceptance:**
  - T5.A1: `rate-limit.spec.ts` passes.
  - T5.A2: the general limits (`apiBurstLimit`, `apiSustainedLimit`) also redirect for the two Google paths, because they use the same handler (read the code).
- **Verify:** `cd backend && TS_NODE_PROJECT=tsconfig.spec.json node --require ts-node/register/transpile-only --test src/common/rate-limit.spec.ts`; `cd backend && npm run typecheck`; `cd backend && npx eslint src/common/rate-limit.ts src/common/helpers/google-return-url.helper.ts src/modules/auth/interfaces/google-identity-provider.interface.ts src/modules/auth/types/google-sign-in-error.ts`

### T6: Google client
- **Track:** backend
- **Release:** 2
- **Depends on:** T4, T5
- **Covers:** AC-9, EC-9, EC-17; NFR "OAuth protection", "Time limit"
- **Files owned:** create (stub exists) `backend/src/modules/auth/services/google-oidc.service.ts`
- **Read first:** `backend/src/modules/auth/services/token.service.ts:12-58`; `backend/node_modules/jsonwebtoken/verify.js:110-240`; `backend/node_modules/@nestjs/jwt/dist/jwt.service.js:70-113`
- **Steps:**
  1. `isConfigured`: all three values are present.
  2. `buildAuthorizationUrl`: `https://accounts.google.com/o/oauth2/v2/auth` with `response_type=code`, `scope=openid email profile`, `state`, `nonce`, `code_challenge`, `code_challenge_method=S256`.
  3. `fetchIdentity`: exchange the code at `https://oauth2.googleapis.com/token` with a form body and the `code_verifier`; read the keys from `https://www.googleapis.com/oauth2/v3/certs`. Each request gets its own `AbortSignal.timeout(10_000)`. Do not cache the keys.
  4. Read `kid` from the token header, find the RSA key, turn it into PEM with `createPublicKey`, and call `verifyAsync` with `algorithms: ['RS256']`, `issuer` (`https://accounts.google.com` and `accounts.google.com`), `audience` and `nonce`.
     `jsonwebtoken` accepts a token without `exp` (`verify.js:185`), so require a numeric `exp` explicitly.
  5. Accept only non-empty strings for `sub` and `email`. `emailVerified` is true only for `true` or `'true'`. Names are optional strings.
  6. Turn every error into `GoogleSignInError('failed')` without the original text.
- **Skills:** `engineering-paved-path:security`, `engineering-paved-path:onion-architecture`
- **Risk:** high (a mistake here lets someone into another person's account)
- **Acceptance:**
  - T6.A1: `google-oidc.service.spec.ts` passes.
  - T6.A2: the client secret appears only in the body of the token request (read the code).
- **Verify:** `cd backend && TS_NODE_PROJECT=tsconfig.spec.json node --require ts-node/register/transpile-only --test src/modules/auth/services/google-oidc.service.spec.ts`; `cd backend && npm run typecheck`; `cd backend && npx eslint src/modules/auth/services/google-oidc.service.ts`

### T7: Account rules
- **Track:** backend
- **Release:** 2
- **Depends on:** T1, T2, T5
- **Covers:** AC-2, AC-3, AC-4, AC-5, AC-15, AC-16 (result), AC-18, AC-19; EC-1 to EC-7, EC-16, EC-18, EC-19
- **Files owned:** create (stubs exist) `backend/src/modules/auth/repositories/google-account.repository.ts`, `backend/src/modules/auth/services/google-account.service.ts`
- **Read first:** `backend/src/modules/user/repositories/user.repository.ts:19-51`; `backend/src/modules/auth/services/auth.service.ts` (`startSession`); `backend/src/modules/user/models/constants/user.constants.ts:2`; `backend/src/modules/user/models/dto/req/base-user.req.dto.ts:24-28`
- **Steps:**
  1. Order of the rules: a linked `googleSub` signs in at once. Otherwise: normalise the email (trim, lower case) and refuse a wrong format or more than 300 characters with `failed`; refuse an unconfirmed email with `email_unverified`; then look for the account by email.
  2. No account: `createFromGoogle` without a password. First name: trimmed given name, or the part of the email before `@`. Last name: trimmed family name or `null`. Cut to 50 characters without splitting a character.
  3. Account with another `googleSub`: `identity_mismatch`. Account without a link: `linkIdentity`.
  4. `linkIdentity`, in one transaction: read whether a password exists; `updateMany` with `id` and `googleSub: null`, setting `googleSub` and `password: null`; if no row changed, return `linked: false` before any deletion; delete all access tokens, refresh tokens and reset tokens of the account.
  5. Both repository methods turn `P2002` into "conflict" (`null` or `linked: false`). On a conflict the service runs the rules once more from the start; a second conflict is `failed`.
  6. Start the session with `authService.startSession` after the transaction.
- **Skills:** `engineering-paved-path:onion-architecture`, `engineering-paved-path:security`
- **Risk:** high (removes a password and sessions; decides who owns an account)
- **Acceptance:**
  - T7.A1: `google-account.service.spec.ts` passes.
  - T7.A2: the update of the account and the three deletions of the linking are inside one `$transaction` callback and use `tx` (read the code).
- **Verify:** `cd backend && TS_NODE_PROJECT=tsconfig.spec.json node --require ts-node/register/transpile-only --test src/modules/auth/services/google-account.service.spec.ts`; `cd backend && npm run typecheck`; `cd backend && npx eslint src/modules/auth/services/google-account.service.ts src/modules/auth/repositories/google-account.repository.ts`

### T8: Attempts, routes and cookies
- **Track:** backend
- **Release:** 2
- **Depends on:** T1, T2, T4, T5, T6, T7
- **Covers:** AC-6, AC-8, AC-9, AC-10, AC-16, AC-20; EC-9, EC-11, EC-13, EC-17; NFR "Attempt cookie"
- **Files owned:** create `backend/src/modules/auth/repositories/google-sign-in-attempt.repository.ts`, `backend/src/modules/auth/services/google-sign-in.service.ts`, `backend/src/modules/auth/google-auth.controller.ts`; modify `backend/src/modules/auth/services/auth-cookie.service.ts`, `backend/src/modules/auth/auth.module.ts`
- **Read first:** `backend/src/modules/auth/auth.controller.ts:30-67`; `backend/src/modules/auth/services/auth-cookie.service.ts:9-74`; `backend/src/modules/auth/auth.module.ts:17-36`; `backend/src/modules/auth/utils/token-hash.util.ts:3`
- **Steps:**
  1. Attempt repository: `create`, `deleteExpired`, and `consume(stateHash)`, which reads the row, deletes it, and returns it only if exactly one row was deleted and it has not expired.
  2. Start: refuse with `failed` if Google is not configured, `deviceId` is not a string of 1 to 100 characters, or `Sec-Fetch-Site` is `cross-site`. Keep `redirect` only if it is a string of at most 2048 characters that starts with one `/`, not with `//` or `/\`.
     Delete expired attempts, create `state`, `nonce` and `codeVerifier` from 32 random bytes each, store the hash of `state`, set the cookie and redirect to Google.
  3. Attempt cookie: name `googleAttempt_` plus the first 16 characters of the hash of `state`, value `state`; `HttpOnly`, `SameSite=Lax`, `Path=/`, 10 minutes, `Secure` as for the auth cookies. Add the methods for setting, reading and removing it to `AuthCookieService`.
  4. Callback: compare `state` with the cookie, consume the attempt, and only then look at `error` (`access_denied` is `cancelled`, everything else is `failed`) or at `code`. Remove the cookie in every case in which its name is known.
  5. On success: `fetchIdentity`, `GoogleAccountService.signIn`, `assertActiveRefreshToken` and `setAuthCookies` as in `auth.controller.ts:61-65`; then `success` or `password_removed`. On failure do not touch the auth cookies.
  6. Both answers have `Cache-Control: no-store`. Both routes have `@SkipAuth()`. Log the result, the reason code and the account ID.
  7. Register the controller, services and repositories, and bind `GoogleIdentityProvider` to `GoogleOidcService`.
- **Skills:** `engineering-paved-path:onion-architecture`, `engineering-paved-path:security`
- **Risk:** high (login protection against foreign and repeated responses)
- **Acceptance:**
  - T8.A1: `google-auth.controller.spec.ts` passes.
  - T8.A2: no log call receives a caught error, a query value or an address (read the code).
- **Verify:** `cd backend && TS_NODE_PROJECT=tsconfig.spec.json node --require ts-node/register/transpile-only --test src/modules/auth/google-auth.controller.spec.ts`; `cd backend && npm run typecheck`; `cd backend && npx eslint "src/modules/auth/**/*.ts"`; `cd backend && npm run build`

### T9: Frontend rules and texts
- **Track:** ui
- **Release:** 2
- **Depends on:** T5
- **Covers:** AC-7, AC-8, AC-9, AC-14, AC-16, AC-20 (choice of page and message); EC-10, EC-11, EC-12, EC-15; NFR "Languages"
- **Files owned:** create (stub exists) `fe/src/features/auth/lib/google-sign-in.ts`; modify `fe/src/api/apiRoutes.ts`, `fe/public/locales/en/translation.json`, `fe/public/locales/uk/translation.json`
- **Read first:** `fe/src/lib/safe-redirect.ts:9-36`; `fe/src/api/apiRoutes.ts:3-13`; `fe/public/locales/en/translation.json:297-309,389-400`; `fe/public/locales/uk/translation.json:300-312`
- **Steps:**
  1. `parseGoogleReturnCode`: known code, `failed` for any other non-empty string, `undefined` otherwise.
  2. `resolveGoogleReturn`: `success` and `password_removed` with a session give `enter` with `safeRedirectPath(redirect, origin)` or `/recipes`; without a session they give the general failure. The other codes give their message. `rate_limited` uses the existing key `error.rateLimited`.
  3. `buildGoogleStartUrl` from the new entry `ApiRoutes.auth.googleStart`; `dropGoogleReturn` removes only `google`.
  4. New texts under `auth.google` in both files:

     | Key | en | uk |
     |---|---|---|
     | `continue` | Log in with Google | Увійти через Google |
     | `or` | or | або |
     | `cancelled` | Google sign-in was cancelled. | Вхід через Google скасовано. |
     | `failed` | Google sign-in did not finish. Try again or use your password. | Не вдалося завершити вхід через Google. Спробуйте ще раз або скористайтеся паролем. |
     | `emailUnverified` | Google has not confirmed this email address, so it can't be used to sign in. Confirm it at Google or use your password. | Google не підтвердив цю адресу електронної пошти, тому увійти з нею не можна. Підтвердьте її в Google або скористайтеся паролем. |
     | `identityMismatch` | The account with this email is linked to a different Google account. Use that Google account or your password. | Акаунт із цією адресою пов'язаний з іншим акаунтом Google. Скористайтеся тим акаунтом Google або паролем. |
     | `passwordRemoved` | You are signed in with Google. The old password was removed. You can set a new one through password recovery. | Ви увійшли через Google. Попередній пароль видалено. Новий можна встановити через відновлення пароля. |
- **Skills:** `engineering-paved-path:frontend-architecture`
- **Risk:** low
- **Acceptance:**
  - T9.A1: `google-sign-in.test.ts` passes.
- **Verify:** `cd fe && npx vitest run src/features/auth/lib/google-sign-in.test.ts`; `cd fe && npm run typecheck`; `cd fe && npm run lint`

### T10: Button and login page
- **Track:** ui
- **Release:** 2
- **Depends on:** T8, T9
- **Covers:** AC-1, AC-7, AC-8, AC-9, AC-13, AC-14, AC-16, AC-20; EC-6, EC-7, EC-14, EC-15; NFR "Accessibility"
- **Files owned:** create `fe/src/features/auth/components/GoogleSignInButton.tsx`; modify `fe/src/routes/(auth)/login.tsx`, `fe/src/pages/auth/LoginPage.tsx`, `fe/src/pages/auth/RegisterPage.tsx`
- **Read first:** `fe/src/routes/(auth)/login.tsx:6-21`; `fe/src/pages/auth/LoginPage.tsx:12-33`; `fe/src/pages/auth/RegisterPage.tsx:8-29`; `fe/src/components/ui/button.tsx:63-118`; `fe/src/components/ui/alert.tsx:27-41`; `fe/src/components/ui/field.tsx:144-178`; `fe/src/lib/toast.ts:7-17`; `fe/src/lib/device.ts:25-34`; `fe/src/lib/auth-session.ts:7-14`
- **Steps:**
  1. `GoogleSignInButton({ redirect })`: the existing `Button` with `type="button"`, `variant="secondary"`, `size="lg"`, full width and `md:min-h-11`, because `lg` has no minimum height on desktop. A click calls `window.location.assign` with `buildGoogleStartUrl`, `CONFIG.API_URL` and `getDeviceId()`.
     No loading or disabled state (AC-13).
  2. Show it on both pages below the form's submit button and above the link to the other auth page, with `FieldSeparator` and the text `auth.google.or` above it. Only the login page passes `redirect`.
  3. `login.tsx`: `validateSearch` also reads `google` with `parseGoogleReturnCode`. Keep the first outcome in state with a lazy initial value, so that it stays after the address changes.
  4. `message`: replace the address with `dropGoogleReturn`, keep `redirect`, and show the text above the form in `Alert` (`error`; `info` for a cancellation). Move the focus to it (`tabIndex={-1}`), so that a screen reader reads it also when the page has just loaded.
  5. `enter`: render no form; show `noticeKey` as an `info` toast for 10 seconds, because the default of 2 seconds is too short to read; go to the page with `router.history.replace`, so that the toast stays and Back does not return to the code. Run this once, also in `StrictMode` (`fe/src/main.tsx:35`).
- **Skills:** `engineering-paved-path:frontend-architecture`, `engineering-paved-path:react-best-practices`
- **Risk:** normal
- **Acceptance:**
  - T10.A1: AC-1 and AC-13 as described under "Without an automated test".
  - T10.A2: `/login?google=cancelled&redirect=%2Fmenus` shows the message once; the address becomes `/login?redirect=%2Fmenus`; after a reload there is no message (check by hand).
  - T10.A3: the frontend builds, and the existing tests pass.
- **Verify:** `cd fe && npm run typecheck`; `cd fe && npm run lint`; `cd fe && npm test`; `cd fe && npm run build`

## Risks
- **Account takeover through a weak check of Google's response:** T6 and T8 are covered by locked negative tests; the architecture review looks at them first.
- **The migration is forgotten before release 1:** the new Prisma client reads `googleSub`, so sign-in, refresh and every authorised request would fail. T3 puts the migration before the merge.
- **The variables are missing before release 2:** the new version does not start. T3 names the step.
- **Different deploy times:** Pages and Render start from the same merge. For a few minutes the button can lead to a 404 of the old backend. Accepted; it ends by itself.
- **The session cannot be saved after linking:** the password is already removed, but the person sees the general failure message. The next Google sign-in works, and recovery sets a password. Accepted, because one transaction for both would change all token repositories.
- **A request that is already running during linking:** a password sign-in, refresh or password reset that passed its check just before the transaction can still save its result after it. The window is milliseconds and exists today for a password reset. Accepted; say so in the review.
- **Test context:** the real `AuthModule` under the Node test runner with fake storage has not been tried in this project. If it does not start, the implementer builds a small module with the same providers in the support file.
- **Request limits per address:** one Google sign-in uses two requests of the limit. Whether `trust proxy: 1` (`backend/src/main.ts:39`) gives the real visitor address behind Pages and Render was not verified. If not, all visitors share 20 requests in 15 minutes. Check this in the manual run.
- **Docker setup:** needs the Google variables after release 2 (see "Requirements review").

## Proposed extras (not planned)
- The Google logo on the button. Google's branding rules may ask for it; they were not checked.
- `prompt=select_account`, so that a person who chose the wrong Google account can pick another one after a refusal.
- A start check that `GOOGLE_REDIRECT_URI` is on the Pages host.
- Regular removal of expired sessions, as for attempts.

## Open questions

**Q1. Two merges and one run.** `run-plan` carries out all tasks in one working tree. It has no option for only a part of the plan, writes the locked tests of both releases first, and never commits. So one run ends with both releases together, and
a merge in the middle of the run would bring red release 2 tests into `main`.

- a) **Recommended and default:** one run to the end. Then commit only the files of the release 1 list on a branch from `main`, merge it, and after it is live commit the rest as release 2. This works because no file belongs to both. CI on the first pull request
  proves that release 1 is complete alone; the run itself checks only both together.
- b) Two feature folders, each with its own approved spec and plan. Release 1 is verified and live before the code of release 2 is written. Costs two approvals and two runs, and the spec has to be split.
- c) One merge for everything. Simplest, but against the approved spec: it would have to change, because the safe way back to release 1 would not exist.
