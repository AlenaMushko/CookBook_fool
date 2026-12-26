# Spec: Google sign-in
Spec ID: google-sign-in
Created: 2026-12-24
Status: approved
Supersedes: none

> Size: 22 criteria, above the usual 12. It is one flow across the backend and the frontend with one set of account rules, so it is
> kept as one feature unless the owner asks to split it.

## Problem and user

A visitor can enter the app only with an email and a password. Registration asks for five fields
(`fe/src/features/auth/components/RegisterForm.tsx:76-163`), and every account must have a password
(`backend/prisma/schema/user.prisma:8`). A person with a Google account should be able to register or sign in without
creating another password.

Facts about the current system that shape this feature:

- Registration does not confirm the email address. The account and the session are created at once
  (`backend/src/modules/auth/services/auth.service.ts:61-83`), and the user model has no "email confirmed" field
  (`backend/prisma/schema/user.prisma:1-21`).
- Accounts cannot be blocked or deleted: there is no such field in the model and no such action in
  `backend/src/modules/user`.
- Password sign-in compares against a stored hash (`auth.service.ts:98-101`). `bcryptjs` returns an error when the hash is
  missing (`backend/node_modules/bcryptjs/index.js:246-253`), so an account without a password would get a server error.
- Password recovery does not read the old password (`auth.service.ts:143-153`, `:278-281`), so it can already set a first one.

## Goals / Non-goals

Goals:

- G1: a person can register and sign in with Google from the login page and the registration page.
- G2: one email address has one account, whichever way the person signs in.
- G3: a session started through Google behaves like a session started with a password.
- G4: cancelling or failing at Google leaves the person on the login page with a message that explains what happened.
- G5: password sign-in, registration and password recovery keep working as they do today.

Non-goals:

- Other sign-in providers.
- Unlinking Google.
- Changes to the profile, including showing whether Google is linked. Known limitation: the profile form requires both names to have
  3 to 50 characters (`fe/src/features/profile/schemas/profile.schema.ts:8-15`), so a person whose name from Google is shorter or has
  no family name has to complete it before the profile can be saved.
- Confirming the email address at password registration.
- Access to Google data beyond basic identity (identifier, email, email confirmation, name).

## User stories

- **US-1**: As a visitor, I want to register with Google, so that I do not have to create a password.
- **US-2**: As a user with an account, I want to sign in with Google, so that I reach the same recipes and menus.
- **US-3**: As a user, I want to understand why Google sign-in did not finish, so that I can try again or use my password.
- **US-4**: As a user who signs in with a password, I want everything to work as before.

## Acceptance criteria

- **AC-1** (US-1, US-2) The login page and the registration page shall each show one button with the text
  "Log in with Google" in English and "Увійти через Google" in Ukrainian.
- **AC-2** (US-1) WHEN Google returns a confirmed email that no account uses and an identity that is not linked, the auth module shall
  create one account with that email, without a password and linked to that identity.
- **AC-3** (US-2) WHEN Google returns a confirmed email that belongs to an existing account without a linked Google identity, the auth
  module shall link the identity to that account without creating another one.
- **AC-23** (US-2) IF the account with the returned email has a password and no linked Google identity, THEN the auth module shall change
  nothing and start no session until the person agrees, and the app shall ask for that agreement and say that the password will be removed.
  AC-3, AC-15 and AC-16 apply to such an account after the person agrees.
- **AC-4** (US-2) WHEN Google returns an identity that is already linked, the auth module shall sign the person in to the linked
  account, even if the email at Google has changed.
- **AC-5** (US-2) IF Google returns an email that it has not confirmed and an identity that is not linked, THEN the auth module shall
  neither create an account nor link that identity.
- **AC-6** (US-1, US-2) WHEN Google sign-in succeeds, the auth module shall start a session with the same cookies, lifetimes, refresh
  and logout behaviour as password sign-in on that device.
- **AC-7** (US-1, US-2) WHEN Google sign-in succeeds, the app shall open the same-origin `redirect` path given to the login page, or
  `/recipes` if there is none.
- **AC-8** (US-3) IF the person cancels at Google, THEN the login page shall show a message in the interface language that sign-in was
  cancelled.
- **AC-9** (US-3) IF Google sign-in fails for a reason that has no message of its own, THEN the login page shall show a message in the interface language that
  it did not finish and that the person can try again or use a password.
