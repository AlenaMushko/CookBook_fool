/* eslint-disable import/first */
process.env.NODE_ENV = 'test';

import assert from 'node:assert/strict';
import {
  afterEach,
  beforeEach,
  describe,
  it,
  type TestContext,
} from 'node:test';

import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

import { Config } from '../../../config/config.type';
import {
  createKey,
  FakeGoogle,
  GOOGLE_KEYS_URL,
  GOOGLE_TEST_CONFIG,
  GOOGLE_TOKEN_URL,
  jsonReply,
  signToken,
  validClaims,
} from '../testing/fake-google.spec-support';
import { GoogleSignInError } from '../types/google-sign-in-error';
import { GoogleOidcService } from './google-oidc.service';

const REQUEST = {
  code: 'auth-code',
  codeVerifier: 'code-verifier',
  nonce: 'expected-nonce',
};

function service(google = GOOGLE_TEST_CONFIG): GoogleOidcService {
  return new GoogleOidcService(
    new JwtService({}),
    new ConfigService({ google }) as unknown as ConfigService<Config>,
  );
}

const claims = (overrides: Record<string, unknown> = {}) =>
  validClaims({ nonce: REQUEST.nonce, ...overrides });

describe('GoogleOidcService', () => {
  let google: FakeGoogle;

  beforeEach(() => {
    google = new FakeGoogle();
    google.install();
  });

  afterEach(() => {
    google.restore();
  });

  async function assertFails(oidc = service()): Promise<void> {
    await assert.rejects(oidc.fetchIdentity(REQUEST), (error: unknown) => {
      // every failure is the general one
      assert.ok(error instanceof GoogleSignInError, String(error));
      assert.equal(error.reason, 'failed');
      // the error carries no secret
      assert.ok(
        !`${error.message} ${(error as { cause?: unknown }).cause}`.includes(
          'client-secret',
        ),
      );
      return true;
    });
    // nothing goes to another address
    assert.deepEqual(google.unexpected, []);
  }

  it('AC-9 returns the identity of a valid token', async () => {
    google.idToken = signToken(
      claims({ given_name: 'Olena', family_name: 'Kovalenko' }),
      { key: google.key },
    );

    const identity = await service().fetchIdentity(REQUEST);

    // the claims are mapped
    assert.deepEqual(identity, {
      sub: 'google-sub-1',
      email: 'cook@example.com',
      emailVerified: true,
      givenName: 'Olena',
      familyName: 'Kovalenko',
    });
    // nothing goes to another address
    assert.deepEqual(google.unexpected, []);
  });

  it('AC-9 sends the code, the verifier and the secret only in the token request body', async () => {
    google.idToken = signToken(claims(), { key: google.key });

    await service().fetchIdentity(REQUEST);

    // the authorization code exchange with PKCE
    assert.deepEqual(Object.fromEntries(google.tokenForm()), {
      grant_type: 'authorization_code',
      code: 'auth-code',
      code_verifier: 'code-verifier',
      client_id: GOOGLE_TEST_CONFIG.clientId,
      client_secret: 'test-client-secret',
      redirect_uri: GOOGLE_TEST_CONFIG.redirectUri,
    });
    const token = google.calls.find((call) => call.url === GOOGLE_TOKEN_URL);
    // the token endpoint takes a POST
    assert.equal(token.init.method, 'POST');
    const elsewhere = google.calls.map((call) => [
      call.url,
      call.init?.headers,
      call.url === GOOGLE_TOKEN_URL ? undefined : String(call.init?.body),
    ]);
    // the secret is in no address, header or other request
    assert.ok(!JSON.stringify(elsewhere).includes('test-client-secret'));
  });

  for (const [value, expected] of [
    ['true', true],
    [false, false],
    ['false', false],
    [undefined, false],
    [1, false],
  ] as const) {
    it(`AC-9 reads email_verified ${JSON.stringify(value)} as ${expected}`, async () => {
      google.idToken = signToken(claims({ email_verified: value }), {
        key: google.key,
      });

      const identity = await service().fetchIdentity(REQUEST);

      // only true and "true" confirm the email
      assert.equal(identity.emailVerified, expected);
    });
  }

  it('AC-9 accepts the short issuer and a token without names', async () => {
    google.idToken = signToken(claims({ iss: 'accounts.google.com' }), {
      key: google.key,
    });

    const identity = await service().fetchIdentity(REQUEST);

    // both documented issuers are valid
    assert.equal(identity.sub, 'google-sub-1');
    // names are optional
    assert.equal(identity.givenName, undefined);
    assert.equal(identity.familyName, undefined);
  });

  it('AC-9 reads the keys again after Google changes them', async () => {
    const oidc = service();
    google.idToken = signToken(claims(), { key: google.key });
    await oidc.fetchIdentity(REQUEST);
    google.key = createKey('key-2');
    google.idToken = signToken(claims(), { key: google.key });

    const identity = await oidc.fetchIdentity(REQUEST);

    // the new key is used at once
    assert.equal(identity.sub, 'google-sub-1');
  });

  const badTokens: [string, (fake: FakeGoogle) => string][] = [
    [
      'a wrong signature',
      (fake) =>
        signToken(claims(), { key: createKey('other'), kid: fake.key.kid }),
    ],
    [
      'an unknown kid',
      (fake) => signToken(claims(), { key: fake.key, kid: 'unknown' }),
    ],
    ['alg none', (fake) => signToken(claims(), { key: fake.key, alg: 'none' })],
    [
      'alg HS256',
      (fake) => signToken(claims(), { key: fake.key, alg: 'HS256' }),
    ],
    ['a string that is not a token', () => 'not-a-token'],
    ['an empty token', () => ''],
  ];
  const badClaims: [string, Record<string, unknown>][] = [
    ['a wrong issuer', { iss: 'https://evil.example' }],
    ['a wrong audience', { aud: 'another-client' }],
    ['a wrong nonce', { nonce: 'another-nonce' }],
    ['no nonce', { nonce: undefined }],
    ['an expired token', { exp: Math.floor(Date.now() / 1000) - 60 }],
    ['no exp', { exp: undefined }],
    ['no sub', { sub: undefined }],
    ['an empty sub', { sub: '' }],
    ['no email', { email: undefined }],
    ['an empty email', { email: '' }],
  ];
  for (const [name, overrides] of badClaims) {
    badTokens.push([
      name,
      (fake) => signToken(claims(overrides), { key: fake.key }),
    ]);
  }

  for (const [name, build] of badTokens) {
    it(`AC-9 EC-9 rejects ${name}`, async () => {
      google.idToken = build(google);

      await assertFails();
    });
  }

  const badReplies: [string, (fake: FakeGoogle) => void][] = [
    [
      'an HTTP error of the token endpoint',
      (fake) => {
        fake.tokenReply = jsonReply(
          { error: 'invalid_grant', id_token: fake.idToken },
          400,
        );
      },
    ],
    [
      'an HTTP error of the key endpoint',
      (fake) => {
        fake.keysReply = jsonReply(fake.keySet(), 500);
      },
    ],
    [
      'invalid JSON from the token endpoint',
      (fake) => {
        fake.tokenReply = jsonReply('<html>');
      },
    ],
    [
      'invalid JSON from the key endpoint',
      (fake) => {
        fake.keysReply = jsonReply('<html>');
      },
    ],
    [
      'a token answer without id_token',
      (fake) => {
        fake.tokenReply = jsonReply({ access_token: 'only' });
      },
    ],
    [
      'a key answer without keys',
      (fake) => {
        fake.keysReply = jsonReply({});
      },
    ],
    [
      'a network error',
      (fake) => {
        fake.tokenReply = async () => {
          throw new TypeError('fetch failed test-client-secret');
        };
      },
    ],
  ];

  for (const [name, arrange] of badReplies) {
    it(`AC-9 EC-9 rejects ${name}`, async () => {
      google.idToken = signToken(claims(), { key: google.key });
      arrange(google);

      await assertFails();
    });
  }

  it('AC-9 gives each request to Google its own 10 second limit', async (t: TestContext) => {
    google.idToken = signToken(claims(), { key: google.key });
    const signals: AbortSignal[] = [];
    const timeout = t.mock.method(AbortSignal, 'timeout', () => {
      const { signal } = new AbortController();
      signals.push(signal);
      return signal;
    });

    await service().fetchIdentity(REQUEST);

    // 10 seconds for each request
    assert.deepEqual(
      timeout.mock.calls.map((call) => call.arguments),
      [[10000], [10000]],
    );
    // each request has its own signal
    assert.deepEqual(
      google.calls.map((call) => signals.indexOf(call.init.signal)).sort(),
      [0, 1],
    );
  });

  for (const url of [GOOGLE_TOKEN_URL, GOOGLE_KEYS_URL]) {
    it(
      `AC-9 EC-9 fails when ${url} does not answer in time`,
      { timeout: 2000 },
      async (t) => {
        google.idToken = signToken(claims(), { key: google.key });
        const controllers: AbortController[] = [];
        t.mock.method(AbortSignal, 'timeout', () => {
          controllers.push(new AbortController());
          return controllers.at(-1).signal;
        });
        const hang = (init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal.addEventListener('abort', () =>
              reject(init.signal.reason),
            );
            setImmediate(() => controllers.at(-1).abort());
          });
        if (url === GOOGLE_TOKEN_URL) google.tokenReply = hang;
        else google.keysReply = hang;

        await assertFails();
      },
    );
  }

  it('AC-9 builds the authorization address with PKCE, state, nonce and the three scopes', () => {
    const url = new URL(
      service().buildAuthorizationUrl({
        state: 'the-state',
        nonce: 'the-nonce',
        codeChallenge: 'the-challenge',
      }),
    );

    // Google's authorization endpoint
    assert.equal(
      `${url.origin}${url.pathname}`,
      'https://accounts.google.com/o/oauth2/v2/auth',
    );
    // exactly these parameters, so no secret and no extra scope
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      client_id: GOOGLE_TEST_CONFIG.clientId,
      redirect_uri: GOOGLE_TEST_CONFIG.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: 'the-state',
      nonce: 'the-nonce',
      code_challenge: 'the-challenge',
      code_challenge_method: 'S256',
    });
  });

  it('AC-9 EC-17 is configured only with all three values', () => {
    // complete configuration
    assert.equal(service().isConfigured(), true);
    for (const key of ['clientId', 'clientSecret', 'redirectUri']) {
      // one missing value is enough to be unconfigured
      assert.equal(
        service({ ...GOOGLE_TEST_CONFIG, [key]: '' }).isConfigured(),
        false,
      );
    }
  });
});
