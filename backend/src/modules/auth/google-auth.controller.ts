import { Controller, Get, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';

import { apiPath, ApiRoute } from '../../common/constants/api-route.enum';
import {
  buildGoogleReturnUrl,
  GoogleReturnCode,
} from '../../common/helpers/google-return-url.helper';
import { AppConfig, Config } from '../../config/config.type';
import logger from '../../logger';
import { SkipAuth } from './decorators/skip-auth.decorator';
import { AuthService } from './services/auth.service';
import { AuthCookieService } from './services/auth-cookie.service';
import { GoogleSignInService } from './services/google-sign-in.service';
import { GoogleSignInError } from './types/google-sign-in-error';

const MAX_REDIRECT_LENGTH = 2048;
// A path of this app: one leading slash, not "//host" or "/\host".
const OWN_PATH = /^\/(?![/\\])/;

function ownPath(value: unknown): string | undefined {
  return typeof value === 'string' &&
    value.length <= MAX_REDIRECT_LENGTH &&
    OWN_PATH.test(value)
    ? value
    : undefined;
}

/**
 * The browser navigates to these routes, so every result is a redirect to the
 * app. Nothing may reach the global filter: it logs the address with the code.
 */
@ApiTags('Auth')
@Controller(apiPath(ApiRoute.AUTH))
export class GoogleAuthController {
  constructor(
    private readonly googleSignInService: GoogleSignInService,
    private readonly authService: AuthService,
    private readonly authCookieService: AuthCookieService,
    private readonly configService: ConfigService<Config>,
  ) {}

  @SkipAuth()
  @ApiOperation({ summary: 'Start Google sign-in' })
  @Get('google/start')
  public async start(@Req() req: Request, @Res() res: Response): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    const redirect = ownPath(req.query.redirect);

    try {
      // Another site must not start a sign-in in this browser.
      if (req.headers['sec-fetch-site'] === 'cross-site') {
        throw new GoogleSignInError('failed');
      }

      const { state, authorizationUrl } = await this.googleSignInService.start(
        req.query.deviceId,
        redirect,
      );
      this.authCookieService.setGoogleAttemptCookie(
        res,
        state,
        req.query.linkConfirmed === '1',
      );
      res.redirect(302, authorizationUrl);
    } catch (error) {
      this.returnFailure(res, error, redirect);
    }
  }

  @SkipAuth()
  @ApiOperation({ summary: 'Return from Google' })
  @Get('google/callback')
  public async callback(
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    let redirect: string | undefined;

    try {
      const { state, code, error } = req.query;
      if (typeof state !== 'string' || !state) {
        throw new GoogleSignInError('failed');
      }

      const cookie = this.authCookieService.getGoogleAttemptFromRequest(
        req,
        state,
      );
      this.authCookieService.clearGoogleAttemptCookie(res, state);
      if (!cookie.matches) {
        throw new GoogleSignInError('failed');
      }

      const attempt = await this.googleSignInService.consumeAttempt(state);
      redirect = attempt.redirect ?? undefined;

      const { session, passwordRemoved } =
        await this.googleSignInService.complete(
          attempt,
          { code, error },
          cookie.linkConfirmed,
        );
      await this.authService.assertActiveRefreshToken(
        session.tokens.refreshToken,
      );
      this.authCookieService.setAuthCookies(
        res,
        session.tokens,
        session.user.id,
      );

      const result = passwordRemoved ? 'password_removed' : 'success';
      logger.info({ result, userId: session.user.id }, 'Google sign-in');
      this.returnToApp(res, result, redirect);
    } catch (error) {
      this.returnFailure(res, error, redirect);
    }
  }

  private returnFailure(
    res: Response,
    error: unknown,
    redirect: string | undefined,
  ): void {
    // Only the reason code is logged: an error object can hold secrets.
    const reason =
      error instanceof GoogleSignInError ? error.reason : ('failed' as const);
    logger.warn(
      {
        result: 'failure',
        reason,
        unexpected: !(error instanceof GoogleSignInError),
      },
      'Google sign-in',
    );
    this.returnToApp(res, reason, redirect);
  }

  private returnToApp(
    res: Response,
    code: GoogleReturnCode,
    redirect: string | undefined,
  ): void {
    const { frontendUrl } = this.configService.get<AppConfig>('app', {
      infer: true,
    });
    res.redirect(302, buildGoogleReturnUrl(frontendUrl, code, redirect));
  }
}
