import { Injectable } from '@nestjs/common';
import { User } from '@prisma/client';

import { EMAIL_REGEX } from '../../user/models/constants/user.constants';
import { UserRepository } from '../../user/repositories/user.repository';
import { GoogleIdentity } from '../interfaces/google-identity-provider.interface';
import { GoogleAccountRepository } from '../repositories/google-account.repository';
import { GoogleSignInError } from '../types/google-sign-in-error';
import { AuthSessionWithTokens } from './auth.mapper';
import { AuthService } from './auth.service';

const MAX_EMAIL_LENGTH = 300;
const MAX_NAME_LENGTH = 50;

type ResolvedAccount = { user: User; passwordRemoved: boolean };

/** Cuts by code points, so that a surrogate pair is never split. */
function cutName(name: string): string {
  return [...name].slice(0, MAX_NAME_LENGTH).join('');
}

@Injectable()
export class GoogleAccountService {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly googleAccountRepository: GoogleAccountRepository,
    private readonly authService: AuthService,
  ) {}

  public async signIn(
    identity: GoogleIdentity,
    deviceId: string,
    linkConfirmed = false,
  ): Promise<{ session: AuthSessionWithTokens; passwordRemoved: boolean }> {
    // A conflict means that a parallel sign-in wrote first: run the rules again.
    const account =
      (await this.resolveAccount(identity, linkConfirmed)) ??
      (await this.resolveAccount(identity, linkConfirmed));
    if (!account) {
      throw new GoogleSignInError('failed');
    }

    const session = await this.authService.startSession(account.user, deviceId);

    return { session, passwordRemoved: account.passwordRemoved };
  }

  /** Returns `null` on a conflict with a parallel write. */
  private async resolveAccount(
    identity: GoogleIdentity,
    linkConfirmed: boolean,
  ): Promise<ResolvedAccount | null> {
    // An empty filter value would match any account.
    if (!identity.sub) {
      throw new GoogleSignInError('failed');
    }

    const linked = await this.userRepository.findOneBy({
      googleSub: identity.sub,
    });
    if (linked) {
      return { user: linked, passwordRemoved: false };
    }

    const email = identity.email.trim().toLowerCase();
    if (email.length > MAX_EMAIL_LENGTH || !EMAIL_REGEX.test(email)) {
      throw new GoogleSignInError('failed');
    }
    if (!identity.emailVerified) {
      throw new GoogleSignInError('email_unverified');
    }

    const existing = await this.userRepository.findOneBy({ email });
    if (!existing) {
      return await this.createAccount(identity, email);
    }
    // A parallel sign-in of the same identity may have linked it just now.
    if (existing.googleSub === identity.sub) {
      return { user: existing, passwordRemoved: false };
    }
    if (existing.googleSub) {
      throw new GoogleSignInError('identity_mismatch');
    }

    // Linking removes the password, so the person has to agree first.
    if (existing.password && !linkConfirmed) {
      throw new GoogleSignInError('confirm_link');
    }

    const { linked: isLinked, passwordRemoved } =
      await this.googleAccountRepository.linkIdentity(
        existing.id,
        identity.sub,
      );

    return isLinked ? { user: existing, passwordRemoved } : null;
  }

  private async createAccount(
    identity: GoogleIdentity,
    email: string,
  ): Promise<ResolvedAccount | null> {
    const firstName = identity.givenName?.trim() || email.split('@')[0];
    const lastName = identity.familyName?.trim();

    const user = await this.googleAccountRepository.createFromGoogle({
      googleSub: identity.sub,
      email,
      firstName: cutName(firstName),
      lastName: lastName ? cutName(lastName) : null,
    });

    return user ? { user, passwordRemoved: false } : null;
  }
}