- **AC-10** (US-2) IF a response from Google does not belong to a sign-in attempt started in the same browser within the last
  10 minutes, or was already used, THEN the auth module shall reject it without creating an account, a link or a session.
- **AC-11** (US-4) IF someone tries to sign in with a password to an account that has none, THEN the auth module shall answer with
  the same status 401 and error as for a wrong password.
- **AC-12** (US-4) WHILE an account has never been linked to Google, the auth module shall keep the current results of password
  sign-in, registration and password recovery for it.
- **AC-13** (US-3) WHEN the person returns from Google with the browser's Back button, the page they started from shall let the Google
  button be pressed again.
- **AC-14** (US-3) WHEN the login page is reloaded after it has shown a Google failure or cancellation message, the login page shall not
  show that message again.
- **AC-15** (US-2) WHEN the auth module links a Google identity to an account that has a password, the auth module shall revoke the
  earlier access to that account by removing its password, ending all its earlier sessions on every device and cancelling its
  outstanding reset links.
- **AC-16** (US-2) WHEN a Google sign-in has removed a password, the app shall show a message in the interface language that the
  password was removed and that a new one can be set through password recovery.
- **AC-17** (US-4) WHEN password recovery is completed for an account without a password, the auth module shall set the new password
  and keep the Google link.
- **AC-18** (US-1) WHEN the auth module creates an account from Google, the auth module shall store the given name (or, if there is none,
  the part of the email before `@`) as the first name and the family name, if there is one, as the last name, each cut to 50 characters
  with no minimum of 3.
- **AC-19** (US-2) IF the account with the returned email is already linked to a different Google identity, THEN the auth module shall
  reject the sign-in without changing the account or its link.
- **AC-20** (US-3) IF Google sign-in is refused for an unconfirmed email, a different linked identity or the request limit, THEN the
  login page shall show a message in the interface language that names that reason.
- **AC-21** (US-3) IF Google credentials are missing in production, THEN the backend shall not start.
- **AC-22** (US-4) IF someone registers with the email of an account that has no password, THEN the auth module shall answer with status
  409 "email is taken".

## Edge cases

| ID | Situation | Expected behaviour | AC |
|---|---|---|---|
| EC-1 | The email at Google differs only in letter case or surrounding spaces | Treated as the same email, as today (`auth.service.ts:62`, `:87`) | AC-3 |
| EC-2 | The account was registered with a password by someone who does not own the email | The identity is linked; the earlier password, sessions and reset links stop working; the person is told | AC-15, AC-16 |
| EC-3 | Google has not confirmed the email, and no account uses it | Refused with a message about the unconfirmed email | AC-5, AC-20 |
| EC-4 | The account is already linked to a different Google identity | Refused with a message; the existing link stays | AC-19, AC-20 |
| EC-5 | Double click, or two tabs finish a first sign-in at the same time | One account and one link exist afterwards | AC-2 |
| EC-6 | An unknown person presses the button on the login page | An account is created, as from the registration page | AC-2 |
| EC-7 | An existing user presses the button on the registration page | The person is signed in to the existing account | AC-3 |
| EC-8 | A person without a password registers again with the same email and a password | Error 409 "email is taken", as today (`user.service.ts:59-68`) | AC-22 |
| EC-9 | Google does not answer, or returns an incomplete or invalid response | The failure message on the login page, not a raw server response | AC-9 |
| EC-10 | The request limit is reached while the browser is moving between the pages | The existing "too many requests" text on the login page, not raw JSON from `rate-limit.ts:6-10` | AC-20 |
| EC-11 | The person cancels after opening the login page with a `redirect` | The `redirect` is kept for the next attempt | AC-7, AC-8 |
| EC-12 | `redirect` points to another site | Ignored, as today (`fe/src/lib/safe-redirect.ts:30`) | AC-7 |
| EC-13 | Another account is signed in on this device | It is replaced on success, as today (`auth.service.ts:335-340`), and kept if the person cancels | AC-6, AC-8 |
| EC-14 | The person presses the button and returns with the browser's Back button | The button can be pressed again | AC-13 |
| EC-15 | The page with the failure message is reloaded | The message is not shown a second time | AC-14 |
| EC-16 | The name from Google is missing, shorter than 3 or longer than 50 characters | Cut to 50; a short name is accepted; a missing first name comes from the email, a missing last name stays empty | AC-18 |
| EC-17 | Google credentials are missing | Production does not start; local development starts and the button leads to the failure message | AC-21, AC-9 |
| EC-18 | Linking fails halfway, for example the link is saved but the password is not removed | Nothing is changed and no session starts; the failure message is shown and the next attempt links again | AC-15, AC-9 |
| EC-19 | After linking, the person sets a new password through recovery and signs in with Google again | The new password stays, because the identity is already linked | AC-4, AC-17 |

