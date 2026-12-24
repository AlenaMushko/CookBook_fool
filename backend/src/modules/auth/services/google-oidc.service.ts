import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createPublicKey, JsonWebKey } from 'crypto';

import { Config, GoogleConfig } from '../../../config/config.type';
import {
  GoogleIdentity,
  GoogleIdentityProvider,
} from '../interfaces/google-identity-provider.interface';
import { GoogleSignInError } from '../types/google-sign-in-error';

const AUTHORIZATION_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const KEYS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS: [string, string] = [
  'https://accounts.google.com',
  'accounts.google.com',
];
const REQUEST_TIMEOUT_MS = 10_000;

type GoogleKey = JsonWebKey & { kid?: string };

@Injectable()
export class GoogleOidcService extends GoogleIdentityProvider {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<Config>,
  ) {
    super();
  }

  public isConfigured(): boolean {
    const { clientId, clientSecret, redirectUri } = this.getConfig();

    return Boolean(clientId && clientSecret && redirectUri);
  }

  public buildAuthorizationUrl(params: {
    state: string;
    nonce: string;
    codeChallenge: string;
  }): string {
    const { clientId, redirectUri } = this.getConfig();
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: params.state,
      nonce: params.nonce,
      code_challenge: params.codeChallenge,
      code_challenge_method: 'S256',
    });

    return `${AUTHORIZATION_URL}?${query.toString()}`;
  }

  public async fetchIdentity(params: {
    code: string;
    codeVerifier: string;
    nonce: string;
  }): Promise<GoogleIdentity> {
    try {
      const idToken = await this.exchangeCode(params);
      const claims = await this.verifyIdToken(idToken, params.nonce);

      return this.toIdentity(claims);
    } catch {
      // The original error is dropped: it can carry the secret or the code.
      throw new GoogleSignInError('failed');
    }
  }

  private getConfig(): GoogleConfig {
    return this.configService.get<GoogleConfig>('google', { infer: true });
  }

  private async exchangeCode(params: {
    code: string;
    codeVerifier: string;
  }): Promise<string> {
    const { clientId, clientSecret, redirectUri } = this.getConfig();
    const body = await this.requestJson(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: params.code,
        code_verifier: params.codeVerifier,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
      }),
    });
    const { id_token: idToken } = body as { id_token?: unknown };

    if (typeof idToken !== 'string') throw new Error('No ID token');

    return idToken;
  }

  private async verifyIdToken(
    idToken: string,
    nonce: string,
  ): Promise<Record<string, unknown>> {
    const claims = await this.jwtService.verifyAsync<Record<string, unknown>>(
      idToken,
      {
        publicKey: await this.findPublicKey(idToken),
        algorithms: ['RS256'],
        issuer: ISSUERS,
        audience: this.getConfig().clientId,
        nonce,
      },
    );

    // jsonwebtoken accepts a token without an expiry time.
    if (typeof claims.exp !== 'number') throw new Error('No expiry time');

    return claims;
  }

  private async findPublicKey(idToken: string): Promise<string> {
    const decoded = this.jwtService.decode<{ header?: { kid?: unknown } }>(
      idToken,
      { complete: true },
    );
    const kid = decoded?.header?.kid;

    if (typeof kid !== 'string') throw new Error('No key ID');

    // Not cached, so a key that Google has just added works at once.
    const { keys } = (await this.requestJson(KEYS_URL)) as {
      keys: GoogleKey[];
    };
    const key = keys.find((candidate) => candidate.kid === kid);

    if (!key) throw new Error('Unknown key ID');

    return createPublicKey({ key, format: 'jwk' })
      .export({ type: 'spki', format: 'pem' })
      .toString();
  }

  private async requestJson(
    url: string,
    init: RequestInit = {},
  ): Promise<unknown> {
    const response = await fetch(url, {
      ...init,
      // A redirect must not carry the client secret to another address.
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    return await response.json();
  }

  private toIdentity(claims: Record<string, unknown>): GoogleIdentity {
    const { sub, email, email_verified: emailVerified } = claims;

    if (typeof sub !== 'string' || !sub) throw new Error('No subject');
    if (typeof email !== 'string' || !email) throw new Error('No email');

    const optional = (value: unknown): string | undefined =>
      typeof value === 'string' ? value : undefined;

    return {
      sub,
      email,
      emailVerified: emailVerified === true || emailVerified === 'true',
      givenName: optional(claims.given_name),
      familyName: optional(claims.family_name),
    };
  }
}
