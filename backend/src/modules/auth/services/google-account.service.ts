/* eslint-disable @typescript-eslint/no-unused-vars -- stub, remove with the implementation */
import { Injectable } from '@nestjs/common';

import { UserRepository } from '../../user/repositories/user.repository';
import { GoogleIdentity } from '../interfaces/google-identity-provider.interface';
import { GoogleAccountRepository } from '../repositories/google-account.repository';
import { AuthSessionWithTokens } from './auth.mapper';
import { AuthService } from './auth.service';

@Injectable()
export class GoogleAccountService {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly googleAccountRepository: GoogleAccountRepository,
    private readonly authService: AuthService,
  ) {}

  public async signIn(
    _identity: GoogleIdentity,
    _deviceId: string,
  ): Promise<{ session: AuthSessionWithTokens; passwordRemoved: boolean }> {
    throw new Error('NOT_IMPLEMENTED');
  }
}