## Non-functional requirements

- **Secrets:** the Google client secret exists only in backend environment variables. It is not in the repository, in a `VITE_*`
  variable, in a response or in a log. Variable names are listed in `.env.example` without values.
- **OAuth protection:** authorization code flow with PKCE (S256). `state` and `nonce` are new for every attempt and bound to it. Before
  any value is used, the backend verifies the ID token signature, issuer, audience, expiry and `nonce`. Requested scopes are
  `openid email profile` only.
- **Attempt cookie:** the cookie that binds an attempt to the browser (AC-10) is `HttpOnly`, `SameSite=Lax`, lives 10 minutes, is used
  once and is removed when the attempt ends. `Secure` follows the same rule as the auth cookies (`auth-cookie.service.ts:17-32`). It must
  not reuse the `SameSite=Strict` options of the auth cookies: the browser would not send it on the return from Google and every sign-in
  would be rejected. For the same reason the backend cannot rely on the auth cookies while it handles that return.
- **Tests:** automated tests make 0 requests to Google and need no real Google credentials, also in CI.
- **Time limit:** the backend waits at most 10 seconds for each request to Google, then EC-9 applies.
- **Abuse:** starting and finishing Google sign-in are covered by the auth request limits (8 per minute and 20 per 15 minutes per
  address, `backend/src/common/rate-limit.ts:80-87`).
- **Accessibility:** the button works with Enter and Space, has a visible focus, and is at least 44 px high. The message is announced
  to screen readers.
- **Languages:** 100% of new interface texts exist in both `fe/public/locales/en` and `fe/public/locales/uk`.

## Dependencies and rollout

- **Google Cloud project:** the owner creates OAuth credentials for local development and for production and registers a return
  address for each. The Docker setup (`docker-compose.yml`, `nginx.conf`, API under `/api/` on `WEB_PORT`) needs its own return address
  if Google sign-in is to work there. If the consent screen stays in testing mode, only listed test users can sign in. Google may ask for a public
  privacy policy; the app has no such page today. The current Google rules were not checked for this spec.
- **Return address:** in production it must be on the Pages host under `/api`, because the auth cookies are `SameSite=Strict` and belong to
  that host (`docs/production/CI_CD_GUIDE.md:42-46`, `backend/src/modules/auth/services/auth-cookie.service.ts:40-61`).
- **Device identifier:** a session belongs to a device identifier stored in the browser (`fe/src/lib/device.ts:25-34`). It must survive the
  trip to Google and back.
- **Two releases:** a merge to `main` deploys both applications automatically, so each release is a separate merge.
  1. The database change, first and by hand (`CI_CD_GUIDE.md:66`, `:98`), then a backend that handles an account without a password
     (AC-11). No such account can be created yet.
  2. The environment variables in Render before the merge, because production does not start without them (AC-21). Then the backend
     with Google sign-in and the frontend.
- **Compatibility:** the database change must keep all existing accounts and passwords. The version before release 1 must run on the
  changed database only until the first account without a password exists: it expects every password to be present, so password sign-in
  (`auth.service.ts:86-101`) and token refresh (`:294`) would fail for such an account.
- **Way back:** hide the button and roll back to release 1, never further once an account without a password exists. The password column
  cannot become mandatory again. These people can set a password through password recovery.
- **Email delivery:** if SES is still in sandbox mode, recovery emails reach only confirmed addresses (`README.md:126-130`). This
  affects everyone who has to set a password by email.

## Verification

The project has no database, browser or component test setup today: the backend uses the Node test runner, the frontend uses Vitest for
functions. No new test framework is assumed. `integration` here means an HTTP request to the auth routes on the Node test runner, with
fake Google and fake storage. It checks cookie attributes and redirects, not how a browser treats them; the manual run covers that.

