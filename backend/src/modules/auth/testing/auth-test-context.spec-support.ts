/**
 * A Nest application on a free port with the real AuthModule, fake storage and
 * a fake email service. A spec file must set NODE_ENV=test before its imports.
 */
import {
  Global,
  INestApplication,
  Module,
  UnprocessableEntityException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { request as httpRequest } from 'http';
import { AddressInfo } from 'net';

import { GlobalExceptionFilter } from '../../../common/expections/global-exception.filter';
import { formatValidationErrors } from '../../../common/helpers/validation-error.helper';
import { TrimPipe } from '../../../common/pipes/trim.pipe';
import configuration from '../../../config/configs';
import { EmailService } from '../../email/email.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthModule } from '../auth.module';
import { FakePrisma } from './fake-prisma.spec-support';

export type SentEmail = {
  to: string;
  context: Record<string, any>;
};

export type ParsedCookie = {
  name: string;
  value: string;
  /** Attribute names in lower case; flags have an empty value. */
  attributes: Record<string, string>;
};

export type TestResponse = {
  status: number;
  location: string | undefined;
  headers: Record<string, any>;
  cookies: ParsedCookie[];
  body: any;
};

export type TestRequest = {
  body?: Record<string, unknown>;
  cookies?: Record<string, string>;
  headers?: Record<string, string>;
};

export type AuthTestContext = {
  app: INestApplication;
  prisma: FakePrisma;
  emails: SentEmail[];
  request(
    method: 'GET' | 'POST',
    path: string,
    options?: TestRequest,
  ): Promise<TestResponse>;
  close(): Promise<void>;
};

const TEST_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  FRONTEND_URL: 'http://app.test',
  AUTH_ACCESS_TOKEN_SECRET: 'test-access-secret-0123456789-0123456789',
  AUTH_REFRESH_TOKEN_SECRET: 'test-refresh-secret-0123456789-012345678',
  JWT_ACCESS_TOKEN_EXPIRATION: '900',
  JWT_REFRESH_TOKEN_EXPIRATION: '7200',
  AUTH_PASSWORD_RESET_TOKEN_EXPIRATION: '3600',
  AWS_REGION: 'eu-west-1',
};

function parseCookie(header: string): ParsedCookie {
  const [pair, ...rest] = header.split(';').map((part) => part.trim());
  const split = (part: string): [string, string] => {
    const index = part.indexOf('=');
    return index < 0
      ? [part, '']
      : [part.slice(0, index), part.slice(index + 1)];
  };
  const [name, value] = split(pair);

  return {
    name,
    value: decodeURIComponent(value),
    attributes: Object.fromEntries(
      rest.map(split).map(([key, val]) => [key.toLowerCase(), val]),
    ),
  };
}

export function cookieNamed(
  response: TestResponse,
  name: string,
): ParsedCookie | undefined {
  return response.cookies.find((cookie) => cookie.name === name);
}

/** The cookies that the response sets, without the ones that it removes. */
export function setCookieValues(
  response: TestResponse,
): Record<string, string> {
  return Object.fromEntries(
    response.cookies
      .filter((cookie) => cookie.value !== '')
      .map((cookie) => [cookie.name, cookie.value]),
  );
}

/** Uses node:http, so that a test may replace globalThis.fetch. */
function send(
  port: number,
  method: string,
  path: string,
  options: TestRequest = {},
): Promise<TestResponse> {
  const payload = options.body ? JSON.stringify(options.body) : undefined;
  const cookie = Object.entries(options.cookies ?? {})
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join('; ');

  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        agent: false,
        headers: {
          ...(payload ? { 'content-type': 'application/json' } : {}),
          ...(cookie ? { cookie } : {}),
          ...options.headers,
        },
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => {
          const isJson = res.headers['content-type']?.includes('json');
          resolve({
            status: res.statusCode,
            location: res.headers.location,
            headers: res.headers,
            cookies: (res.headers['set-cookie'] ?? []).map(parseCookie),
            body: isJson && text ? JSON.parse(text) : text,
          });
        });
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

export async function createAuthTestContext(
  env: Record<string, string> = {},
): Promise<AuthTestContext> {
  delete process.env.COOKIE_SECURE;
  Object.assign(process.env, TEST_ENV, env);

  const prisma = new FakePrisma();
  const emails: SentEmail[] = [];
  const emailService = {
    isConfigured: () => true,
    send: async () => undefined,
    sendTemplate: async (_template: string, options: SentEmail) => {
      emails.push(options);
    },
  };

  @Global()
  @Module({
    providers: [
      { provide: PrismaService, useValue: prisma.client },
      { provide: EmailService, useValue: emailService },
    ],
    exports: [PrismaService, EmailService],
  })
  class FakeInfrastructureModule {}

  @Module({
    imports: [
      ConfigModule.forRoot({
        ignoreEnvFile: true,
        load: [configuration],
        isGlobal: true,
      }),
      FakeInfrastructureModule,
      AuthModule,
    ],
  })
  class AuthTestModule {}

  const app = await NestFactory.create(AuthTestModule, {
    logger: false,
    abortOnError: false,
  });
  app.use(cookieParser());
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalPipes(
    new TrimPipe(),
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      exceptionFactory: (errors) =>
        new UnprocessableEntityException(formatValidationErrors(errors)),
    }),
  );
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;

  return {
    app,
    prisma,
    emails,
    request: (method, path, options) => send(port, method, path, options),
    close: () => app.close(),
  };
}
