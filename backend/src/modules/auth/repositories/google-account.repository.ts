/* eslint-disable @typescript-eslint/no-unused-vars -- stub, remove with the implementation */
import { Injectable } from '@nestjs/common';
import { User } from '@prisma/client';

import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class GoogleAccountRepository {
  constructor(private readonly prisma: PrismaService) {}

  public async createFromGoogle(_data: {
    googleSub: string;
    email: string;
    firstName: string;
    lastName: string | null;
  }): Promise<User | null> {
    throw new Error('NOT_IMPLEMENTED');
  }

  public async linkIdentity(
    _userId: string,
    _googleSub: string,
  ): Promise<{ linked: boolean; passwordRemoved: boolean }> {
    throw new Error('NOT_IMPLEMENTED');
  }
}