| AC | Level | Where | Precondition |
|---|---|---|---|
| AC-1 | manual | Login and registration pages, both languages | Reason: no component or browser tests in the project |
| AC-2 | unit | Backend, auth module | Fake Google, fake storage |
| AC-3 | unit | Backend, auth module | Fake Google, existing account |
| AC-4 | unit | Backend, auth module | Linked account: changed email; password set after linking (EC-19) |
| AC-5 | unit | Backend, auth module | Fake Google with an unconfirmed email |
| AC-6 | integration | Backend, auth routes; same cookies and session expectations for both ways of signing in | Fake Google, fake storage |
| AC-7 | unit | Frontend, choice of the page after sign-in | None |
| AC-8 | unit | Frontend, choice of the message; backend, cancelled response | Fake Google |
| AC-9 | unit | Frontend, choice of the message; backend, each failure from EC-9, EC-17 and EC-18 | Fake Google |
| AC-10 | integration | Backend, auth routes: foreign, expired, repeated and missing attempt; attempt cookie attributes | Fake Google, controlled clock |
| AC-11 | unit | Backend, auth module | Account without a password |
| AC-12 | unit | Backend, auth module: sign-in, registration, recovery | Account with a password |
| AC-13 | manual | Login and registration pages | Reason: browser history behaviour, no browser tests in the project |
| AC-14 | unit | Frontend, choice of the message: the reason code is dropped from the address once shown | None |
| AC-15 | unit | Backend, auth module, including a failure halfway (EC-18) | Account with a password, sessions on two devices and a reset link |
| AC-16 | unit | Frontend, choice of the message; backend, the sign-in result says a password was removed | Account with a password |
| AC-17 | unit | Backend, auth module: recovery | Account without a password |
| AC-18 | unit | Backend, auth module: long, short and missing names | Fake Google |
| AC-19 | unit | Backend, auth module | Account linked to another identity |
| AC-20 | unit | Frontend, choice of the message; backend, the three reason codes | Fake Google |
| AC-21 | unit | Backend, production configuration check | Missing variables |
| AC-22 | unit | Backend, auth module: registration | Account without a password |

Before release, one manual run with a real Google account in a real browser covers registration, linking, cancelling, refresh and logout, and the unique
rules behind EC-5 and the all-or-nothing linking of EC-18 are checked on a local database.

## Inputs and provenance

| Input | Source | Owner | Contract | Trust |
|---|---|---|---|---|
| Google identifier, email, email confirmation, name | Google | Google | OpenID Connect | Trusted only after signature, issuer, audience, expiry and nonce are verified |
| Cancellation or error code | Browser, on return from Google | Google | OAuth | Untrusted |
| Attempt identifier | Browser, on return from Google | Auth module | Internal | Untrusted until matched |
| `redirect` path | Address of the login page | Frontend | `fe/src/routes/(auth)/login.tsx:6-14` | Untrusted |
| Device identifier | Browser storage | Frontend | `backend/src/modules/auth/dto/request/base-auth.request.dto.ts:12-14` | Untrusted |
| Google credentials | Environment variables | Project owner | `.env.example` | Secret |

## Untrusted inputs

- The backend verifies the Google response itself. An email or identifier sent by the browser is never accepted as proof.
- The person is recognised by the permanent Google identifier. The email is used only for the first link.
- The email follows the existing format and the 300 character limit
  (`backend/src/modules/user/models/dto/req/base-user.req.dto.ts:24-28`). An email that does not fit is a failure (AC-9).
- The name is plain text. It is escaped in the interface and in emails like other names.
- `redirect` is checked again after the return from Google. Only a path on the app's own origin is allowed.
- Error text from Google is never shown. The page chooses a message from a fixed list of codes, because server messages are English
  only and the login form shows them as they are (`fe/src/features/auth/components/LoginForm.tsx:72-76`).
- Logged: result, reason code and account identifier. Never logged: codes, tokens, the client secret, the full return address.

## Open questions

None. Decisions of 2026-12-24. The project owner asked to approve the spec without answering the questions one by one, which was taken
as accepting the recommended option (a) for each:

1. **Q1.** Linking to an account with a password removes the password, ends all sessions and reset links, and tells the person in the
   app, not by email.
2. **Q2.** An email that Google has not confirmed, with no linked identity, is refused.
3. **Q3.** An account without a password gets the same general error at password sign-in; recovery by email sets a first password.
4. **Q4.** A name from Google is accepted and cut to 50; a missing first name comes from the email.
5. **Q5.** An account linked to another Google identity refuses the sign-in.
6. **Q6.** Without Google credentials production does not start; local development starts and the button leads to a message.

Assumptions accepted in the same way: the Google photo is not imported; no email is sent about linking; the "Продовжити з
Google" wording; sign-in from the registration page opens `/recipes`.
