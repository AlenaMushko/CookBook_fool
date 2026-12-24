import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';

import { UserModule } from '../user/user.module';
import { AuthController } from './auth.controller';
import { GoogleAuthController } from './google-auth.controller';
import { JwtAccessGuard } from './guards/jwt-access.guard';
import { JwtRefreshGuard } from './guards/jwt-refresh.guard';
import { GoogleIdentityProvider } from './interfaces/google-identity-provider.interface';
import { AccessTokenRepository } from './repositories/access-token.repository';
import { GoogleAccountRepository } from './repositories/google-account.repository';
import { GoogleSignInAttemptRepository } from './repositories/google-sign-in-attempt.repository';
import { PasswordResetTokenRepository } from './repositories/password-reset-token.repository';
import { RefreshTokenRepository } from './repositories/refresh-token.repository';
import { AuthService } from './services/auth.service';
import { AuthCacheService } from './services/auth-cache.service';
import { AuthCookieService } from './services/auth-cookie.service';
import { GoogleAccountService } from './services/google-account.service';
import { GoogleOidcService } from './services/google-oidc.service';
import { GoogleSignInService } from './services/google-sign-in.service';
import { TokenService } from './services/token.service';

@Module({
  imports: [JwtModule, UserModule],
  controllers: [AuthController, GoogleAuthController],
  providers: [
    AuthService,
    AuthCacheService,
    AuthCookieService,
    TokenService,
    AccessTokenRepository,
    RefreshTokenRepository,
    PasswordResetTokenRepository,
    GoogleSignInService,
    GoogleAccountService,
    GoogleAccountRepository,
    GoogleSignInAttemptRepository,
    { provide: GoogleIdentityProvider, useClass: GoogleOidcService },
    JwtRefreshGuard,
    {
      provide: APP_GUARD,
      useClass: JwtAccessGuard,
    },
  ],
  exports: [AuthCacheService, AuthCookieService, AuthService],
})
export class AuthModule {}
