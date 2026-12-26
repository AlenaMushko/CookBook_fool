import { Injectable } from '@nestjs/common';
import { GoogleSignInAttempt } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';

import { GoogleIdentityProvider } from '../interfaces/google-identity-provider.interface';
import { GoogleSignInAttemptRepository } from '../repositories/google-sign-in-attempt.repository';
import { GoogleSignInError } from '../types/google-sign-in-error';
import { hashToken } from '../utils/token-hash.util';
import { AuthSessionWithTokens } from './auth.mapper';
import { GoogleAccountService } from './google-account.service';

export const GOOGLE_ATTEMPT_TTL_MS = 10 * 60 * 1000;

const MAX_DEVICE_ID_LENGTH = 100;

const randomValue = (): string => randomBytes(32).toString('base64url');

/** The one-time attempt that ties a return from Google to its start. */
@Injectable()
export class GoogleSignInService {
  constructor(
    private readonly identityProvider: GoogleIdentityProvider,
    private readonly attemptRepository: GoogleSignInAttemptRepository,
    private readonly googleAccountService: GoogleAccountService,
  ) {}

  public async start(
    deviceId: unknown,
    redirect: string | undefined,
  ): Promise<{ state: string; authorizationUrl: string }> {
    if (
      !this.identityProvider.isConfigured() ||
      typeof deviceId !== 'string' ||
      !deviceId ||
      deviceId.length > MAX_DEVICE_ID_LENGTH
    ) {
      throw new GoogleSignInError('failed');
    }

    await this.attemptRepository.deleteExpired();

    const state = randomValue();
    const nonce = randomValue();
    const codeVerifier = randomValue();

    await this.attemptRepository.create({
      expiresAt: new Date(Date.now() + GOOGLE_ATTEMPT_TTL_MS),
      stateHash: hashToken(state),
      nonce,
      codeVerifier,
      deviceId,
      redirect: redirect ?? null,
    });

    const authorizationUrl = this.identityProvider.buildAuthorizationUrl({
      state,
      nonce,
      codeChallenge: createHash('sha256')
        .update(codeVerifier)
        .digest('base64url'),
    });

    return { state, authorizationUrl };
  }

  /** The caller has already checked that `state` belongs to this browser. */
  public async consumeAttempt(state: string): Promise<GoogleSignInAttempt> {
    const attempt = await this.attemptRepository.consume(hashToken(state));
    if (!attempt) {
      throw new GoogleSignInError('failed');
    }

    return attempt;
  }

  public async complete(
    attempt: GoogleSignInAttempt,
    response: { code: unknown; error: unknown },
    linkConfirmed: boolean,
  ): Promise<{ session: AuthSessionWithTokens; passwordRemoved: boolean }> {
    if (response.error !== undefined) {
      throw new GoogleSignInError(
        response.error === 'access_denied' ? 'cancelled' : 'failed',
      );
    }
    if (typeof response.code !== 'string' || !response.code) {
      throw new GoogleSignInError('failed');
    }

    const identity = await this.identityProvider.fetchIdentity({
      code: response.code,
      codeVerifier: attempt.codeVerifier,
      nonce: attempt.nonce,
    });

    return await this.googleAccountService.signIn(
      identity,
      attempt.deviceId,
      linkConfirmed,
    );
  }
}
