/* eslint-disable import/first */
process.env.NODE_ENV = 'test';

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import * as bcrypt from 'bcryptjs';

import { UserRepository } from '../../user/repositories/user.repository';
import { GoogleIdentity } from '../interfaces/google-identity-provider.interface';
import { GoogleAccountRepository } from '../repositories/google-account.repository';
import {
  AuthTestContext,
  createAuthTestContext,
} from '../testing/auth-test-context.spec-support';
import { FakeModel, FakeOperation } from '../testing/fake-prisma.spec-support';
import {
  GoogleSignInError,
  GoogleSignInFailure,
} from '../types/google-sign-in-error';
import { AuthService } from './auth.service';
import { GoogleAccountService } from './google-account.service';

const EMAIL = 'cook@example.com';
const PASSWORD = 'Passw0rd1';

function identity(overrides: Partial<GoogleIdentity> = {}): GoogleIdentity {
  return {
    sub: 'google-sub-1',
    email: EMAIL,
    emailVerified: true,
    givenName: 'Olena',
    familyName: 'Kovalenko',
    ...overrides,
  };
}

describe('GoogleAccountService', () => {
  let context: AuthTestContext;
  let authService: AuthService;
  let service: GoogleAccountService;

  beforeEach(async () => {
    context = await createAuthTestContext();
    authService = context.app.get(AuthService, { strict: false });
    service = new GoogleAccountService(
      context.app.get(UserRepository, { strict: false }),
      new GoogleAccountRepository(context.prisma.client as any),
      authService,
    );
  });

  afterEach(async () => {
    await context.close();
  });

  const users = () => context.prisma.rows('user');

  /** Every table that the account rules may change. */
  const snapshot = () => ({
    user: users(),
    accessToken: context.prisma.rows('accessToken'),
    refreshToken: context.prisma.rows('refreshToken'),
    passwordResetToken: context.prisma.rows('passwordResetToken'),
  });

  async function passwordAccount(email = EMAIL) {
    return context.prisma.insert('user', {
      firstName: 'Ivan',
      email,
      password: await bcrypt.hash(PASSWORD, 4),
    });
  }

  /** A password account with sessions on two devices and a reset link. */
  async function accountInUse() {
    const user = await passwordAccount();
    for (const deviceId of ['phone', 'laptop']) {
      await authService.signIn({
        email: EMAIL,
        password: PASSWORD,
        deviceId,
      });
    }
    context.prisma.insert('passwordResetToken', {
      userId: user.id,
      tokenHash: 'reset-hash',
      expiresAt: new Date(Date.now() + 60_000),
    });
    return user;
  }

  function refusal(reason: GoogleSignInFailure) {
    return (error: unknown) => {
      // a refusal with its own reason
      assert.ok(error instanceof GoogleSignInError, String(error));
      assert.equal(error.reason, reason);
      return true;
    };
  }

  describe('a new account', () => {
    it('AC-2 EC-6 creates one linked account without a password and starts a session', async () => {
      const result = await service.signIn(
        identity({ email: '  Cook@Example.COM ' }),
        'device-1',
      );

      // one account, linked, with a normalised email and no password
      assert.equal(users().length, 1);
      assert.equal(users()[0].email, EMAIL);
      assert.equal(users()[0].googleSub, 'google-sub-1');
      assert.equal(users()[0].password, null);
      // the session belongs to that account and device
      assert.equal(result.session.user.id, users()[0].id);
      assert.deepEqual(
        context.prisma
          .rows('refreshToken')
          .map((row) => [row.userId, row.deviceId]),
        [[users()[0].id, 'device-1']],
      );
      assert.ok(result.session.tokens.accessToken);
      // no password was removed
      assert.equal(result.passwordRemoved, false);
    });

    it('AC-2 EC-5 makes one account from two first sign-ins at the same time', async () => {
      const [first, second] = await Promise.all([
        service.signIn(identity(), 'device-1'),
        service.signIn(identity(), 'device-2'),
      ]);

      // one account and one link
      assert.equal(users().length, 1);
      assert.equal(users()[0].googleSub, 'google-sub-1');
      // both people are in that account
      assert.equal(first.session.user.id, users()[0].id);
      assert.equal(second.session.user.id, users()[0].id);
    });

    const invalidEmails = [
      ['without a domain', 'cook@example'],
      ['with a space inside', 'co ok@example.com'],
      ['of 301 characters', `${'a'.repeat(289)}@example.com`],
    ];
    for (const [name, email] of invalidEmails) {
      it(`AC-2 creates nothing for an email ${name}`, async () => {
        await assert.rejects(
          service.signIn(identity({ email }), 'device-1'),
          refusal('failed'),
        );

        // no account
        assert.equal(users().length, 0);
      });
    }

    it('AC-2 accepts an email of exactly 300 characters', async () => {
      const email = `${'a'.repeat(288)}@example.com`;

      await service.signIn(identity({ email }), 'device-1');

      // the limit itself is allowed
      assert.equal(users()[0].email, email);
    });

    const names: [string, Partial<GoogleIdentity>, string, string | null][] = [
      ['the given and family name', {}, 'Olena', 'Kovalenko'],
      [
        'trimmed names',
        { givenName: '  Olena ', familyName: ' Kovalenko ' },
        'Olena',
        'Kovalenko',
      ],
      ['short names', { givenName: 'O', familyName: 'Li' }, 'O', 'Li'],
      ['no family name', { familyName: undefined }, 'Olena', null],
      ['a blank family name', { familyName: '   ' }, 'Olena', null],
      ['no given name', { givenName: undefined }, 'cook', 'Kovalenko'],
      ['a blank given name', { givenName: '  ' }, 'cook', 'Kovalenko'],
      [
        'names of 50 characters',
        { givenName: 'a'.repeat(50), familyName: 'b'.repeat(50) },
        'a'.repeat(50),
        'b'.repeat(50),
      ],
      [
        'names of 51 characters',
        { givenName: 'a'.repeat(51), familyName: 'b'.repeat(51) },
        'a'.repeat(50),
        'b'.repeat(50),
      ],
      [
        'a long email part instead of a given name',
        { givenName: undefined, email: `${'c'.repeat(60)}@example.com` },
        'c'.repeat(50),
        'Kovalenko',
      ],
    ];
    for (const [name, overrides, firstName, lastName] of names) {
      it(`AC-18 EC-16 stores ${name}`, async () => {
        await service.signIn(identity(overrides), 'device-1');

        // the stored first and last name
        assert.equal(users()[0].firstName, firstName);
        assert.equal(users()[0].lastName, lastName);
      });
    }

    it('AC-18 EC-16 does not split a character at the cut', async () => {
      await service.signIn(
        identity({ givenName: `${'a'.repeat(49)}😀tail` }),
        'device-1',
      );

      const { firstName } = users()[0];
      // at most 50 characters
      assert.ok([...firstName].length <= 50);
      assert.ok(firstName.startsWith('a'.repeat(49)));
      // no half of a surrogate pair remains
      assert.ok(!/\p{Surrogate}/u.test(firstName), firstName);
    });
  });

  describe('an existing account', () => {
    it('AC-3 EC-1 EC-7 links the identity to the account with the same email', async () => {
      const account = await passwordAccount();

      const result = await service.signIn(
        identity({ email: ' COOK@example.com ' }),
        'device-1',
        true,
      );

      // no second account, and the link is on the existing one
      assert.equal(users().length, 1);
      assert.equal(users()[0].googleSub, 'google-sub-1');
      assert.equal(result.session.user.id, account.id);
      // the name of the account is not replaced
      assert.equal(users()[0].firstName, 'Ivan');
    });

    it('AC-4 signs in to the linked account after the email at Google changed', async () => {
      const account = context.prisma.insert('user', {
        firstName: 'Ivan',
        email: EMAIL,
        googleSub: 'google-sub-1',
      });
      await passwordAccount('new@example.com');

      const result = await service.signIn(
        identity({ email: 'new@example.com' }),
        'device-1',
      );

      // the identity decides, not the email
      assert.equal(result.session.user.id, account.id);
      // neither account changes
      assert.deepEqual(
        users().map((user) => [user.email, user.googleSub]),
        [
          [EMAIL, 'google-sub-1'],
          ['new@example.com', null],
        ],
      );
    });

    it('AC-4 signs in a linked identity whose email is unconfirmed or invalid now', async () => {
      const account = context.prisma.insert('user', {
        firstName: 'Ivan',
        email: EMAIL,
        googleSub: 'google-sub-1',
      });

      const result = await service.signIn(
        identity({ email: 'not-an-email', emailVerified: false }),
        'device-1',
      );

      // the email is checked only for an identity that is not linked
      assert.equal(result.session.user.id, account.id);
      assert.equal(result.passwordRemoved, false);
    });

    it('AC-4 EC-19 keeps a password that was set after linking', async () => {
      const password = await bcrypt.hash(PASSWORD, 4);
      context.prisma.insert('user', {
        firstName: 'Ivan',
        email: EMAIL,
        password,
        googleSub: 'google-sub-1',
      });

      const result = await service.signIn(identity(), 'device-1');

      // the new password stays
      assert.equal(users()[0].password, password);
      assert.equal(result.passwordRemoved, false);
    });

    it('AC-5 EC-3 refuses an unconfirmed email that no account uses', async () => {
      await assert.rejects(
        service.signIn(identity({ emailVerified: false }), 'device-1'),
        refusal('email_unverified'),
      );

      // no account and no session
      assert.equal(users().length, 0);
      assert.equal(context.prisma.rows('refreshToken').length, 0);
    });

    it('AC-5 does not link an unconfirmed email to its account', async () => {
      await accountInUse();
      const before = snapshot();

      await assert.rejects(
        service.signIn(identity({ emailVerified: false }), 'device-1'),
        refusal('email_unverified'),
      );

      // password, sessions, reset link and empty link are untouched
      assert.deepEqual(snapshot(), before);
    });

    it('AC-19 EC-4 refuses another identity for a linked account', async () => {
      context.prisma.insert('user', {
        firstName: 'Ivan',
        email: EMAIL,
        googleSub: 'google-sub-other',
      });
      const before = snapshot();

      await assert.rejects(
        service.signIn(identity(), 'device-1'),
        refusal('identity_mismatch'),
      );

      // the account and its link stay, and no session starts
      assert.deepEqual(snapshot(), before);
    });

    it('AC-19 lets only one of two identities link at the same time', async () => {
      await passwordAccount();

      const results = await Promise.allSettled([
        service.signIn(identity({ sub: 'sub-a' }), 'device-1', true),
        service.signIn(identity({ sub: 'sub-b' }), 'device-2', true),
      ]);

      const rejected = results.filter((r) => r.status === 'rejected');
      // exactly one is refused, as a different identity
      assert.equal(rejected.length, 1);
      refusal('identity_mismatch')(
        (rejected[0] as PromiseRejectedResult).reason,
      );
      // one account with one link
      assert.equal(users().length, 1);
      assert.ok(['sub-a', 'sub-b'].includes(users()[0].googleSub));
    });
  });

  describe('linking to an account with a password', () => {
    it('asks before linking and changes nothing without agreement', async () => {
      await accountInUse();
      const before = snapshot();

      await assert.rejects(
        service.signIn(identity(), 'device-new'),
        refusal('confirm_link'),
      );

      assert.deepEqual(snapshot(), before);
    });

    it('AC-15 AC-16 EC-2 removes the password, the sessions and the reset links', async () => {
      const account = await accountInUse();
      const other = await passwordAccount('other@example.com');
      await authService.signIn({
        email: 'other@example.com',
        password: PASSWORD,
        deviceId: 'tablet',
      });

      const result = await service.signIn(identity(), 'device-new', true);

      // the password is gone
      assert.equal(users()[0].password, null);
      // only the new session is left for the account, and others are untouched
      for (const model of ['accessToken', 'refreshToken'] as const) {
        assert.deepEqual(
          context.prisma
            .rows(model)
            .map((row) => [row.userId, row.deviceId])
            .sort(),
          [
            [account.id, 'device-new'],
            [other.id, 'tablet'],
          ].sort(),
        );
      }
      // the reset link is cancelled
      assert.equal(context.prisma.rows('passwordResetToken').length, 0);
      // the result says that a password was removed
      assert.equal(result.passwordRemoved, true);
    });

    it('AC-16 reports no removed password for an account that had none, or later', async () => {
      context.prisma.insert('user', { firstName: 'Ivan', email: EMAIL });

      const linked = await service.signIn(identity(), 'device-1', true);
      const again = await service.signIn(identity(), 'device-1b', true);

      // there was nothing to remove
      assert.equal(linked.passwordRemoved, false);
      assert.equal(again.passwordRemoved, false);
    });

    it('AC-15 EC-5 links once when two sign-ins run at the same time', async () => {
      await accountInUse();

      const results = await Promise.all([
        service.signIn(identity(), 'device-1', true),
        service.signIn(identity(), 'device-2', true),
      ]);

      // one account and one link, without a password
      assert.equal(users().length, 1);
      assert.equal(users()[0].googleSub, 'google-sub-1');
      assert.equal(users()[0].password, null);
      // the password was removed once
      assert.equal(results.filter((r) => r.passwordRemoved).length, 1);
    });

    const writes: [FakeModel, FakeOperation][] = [
      ['user', 'updateMany'],
      ['accessToken', 'deleteMany'],
      ['refreshToken', 'deleteMany'],
      ['passwordResetToken', 'deleteMany'],
    ];
    for (const [model, operation] of writes) {
      it(`AC-15 EC-18 changes nothing when ${model}.${operation} fails, then links`, async () => {
        await accountInUse();
        const before = snapshot();
        context.prisma.failNext(model, operation, { inTransaction: true });

        await assert.rejects(
          service.signIn(identity(), 'device-new', true),
          /injected failure/,
        );

        // password, sessions of both devices, reset link and empty link remain
        assert.deepEqual(snapshot(), before);

        const retry = await service.signIn(identity(), 'device-new', true);

        // the next attempt links
        assert.equal(users()[0].googleSub, 'google-sub-1');
        assert.equal(retry.passwordRemoved, true);
      });
    }
  });
});
