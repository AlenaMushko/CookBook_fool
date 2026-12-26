/* eslint-disable import/first */
process.env.NODE_ENV = 'test';

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import * as bcrypt from 'bcryptjs';
import { createHash } from 'crypto';

import {
  AuthTestContext,
  cookieNamed,
  createAuthTestContext,
  setCookieValues,
  TestResponse,
} from './testing/auth-test-context.spec-support';
import {
  FakeGoogle,
  GOOGLE_TEST_CONFIG,
  jsonReply,
  signToken,
  validClaims,
} from './testing/fake-google.spec-support';

const START = '/v1/auth/google/start';
const CALLBACK = '/v1/auth/google/callback';
const EMAIL = 'cook@example.com';
const PASSWORD = 'Passw0rd1';
const AUTH_COOKIES = ['accessToken', 'hasSession', 'refreshToken'];
const TEN_MINUTES = 10 * 60 * 1000;

const GOOGLE_ENV = {
  GOOGLE_CLIENT_ID: GOOGLE_TEST_CONFIG.clientId,
  GOOGLE_CLIENT_SECRET: GOOGLE_TEST_CONFIG.clientSecret,
  GOOGLE_REDIRECT_URI: GOOGLE_TEST_CONFIG.redirectUri,
};

const sha256 = (value: string, encoding: 'hex' | 'base64url') =>
  createHash('sha256').update(value).digest(encoding);

type Attempt = {
  response: TestResponse;
  state: string;
  nonce: string;
  codeChallenge: string;
  cookieName: string;
  cookies: Record<string, string>;
};

