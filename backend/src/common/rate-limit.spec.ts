/* eslint-disable import/first */
process.env.NODE_ENV = 'test';

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { INestApplication, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AddressInfo } from 'net';

import { authBurstLimit } from './rate-limit';

const START = '/v1/auth/google/start';
const CALLBACK = '/v1/auth/google/callback';

const RATE_LIMIT_BODY = {
  statusCode: 429,
  code: 'RATE_LIMITED',
  message: 'Too many requests',
};

@Module({})
class BareModule {}

describe('auth request limit on the Google paths', () => {
  let app: INestApplication;
  let baseUrl: string;
  let frontendUrl: string | undefined;

  before(async () => {
    frontendUrl = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = 'https://cookbook.example/';

    app = await NestFactory.create(BareModule, { logger: false });
    app.getHttpAdapter().getInstance().set('trust proxy', 1);
    app.use(authBurstLimit);
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await app.close();
    if (frontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = frontendUrl;
  });

  // Every test uses its own address, so the counters do not mix.
  function get(path: string, address: string): Promise<Response> {
    return fetch(`${baseUrl}${path}`, {
      redirect: 'manual',
      headers: { 'x-forwarded-for': address },
    });
  }

  async function ninthRequest(
    path: string,
    address: string,
  ): Promise<Response> {
    for (let attempt = 1; attempt <= 8; attempt += 1) {
      const response = await get(path, address);
      // the first eight requests are not limited
      assert.equal(response.status, 404);
    }
    return await get(path, address);
  }

  function returnTo(response: Response) {
    // the browser is sent back to the app
    assert.equal(response.status, 302);
    const url = new URL(response.headers.get('location'));
    return {
      page: `${url.origin}${url.pathname}`,
      query: Object.fromEntries(url.searchParams),
    };
  }

  it('AC-20 EC-10 redirects the ninth start request and keeps the redirect', async () => {
    const response = await ninthRequest(
      `${START}?deviceId=d1&redirect=%2Fmenus`,
      '10.0.0.1',
    );

    // the login page gets the reason and the target page
    assert.deepEqual(returnTo(response), {
      page: 'https://cookbook.example/login',
      query: { google: 'rate_limited', redirect: '/menus' },
    });
  });

  it('AC-20 EC-10 redirects the ninth callback request', async () => {
    const response = await ninthRequest(
      `${CALLBACK}?state=s&code=c`,
      '10.0.0.2',
    );

    // nothing from Google is passed on
    assert.deepEqual(returnTo(response), {
      page: 'https://cookbook.example/login',
      query: { google: 'rate_limited' },
    });
  });

  it('AC-20 keeps a redirect of 2048 characters and drops a longer or repeated one', async () => {
    const longest = `/${'a'.repeat(2047)}`;

    const kept = await ninthRequest(
      `${START}?redirect=${encodeURIComponent(longest)}`,
      '10.0.0.3',
    );
    const tooLong = await get(
      `${START}?redirect=${encodeURIComponent(`${longest}a`)}`,
      '10.0.0.3',
    );
    const repeated = await get(
      `${START}?redirect=%2Fa&redirect=%2Fb`,
      '10.0.0.3',
    );

    // 2048 characters are still kept
    assert.equal(returnTo(kept).query.redirect, longest);
    // 2049 characters are dropped
    assert.deepEqual(returnTo(tooLong).query, { google: 'rate_limited' });
    // only a single string is accepted
    assert.deepEqual(returnTo(repeated).query, { google: 'rate_limited' });
  });

  it('AC-20 leaves the JSON answer of sign-in while a Google path redirects', async () => {
    const limited = await ninthRequest('/v1/auth/sign-in', '10.0.0.4');
    const google = await get(START, '10.0.0.4');

    // other auth paths keep the status
    assert.equal(limited.status, 429);
    // and the body
    assert.deepEqual(await limited.json(), RATE_LIMIT_BODY);
    // the same counter redirects a Google path
    assert.equal(returnTo(google).query.google, 'rate_limited');
  });
});
