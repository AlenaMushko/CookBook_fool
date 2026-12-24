/**
 * Google's token and key endpoints, replaced through globalThis.fetch and
 * signed with local RSA keys. No request leaves the process.
 */
import { createHmac, generateKeyPairSync, KeyObject, sign } from 'crypto';

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_KEYS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

export const GOOGLE_TEST_CONFIG = {
  clientId: 'test-client.apps.googleusercontent.com',
  clientSecret: 'test-client-secret',
  redirectUri: 'http://app.test/api/v1/auth/google/callback',
};

export type FakeKey = {
  kid: string;
  privateKey: KeyObject;
  publicKey: KeyObject;
};

export type FakeCall = {
  url: string;
  init: RequestInit | undefined;
};

export type FakeReply = (init: RequestInit | undefined) => Promise<Response>;

export function createKey(kid: string): FakeKey {
  return { kid, ...generateKeyPairSync('rsa', { modulusLength: 2048 }) };
}

const encode = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

export function signToken(
  claims: Record<string, unknown>,
  options: { key: FakeKey; alg?: 'RS256' | 'HS256' | 'none'; kid?: string },
): string {
  const alg = options.alg ?? 'RS256';
  const header = { alg, typ: 'JWT', kid: options.kid ?? options.key.kid };
  const input = `${encode(header)}.${encode(claims)}`;

  if (alg === 'none') return `${input}.`;
  if (alg === 'HS256') {
    // The public key used as an HMAC secret: the classic algorithm confusion.
    const secret = options.key.publicKey.export({
      type: 'spki',
      format: 'pem',
    });
    const mac = createHmac('sha256', secret).update(input).digest('base64url');
    return `${input}.${mac}`;
  }

  const signature = sign('sha256', Buffer.from(input), options.key.privateKey);
  return `${input}.${signature.toString('base64url')}`;
}

export function validClaims(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000);

  return {
    iss: 'https://accounts.google.com',
    aud: GOOGLE_TEST_CONFIG.clientId,
    sub: 'google-sub-1',
    email: 'cook@example.com',
    email_verified: true,
    iat: now,
    exp: now + 3600,
    ...overrides,
  };
}

export const jsonReply =
  (body: unknown, status = 200): FakeReply =>
  async () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });

export class FakeGoogle {
  public key = createKey('key-1');
  public calls: FakeCall[] = [];
  /** Requests to any other address. A test must find this list empty. */
  public unexpected: string[] = [];
  /** The ID token that the token endpoint returns. */
  public idToken = '';
  public tokenReply: FakeReply | undefined;
  public keysReply: FakeReply | undefined;

  private original: typeof fetch | undefined;

  public install(): void {
    this.original = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = String(input?.url ?? input);
      this.calls.push({ url, init });
      init?.signal?.throwIfAborted();

      if (url === GOOGLE_TOKEN_URL) {
        const reply =
          this.tokenReply ??
          jsonReply({ id_token: this.idToken, access_token: 'unused' });
        return await reply(init);
      }
      if (url === GOOGLE_KEYS_URL) {
        const reply = this.keysReply ?? jsonReply(this.keySet());
        return await reply(init);
      }

      this.unexpected.push(url);
      throw new Error(`Unexpected request in a test: ${url}`);
    }) as typeof fetch;
  }

  public restore(): void {
    if (this.original) globalThis.fetch = this.original;
  }

  public keySet() {
    const jwk = this.key.publicKey.export({ format: 'jwk' });
    return {
      keys: [{ ...jwk, kid: this.key.kid, alg: 'RS256', use: 'sig' }],
    };
  }

  public tokenForm(): URLSearchParams {
    const call = this.calls.filter((c) => c.url === GOOGLE_TOKEN_URL).at(-1);
    return new URLSearchParams(String(call?.init?.body ?? ''));
  }
}
