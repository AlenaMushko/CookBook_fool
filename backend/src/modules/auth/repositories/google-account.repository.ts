import { Injectable } from '@nestjs/common';
import { Prisma, User } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';

/** A unique value is already taken, for example by a parallel sign-in. */
function isUniqueConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

@Injectable()
export class GoogleAccountRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Returns `null` when the email or the identity is already taken. */
  public async createFromGoogle(data: {
    googleSub: string;
    email: string;
    firstName: string;
    lastName: string | null;
  }): Promise<User | null> {
    try {
      return await this.prisma.user.create({ data });
    } catch (error) {
      if (isUniqueConflict(error)) return null;
      throw error;
    }
  }

  /**
   * Links the identity to an account that has none. In the same transaction it
   * removes the password, the sessions and the reset links of the account.
   */
  public async linkIdentity(
    userId: string,
    googleSub: string,
  ): Promise<{ linked: boolean; passwordRemoved: boolean }> {
    const conflict = { linked: false, passwordRemoved: false };

    try {
      return await this.prisma.$transaction(async (tx) => {
        const account = await tx.user.findFirst({
          where: { id: userId },
          select: { password: true },
        });
        const { count } = await tx.user.updateMany({
          where: { id: userId, googleSub: null },
          data: { googleSub, password: null },
        });
        if (count === 0) return conflict;

        await tx.accessToken.deleteMany({ where: { userId } });
        await tx.refreshToken.deleteMany({ where: { userId } });
        await tx.passwordResetToken.deleteMany({ where: { userId } });

        return { linked: true, passwordRemoved: Boolean(account?.password) };
      });
    } catch (error) {
      if (isUniqueConflict(error)) return conflict;
      throw error;
    }
  }
}
