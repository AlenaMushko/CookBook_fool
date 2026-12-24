import { Injectable } from '@nestjs/common';
import { GoogleSignInAttempt } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class GoogleSignInAttemptRepository {
  constructor(private readonly prisma: PrismaService) {}

  public async create(data: {
    expiresAt: Date;
    stateHash: string;
    nonce: string;
    codeVerifier: string;
    deviceId: string;
    redirect: string | null;
  }): Promise<void> {
    await this.prisma.googleSignInAttempt.create({ data });
  }

  public async deleteExpired(): Promise<void> {
    await this.prisma.googleSignInAttempt.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
  }

  /**
   * Uses an attempt up. Returns it only to the one caller that deleted it, and
   * only while it has not expired.
   */
  public async consume(stateHash: string): Promise<GoogleSignInAttempt | null> {
    const attempt = await this.prisma.googleSignInAttempt.findUnique({
      where: { stateHash },
    });
    if (!attempt) return null;

    const { count } = await this.prisma.googleSignInAttempt.deleteMany({
      where: { id: attempt.id },
    });

    return count === 1 && attempt.expiresAt > new Date() ? attempt : null;
  }
}
