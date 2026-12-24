/* eslint-disable @typescript-eslint/no-unused-vars -- stub, remove with the implementation */
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

import { Config } from '../../../config/config.type';
import {
  GoogleIdentity,
  GoogleIdentityProvider,
} from '../interfaces/google-identity-provider.interface';

@Injectable()
export class GoogleOidcService extends GoogleIdentityProvider {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService<Config>,
  ) {
    super();
  }

  public isConfigured(): boolean {
    throw new Error('NOT_IMPLEMENTED');
  }

  public buildAuthorizationUrl(_params: {
    state: string;
    nonce: string;
    codeChallenge: string;
  }): string {
    throw new Error('NOT_IMPLEMENTED');
  }

  public async fetchIdentity(_params: {
    code: string;
    codeVerifier: string;
    nonce: string;
  }): Promise<GoogleIdentity> {
    throw new Error('NOT_IMPLEMENTED');
  }
}