describe('Google sign-in routes', () => {
  let context: AuthTestContext;
  let google: FakeGoogle;

  beforeEach(async () => {
    google = new FakeGoogle();
    google.install();
    context = await createAuthTestContext(GOOGLE_ENV);
  });

  afterEach(async () => {
    google.restore();
    await context.close();
    // no test sends anything anywhere else
    assert.deepEqual(google.unexpected, []);
  });

  const users = () => context.prisma.rows('user');

  async function start(
    query: Record<string, string> = {},
    headers: Record<string, string> = {},
  ): Promise<Attempt> {
    const search = new URLSearchParams({ deviceId: 'device-1', ...query });
    const response = await context.request('GET', `${START}?${search}`, {
      headers,
    });
    // the browser is sent on
    assert.equal(response.status, 302);
    const url = new URL(response.location);
    // to Google
    assert.equal(url.host, 'accounts.google.com');

    const state = url.searchParams.get('state');
    const cookieName = `googleAttempt_${sha256(state, 'hex').slice(0, 16)}`;
    return {
      response,
      state,
      nonce: url.searchParams.get('nonce'),
      codeChallenge: url.searchParams.get('code_challenge'),
      cookieName,
      cookies: { [cookieName]: cookieNamed(response, cookieName)?.value },
    };
  }

  /** The return from Google, by default with the attempt's own cookie. */
  async function finish(
    attempt: Attempt,
    options: {
      claims?: Record<string, unknown>;
      query?: string;
      cookies?: Record<string, string>;
      headers?: Record<string, string>;
    } = {},
  ): Promise<TestResponse> {
    google.idToken = signToken(
      validClaims({ nonce: attempt.nonce, ...options.claims }),
      { key: google.key },
    );
    const query = options.query ?? `state=${attempt.state}&code=auth-code`;
    return await context.request('GET', `${CALLBACK}?${query}`, {
      cookies: options.cookies ?? attempt.cookies,
      headers: options.headers,
    });
  }

  async function signInWithGoogle(
    claims: Record<string, unknown> = {},
    query: Record<string, string> = {},
  ): Promise<TestResponse> {
    return await finish(await start(query), { claims });
  }

  async function signInWithPassword(
    email = EMAIL,
    deviceId = 'device-1',
  ): Promise<TestResponse> {
    return await context.request('POST', '/v1/auth/sign-in', {
      body: { email, password: PASSWORD, deviceId },
    });
  }

  async function passwordAccount(email = EMAIL) {
    return context.prisma.insert('user', {
      firstName: 'Ivan',
      email,
      password: await bcrypt.hash(PASSWORD, 4),
    });
  }

  /** The page and query of the return to the app. */
  function returned(response: TestResponse) {
    // a redirect, never a JSON body
    assert.equal(response.status, 302);
    const url = new URL(response.location);
    // to the login page of the app
    assert.equal(`${url.origin}${url.pathname}`, 'http://app.test/login');
    return Object.fromEntries(url.searchParams);
  }

  function assertNoSession(response: TestResponse): void {
    // no auth cookie is set or removed
    assert.deepEqual(
      response.cookies.filter((cookie) => AUTH_COOKIES.includes(cookie.name)),
      [],
    );
  }

  function assertNothingHappened(response: TestResponse): void {
    assertNoSession(response);
    // no account, no link and no session
    assert.equal(users().length, 0);
    assert.equal(context.prisma.rows('refreshToken').length, 0);
  }

  function assertRemoved(response: TestResponse, name: string): void {
    const cookie = cookieNamed(response, name);
    // the cookie is emptied and already expired
    assert.ok(cookie, `${name} is not removed`);
    assert.equal(cookie.value, '');
    assert.ok(
      cookie.attributes['max-age'] === '0' ||
        new Date(cookie.attributes.expires).getTime() < Date.now(),
    );
    assert.equal(cookie.attributes.path, '/');
  }

  const refresh = (cookies: Record<string, string>) =>
    context.request('POST', '/v1/auth/refresh', { cookies });

  describe('starting', () => {
    it('AC-10 binds the attempt to the browser with a 10 minute cookie', async () => {
      const attempt = await start();
      const cookie = cookieNamed(attempt.response, attempt.cookieName);

      // the cookie holds the state
      assert.equal(cookie.value, attempt.state);
      // Lax, so that it comes back from Google
      assert.equal(cookie.attributes.samesite, 'Lax');
      assert.equal(cookie.attributes.httponly, '');
      assert.equal(cookie.attributes.path, '/');
      assert.equal(cookie.attributes['max-age'], '600');
      // not Secure outside production
      assert.equal(cookie.attributes.secure, undefined);
      // the answer is not cached
      assert.equal(attempt.response.headers['cache-control'], 'no-store');
    });

    it('AC-10 marks the attempt cookie Secure as the auth cookies', async () => {
      await context.close();
      context = await createAuthTestContext({
        ...GOOGLE_ENV,
        COOKIE_SECURE: 'true',
      });

      const attempt = await start();

      // same rule as for the auth cookies
      assert.equal(
        cookieNamed(attempt.response, attempt.cookieName).attributes.secure,
        '',
      );
    });

    it('AC-10 uses a new state, nonce and verifier for every attempt', async () => {
      const first = await start();
      const second = await start();

      // nothing is reused
      assert.notEqual(first.state, second.state);
      assert.notEqual(first.nonce, second.nonce);
      assert.notEqual(first.codeChallenge, second.codeChallenge);
      // at least 32 random bytes each
      assert.ok(first.state.length >= 43);
      assert.ok(first.nonce.length >= 43);
    });

    const refused: [string, string, Record<string, string>][] = [
      ['a missing deviceId', '', {}],
      ['an empty deviceId', 'deviceId=', {}],
      ['a deviceId of 101 characters', `deviceId=${'d'.repeat(101)}`, {}],
      ['a repeated deviceId', 'deviceId=a&deviceId=b', {}],
      [
        'a request from another site',
        'deviceId=device-1',
        { 'sec-fetch-site': 'cross-site' },
      ],
    ];
    for (const [name, query, headers] of refused) {
      it(`AC-9 refuses to start with ${name}`, async () => {
        const response = await context.request('GET', `${START}?${query}`, {
          headers,
        });

        // the general failure
        assert.deepEqual(returned(response), { google: 'failed' });
        // no attempt exists
        assert.deepEqual(response.cookies, []);
        assert.equal(context.prisma.rows('googleSignInAttempt').length, 0);
      });
    }

    it('AC-9 starts with a deviceId of 100 characters from the same origin', async () => {
      await start(
        { deviceId: 'd'.repeat(100) },
        { 'sec-fetch-site': 'same-origin' },
      );

      // the boundary value is accepted
      assert.equal(context.prisma.rows('googleSignInAttempt').length, 1);
    });

    for (const name of Object.keys(GOOGLE_ENV)) {
      it(`AC-9 EC-17 leads to the failure message without ${name}`, async () => {
        await context.close();
        context = await createAuthTestContext({ ...GOOGLE_ENV, [name]: '' });

        const response = await context.request(
          'GET',
          `${START}?deviceId=device-1&redirect=%2Fmenus`,
        );

        // local development starts and the button leads to a message
        assert.deepEqual(returned(response), {
          google: 'failed',
          redirect: '/menus',
        });
        assert.deepEqual(response.cookies, []);
      });
    }

    it('AC-9 answers an unexpected storage error with a redirect', async () => {
      context.prisma.failNext('googleSignInAttempt', 'create');

      const response = await context.request(
        'GET',
        `${START}?deviceId=device-1`,
      );

      // never a raw server response
      assert.deepEqual(returned(response), { google: 'failed' });
    });
  });

  describe('a successful return', () => {
    it('AC-6 creates the account, starts a session and returns to the app', async () => {
      const attempt = await start({ redirect: '/menus' });

      const response = await finish(attempt, {
        query: `state=${attempt.state}&code=auth-code&scope=openid&authuser=0&prompt=consent`,
      });

      // success with the target page, despite Google's extra parameters
      assert.deepEqual(returned(response), {
        google: 'success',
        redirect: '/menus',
      });
      // one account with a session
      assert.equal(users().length, 1);
      assert.deepEqual(
        Object.keys(setCookieValues(response)).sort(),
        AUTH_COOKIES,
      );
      // the verifier matches the challenge sent to Google
      assert.equal(
        sha256(google.tokenForm().get('code_verifier'), 'base64url'),
        attempt.codeChallenge,
      );
      // the attempt ends, and the answer is not cached
      assertRemoved(response, attempt.cookieName);
      assert.equal(response.headers['cache-control'], 'no-store');
    });

    it('AC-6 sets the same cookies as password sign-in', async () => {
      await passwordAccount('ivan@example.com');
      const describeCookies = (response: TestResponse) =>
        AUTH_COOKIES.map((name) => {
          const { expires, ...attributes } = cookieNamed(
            response,
            name,
          ).attributes;
          return { name, hasExpiry: Boolean(expires), attributes };
        });
      const shared = { path: '/', samesite: 'Strict' };

      const password = await signInWithPassword('ivan@example.com', 'other');
      const viaGoogle = await signInWithGoogle();

      const expected = [
        {
          name: 'accessToken',
          hasExpiry: true,
          attributes: { ...shared, httponly: '', 'max-age': '900' },
        },
        {
          name: 'hasSession',
          hasExpiry: true,
          attributes: { ...shared, 'max-age': '7200' },
        },
        {
          name: 'refreshToken',
          hasExpiry: true,
          attributes: { ...shared, httponly: '', 'max-age': '7200' },
        },
      ];
      // names, attributes and lifetimes of both ways
      assert.deepEqual(describeCookies(password), expected);
      assert.deepEqual(describeCookies(viaGoogle), expected);
      // the session cookie names the account
      assert.equal(
        setCookieValues(viaGoogle).hasSession,
        users().find((user) => user.email === EMAIL).id,
      );
    });

    it('AC-6 refreshes and logs out as after password sign-in', async () => {
      await passwordAccount('ivan@example.com');
      const sessions = [
        await signInWithPassword('ivan@example.com', 'other'),
        await signInWithGoogle(),
      ];

      for (const session of sessions) {
        const renewed = await refresh(setCookieValues(session));
        // refresh gives new cookies
        assert.equal(renewed.status, 201);
        assert.deepEqual(
          Object.keys(setCookieValues(renewed)).sort(),
          AUTH_COOKIES,
        );
        const cookies = setCookieValues(renewed);
        const logout = await context.request('POST', '/v1/auth/logout', {
          cookies,
        });
        // logout removes the cookies
        assert.equal(logout.status, 201);
        AUTH_COOKIES.forEach((name) => assertRemoved(logout, name));
        // and ends the session
        assert.equal((await refresh(cookies)).status, 401);
      }
    });

    it('AC-6 EC-13 replaces another account on the device', async () => {
      await passwordAccount('ivan@example.com');
      const earlier = setCookieValues(
        await signInWithPassword('ivan@example.com'),
      );

      const attempt = await start();
      const response = await finish(attempt, {
        cookies: { ...earlier, ...attempt.cookies },
      });

      // the new session works
      assert.equal((await refresh(setCookieValues(response))).status, 201);
      // the earlier one on this device is ended
      assert.equal((await refresh(earlier)).status, 401);
    });

    it('asks before linking an account that has a password', async () => {
      await passwordAccount();

      const response = await signInWithGoogle({}, { redirect: '/menus' });

      assert.deepEqual(returned(response), {
        google: 'confirm_link',
        redirect: '/menus',
      });
      assertNoSession(response);
      assert.ok(users()[0].password);
      assert.equal(users()[0].googleSub, null);
    });

    it('AC-16 says that the password was removed', async () => {
      await passwordAccount();

      const response = await signInWithGoogle(
        {},
        { redirect: '/menus', linkConfirmed: '1' },
      );
      const again = await signInWithGoogle();

      // the first sign-in reports the removal, with the target page
      assert.deepEqual(returned(response), {
        google: 'password_removed',
        redirect: '/menus',
      });
      // a later one does not
      assert.deepEqual(returned(again), { google: 'success' });
    });

    for (const redirect of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      'menus',
      `/${'a'.repeat(2048)}`,
    ]) {
      it(`AC-6 drops the redirect ${redirect.slice(0, 30)} of length ${redirect.length}`, async () => {
        const response = await signInWithGoogle({}, { redirect });

        // only an own path is kept
        assert.deepEqual(returned(response), { google: 'success' });
      });
    }

    it('AC-10 EC-5 finishes attempts of two tabs', async () => {
      const first = await start();
      const second = await start();
      const cookies = { ...first.cookies, ...second.cookies };

      const firstReturn = await finish(first, { cookies });
      const secondReturn = await finish(second, { cookies });

      // one tab does not break the other
      assert.deepEqual(returned(firstReturn), { google: 'success' });
      assert.deepEqual(returned(secondReturn), { google: 'success' });
      assert.equal(users().length, 1);
    });
  });

  describe('a response that does not belong to an attempt', () => {
    async function assertRejected(response: TestResponse): Promise<void> {
      // the general failure
      assert.deepEqual(returned(response), { google: 'failed' });
      assertNothingHappened(response);
    }

    it('AC-10 rejects a response without the attempt cookie', async () => {
      const attempt = await start();

      await assertRejected(await finish(attempt, { cookies: {} }));
    });

    it('AC-10 rejects the cookie of another attempt', async () => {
      const attempt = await start();
      const foreign = await start();

      await assertRejected(await finish(attempt, { cookies: foreign.cookies }));
    });

    it('AC-10 rejects a cookie with another value', async () => {
      const attempt = await start();

      await assertRejected(
        await finish(attempt, {
          cookies: { [attempt.cookieName]: 'another-state' },
        }),
      );
    });

    it('AC-10 rejects a state that was never issued, even with a matching cookie', async () => {
      const state = 'made-up-state';
      const name = `googleAttempt_${sha256(state, 'hex').slice(0, 16)}`;

      const response = await context.request(
        'GET',
        `${CALLBACK}?state=${state}&code=auth-code`,
        { cookies: { [name]: state } },
      );

      await assertRejected(response);
    });

    for (const [name, query] of [
      ['a missing state', 'code=auth-code'],
      ['a repeated state', 'state=STATE&state=STATE&code=auth-code'],
    ]) {
      it(`AC-10 rejects ${name}`, async () => {
        const attempt = await start();

        const response = await finish(attempt, {
          query: query.replaceAll('STATE', attempt.state),
        });

        await assertRejected(response);
      });
    }

    it('AC-10 rejects a second use of the same response and cookie', async () => {
      const attempt = await start();
      const first = await finish(attempt);
      const sessions = context.prisma.rows('refreshToken');

      const second = await finish(attempt);

      // the first use succeeds
      assert.deepEqual(returned(first), { google: 'success' });
      // the second is rejected without a new session
      assert.deepEqual(returned(second), { google: 'failed' });
      assertNoSession(second);
      assert.deepEqual(context.prisma.rows('refreshToken'), sessions);
    });

    it('AC-10 accepts a response just before 10 minutes', async (t) => {
      const now = Date.now();
      t.mock.timers.enable({ apis: ['Date'], now });
      const attempt = await start();
      t.mock.timers.setTime(now + TEN_MINUTES - 1);

      const response = await finish(attempt);

      // still inside the limit
      assert.deepEqual(returned(response), { google: 'success' });
    });

    it('AC-10 rejects a response after 10 minutes', async (t) => {
      const now = Date.now();
      t.mock.timers.enable({ apis: ['Date'], now });
      const attempt = await start();
      t.mock.timers.setTime(now + TEN_MINUTES + 1);

      const response = await finish(attempt);

      await assertRejected(response);
      // the attempt is over
      assertRemoved(response, attempt.cookieName);
    });
  });

  describe('cancelling and failing', () => {
    it('AC-8 EC-11 EC-13 reports a cancellation and keeps the session and redirect', async () => {
      await passwordAccount('ivan@example.com');
      const earlier = setCookieValues(
        await signInWithPassword('ivan@example.com'),
      );
      const attempt = await start({ redirect: '/menus' });

      const response = await finish(attempt, {
        query: `state=${attempt.state}&error=access_denied`,
        cookies: { ...earlier, ...attempt.cookies },
      });

      // the cancellation message with the target page
      assert.deepEqual(returned(response), {
        google: 'cancelled',
        redirect: '/menus',
      });
      // the auth cookies are not touched and the session still works
      assertNoSession(response);
      assert.equal((await refresh(earlier)).status, 201);
      // no account was created, and the attempt ends
      assert.equal(users().length, 1);
      assertRemoved(response, attempt.cookieName);
    });

    const failures: [string, string | undefined, () => void][] = [
      ['another error from Google', 'state=STATE&error=server_error', () => {}],
      ['neither code nor error', 'state=STATE', () => {}],
      ['a repeated code', 'state=STATE&code=a&code=b', () => {}],
      [
        'a token endpoint error',
        undefined,
        () => {
          google.tokenReply = jsonReply({ error: 'invalid_grant' }, 400);
        },
      ],
      [
        'a network error',
        undefined,
        () => {
          google.tokenReply = async () => {
            throw new TypeError('fetch failed');
          };
        },
      ],
      [
        'a storage error',
        undefined,
        () => context.prisma.failNext('user', 'create'),
      ],
    ];
    for (const [name, query, arrange] of failures) {
      it(`AC-9 EC-9 shows the failure message for ${name}`, async () => {
        const attempt = await start();
        arrange();

        const response = await finish(attempt, {
          query: query?.replace('STATE', attempt.state),
        });

        // the general failure, with nothing created
        assert.deepEqual(returned(response), { google: 'failed' });
        assertNothingHappened(response);
        assertRemoved(response, attempt.cookieName);
      });
    }

    it('AC-9 EC-9 rejects a token with another nonce', async () => {
      const response = await finish(await start(), {
        claims: { nonce: 'another-nonce' },
      });

      // the token does not belong to this attempt
      assert.deepEqual(returned(response), { google: 'failed' });
      assertNothingHappened(response);
    });

    it('AC-9 EC-18 starts no session when linking fails, and links next time', async () => {
      await passwordAccount();
      const attempt = await start({ linkConfirmed: '1' });
      context.prisma.failNext('passwordResetToken', 'deleteMany', {
        inTransaction: true,
      });

      const failed = await finish(attempt);
      const afterFailure = users()[0];
      const next = await signInWithGoogle({}, { linkConfirmed: '1' });

      // the failure message and no session
      assert.deepEqual(returned(failed), { google: 'failed' });
      assertNoSession(failed);
      // nothing changed
      assert.equal(afterFailure.googleSub, null);
      assert.ok(afterFailure.password);
      // the next attempt links
      assert.deepEqual(returned(next), { google: 'password_removed' });
    });

    it('AC-20 names an unconfirmed email', async () => {
      const response = await signInWithGoogle(
        { email_verified: false },
        { redirect: '/menus' },
      );

      // its own reason code
      assert.deepEqual(returned(response), {
        google: 'email_unverified',
        redirect: '/menus',
      });
      assertNothingHappened(response);
    });

    it('AC-20 names a different linked identity', async () => {
      context.prisma.insert('user', {
        firstName: 'Ivan',
        email: EMAIL,
        googleSub: 'google-sub-other',
      });

      const response = await signInWithGoogle();

      // its own reason code, and the link stays
      assert.deepEqual(returned(response), { google: 'identity_mismatch' });
      assertNoSession(response);
      assert.equal(users()[0].googleSub, 'google-sub-other');
    });
  });
});
