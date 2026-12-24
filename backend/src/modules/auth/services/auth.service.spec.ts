/* eslint-disable import/first */
process.env.NODE_ENV = 'test';

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import * as bcrypt from 'bcryptjs';

import {
  AuthTestContext,
  createAuthTestContext,
  setCookieValues,
} from '../testing/auth-test-context.spec-support';

const EMAIL = 'cook@example.com';
const PASSWORD = 'Passw0rd1';
const NEW_PASSWORD = 'N3wPassword';

describe('password accounts and accounts without a password', () => {
  let context: AuthTestContext;

  beforeEach(async () => {
    context = await createAuthTestContext();
  });

  afterEach(async () => {
    await context.close();
  });

  function signIn(email: string, password: string, deviceId = 'device-1') {
    return context.request('POST', '/v1/auth/sign-in', {
      body: { email, password, deviceId },
    });
  }

  function signUp(email: string, deviceId = 'device-1') {
    return context.request('POST', '/v1/auth/sign-up', {
      body: {
        firstName: 'Olena',
        lastName: 'Kovalenko',
        email,
        password: PASSWORD,
        confirmPassword: PASSWORD,
        deviceId,
      },
    });
  }

  function forgotPassword(email: string) {
    return context.request('POST', '/v1/auth/forgot-password', {
      body: { email },
    });
  }

  function resetPassword(token: string) {
    return context.request('POST', '/v1/auth/reset-password', {
      body: { token, password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD },
    });
  }

  function sentResetToken(): string {
    const link = context.emails.at(-1).context.resetLink as string;
    return new URL(link).searchParams.get('token');
  }

  function accountWithoutPassword() {
    return context.prisma.insert('user', {
      firstName: 'Olena',
      email: EMAIL,
      password: null,
      googleSub: 'google-sub-1',
    });
  }

  it('AC-11 answers a password sign-in to an account without a password like a wrong password', async () => {
    accountWithoutPassword();
    context.prisma.insert('user', {
      firstName: 'Ivan',
      email: 'ivan@example.com',
      password: await bcrypt.hash(PASSWORD, 4),
    });

    const wrongPassword = await signIn('ivan@example.com', 'Wr0ngPassword');
    const noPassword = await signIn(EMAIL, PASSWORD);

    // same status as a wrong password
    assert.equal(noPassword.status, 401);
    // same error as a wrong password
    assert.deepEqual(noPassword.body, wrongPassword.body);
    // no session starts
    assert.deepEqual(noPassword.cookies, []);
    assert.equal(context.prisma.rows('refreshToken').length, 0);
  });

  it('AC-12 registration creates the account and its session', async () => {
    const response = await signUp(' Cook@Example.com ');

    // registration succeeds
    assert.equal(response.status, 201);
    // the email is stored normalised
    assert.equal(context.prisma.rows('user')[0].email, EMAIL);
    // the session cookies are set
    assert.deepEqual(Object.keys(setCookieValues(response)).sort(), [
      'accessToken',
      'hasSession',
      'refreshToken',
    ]);
  });

  it('AC-12 registration refuses a taken email', async () => {
    await signUp(EMAIL);

    const response = await signUp(EMAIL, 'device-2');

    // a second registration is a conflict
    assert.equal(response.status, 409);
    // no second account exists
    assert.equal(context.prisma.rows('user').length, 1);
  });

  it('AC-12 password sign-in accepts only the right password', async () => {
    await signUp(EMAIL);

    const right = await signIn(' COOK@example.com ', PASSWORD, 'device-2');
    const wrong = await signIn(EMAIL, 'Wr0ngPassword');
    const unknown = await signIn('nobody@example.com', PASSWORD);

    // the right password signs in
    assert.equal(right.status, 201);
    // a wrong password is refused
    assert.equal(wrong.status, 401);
    // an unknown email gets the same answer
    assert.deepEqual(unknown.body, wrong.body);
  });

  it('AC-12 password recovery replaces the password once and ends the sessions', async () => {
    await signUp(EMAIL);
    await forgotPassword(EMAIL);
    const token = sentResetToken();

    const first = await resetPassword(token);
    const sessionsAfterReset = context.prisma.rows('refreshToken').length;
    const second = await resetPassword(token);

    // the reset succeeds
    assert.equal(first.status, 201);
    // earlier sessions are ended
    assert.equal(sessionsAfterReset, 0);
    // the link works only once
    assert.equal(second.status, 400);
    // the old password stops working
    assert.equal((await signIn(EMAIL, PASSWORD)).status, 401);
    // the new password works
    assert.equal((await signIn(EMAIL, NEW_PASSWORD)).status, 201);
  });

  it('AC-12 password recovery sends nothing for an unknown email', async () => {
    const response = await forgotPassword('nobody@example.com');

    // the answer does not reveal whether the account exists
    assert.equal(response.status, 201);
    // no email is sent
    assert.equal(context.emails.length, 0);
  });

  it('AC-17 recovery sets a first password and keeps the Google link', async () => {
    accountWithoutPassword();
    await forgotPassword(EMAIL);

    const reset = await resetPassword(sentResetToken());
    const signedIn = await signIn(EMAIL, NEW_PASSWORD);

    // the reset succeeds
    assert.equal(reset.status, 201);
    // the Google link stays
    assert.equal(context.prisma.rows('user')[0].googleSub, 'google-sub-1');
    // the new password signs in
    assert.equal(signedIn.status, 201);
  });

  it('AC-22 registration with the email of an account without a password is a conflict', async () => {
    accountWithoutPassword();

    const response = await signUp(EMAIL);

    // status "email is taken"
    assert.equal(response.status, 409);
    assert.equal(response.body.code, 'USER_EMAIL_EXISTS');
    // the account is unchanged and no second one exists
    assert.equal(context.prisma.rows('user').length, 1);
    assert.equal(context.prisma.rows('user')[0].password, null);
  });
});
