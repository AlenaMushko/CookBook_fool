/**
 * In-memory stand-in for PrismaService, covering only what the auth module uses.
 * Rows are loosely typed on purpose, so that the tests do not depend on the
 * generated Prisma types.
 */
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';

export type FakeRow = Record<string, any>;

export type FakeModel =
  | 'user'
  | 'accessToken'
  | 'refreshToken'
  | 'passwordResetToken'
  | 'googleSignInAttempt';

export type FakeOperation =
  | 'findFirst'
  | 'findUnique'
  | 'create'
  | 'update'
  | 'updateMany'
  | 'delete'
  | 'deleteMany';

type Args = {
  where?: FakeRow;
  data?: FakeRow;
  select?: Record<string, boolean>;
};

type Failure = {
  model: FakeModel;
  operation: FakeOperation;
  inTransaction: boolean;
};

type Undo = (() => void)[];

const UNIQUE_FIELDS: Record<FakeModel, string[]> = {
  user: ['id', 'email', 'googleSub'],
  accessToken: ['id', 'tokenHash'],
  refreshToken: ['id', 'tokenHash'],
  passwordResetToken: ['id', 'tokenHash'],
  googleSignInAttempt: ['id', 'stateHash'],
};

const DEFAULTS: Record<FakeModel, () => FakeRow> = {
  user: () => ({
    updated: new Date(),
    lastName: null,
    password: null,
    googleSub: null,
    image: null,
    phone: null,
  }),
  accessToken: () => ({}),
  refreshToken: () => ({ updated: new Date() }),
  passwordResetToken: () => ({}),
  googleSignInAttempt: () => ({ redirect: null }),
};

const tick = (): Promise<void> =>
  new Promise((resolve) => setImmediate(resolve));

function knownError(code: string): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(`Fake storage: ${code}`, {
    code,
    clientVersion: 'fake',
  });
}

function comparable(value: unknown): unknown {
  return value instanceof Date ? value.getTime() : value;
}

function matches(row: FakeRow, where: FakeRow = {}): boolean {
  return Object.entries(where).every(([field, condition]) => {
    if (condition === undefined) return true;
    if (condition === null) return row[field] === null;
    if (typeof condition !== 'object' || condition instanceof Date) {
      return comparable(row[field]) === comparable(condition);
    }

    return Object.entries(condition as FakeRow).every(
      ([operator, expected]) => {
        if (operator === 'gt') return row[field] > (expected as any);
        if (operator === 'lt') return row[field] < (expected as any);
        throw new Error(`Fake storage: unsupported filter "${operator}"`);
      },
    );
  });
}

function pick(row: FakeRow, select?: Record<string, boolean>): FakeRow {
  if (!select) return { ...row };

  return Object.fromEntries(
    Object.keys(select)
      .filter((field) => select[field])
      .map((field) => [field, row[field]]),
  );
}

export class FakePrisma {
  private readonly tables: Record<FakeModel, FakeRow[]> = {
    user: [],
    accessToken: [],
    refreshToken: [],
    passwordResetToken: [],
    googleSignInAttempt: [],
  };

  private failures: Failure[] = [];
  private queue: Promise<unknown> = Promise.resolve();

  /** The object to provide in place of PrismaService. */
  public readonly client: Record<string, any> = {
    ...this.delegates(),
    $transaction: <T>(run: (tx: Record<string, any>) => Promise<T>) =>
      this.transaction(run),
  };

  public rows(model: FakeModel): FakeRow[] {
    return this.tables[model].map((row) => ({ ...row }));
  }

  public insert(model: FakeModel, data: FakeRow): FakeRow {
    return { ...this.add(model, data) };
  }

  /** The next matching operation throws. Each call fails only once. */
  public failNext(
    model: FakeModel,
    operation: FakeOperation,
    options: { inTransaction?: boolean } = {},
  ): void {
    this.failures.push({
      model,
      operation,
      inTransaction: options.inTransaction ?? false,
    });
  }

  private transaction<T>(
    run: (tx: Record<string, any>) => Promise<T>,
  ): Promise<T> {
    if (typeof run !== 'function') {
      throw new Error('Fake storage: only interactive transactions exist');
    }

    const result = this.queue.then(async () => {
      const undo: Undo = [];
      try {
        return await run(this.delegates(undo));
      } catch (error) {
        undo.reverse().forEach((revert) => revert());
        throw error;
      }
    });
    this.queue = result.catch(() => undefined);
    return result;
  }

  private delegates(undo?: Undo): Record<FakeModel, any> {
    const models = Object.keys(this.tables) as FakeModel[];

    return Object.fromEntries(
      models.map((model) => [model, this.delegate(model, undo)]),
    ) as Record<FakeModel, any>;
  }

  private delegate(model: FakeModel, undo?: Undo) {
    const begin = async (operation: FakeOperation): Promise<void> => {
      await tick();
      const index = this.failures.findIndex(
        (failure) =>
          failure.model === model &&
          failure.operation === operation &&
          (!failure.inTransaction || Boolean(undo)),
      );
      if (index >= 0) {
        this.failures.splice(index, 1);
        throw new Error(`injected failure: ${model}.${operation}`);
      }
    };
    const select = (where?: FakeRow) =>
      this.tables[model].filter((row) => matches(row, where));
    const find = async (operation: FakeOperation, args: Args = {}) => {
      await begin(operation);
      const row = select(args.where)[0];
      return row ? pick(row, args.select) : null;
    };
    const change = (row: FakeRow, data: FakeRow): void => {
      const next = { ...row, ...data };
      this.assertUnique(model, next, row);
      const before = { ...row };
      Object.assign(row, data);
      undo?.push(() => Object.assign(row, before));
    };
    const remove = (row: FakeRow): void => {
      const index = this.tables[model].indexOf(row);
      this.tables[model].splice(index, 1);
      undo?.push(() => this.tables[model].splice(index, 0, row));
    };

    return {
      findFirst: (args?: Args) => find('findFirst', args),
      findUnique: (args?: Args) => find('findUnique', args),
      create: async (args: Args) => {
        await begin('create');
        const row = this.add(model, args.data);
        undo?.push(() =>
          this.tables[model].splice(this.tables[model].indexOf(row), 1),
        );
        return pick(row, args.select);
      },
      update: async (args: Args) => {
        await begin('update');
        const row = select(args.where)[0];
        if (!row) throw knownError('P2025');
        change(row, args.data);
        return pick(row, args.select);
      },
      updateMany: async (args: Args) => {
        await begin('updateMany');
        const found = select(args.where);
        found.forEach((row) => change(row, args.data));
        return { count: found.length };
      },
      delete: async (args: Args) => {
        await begin('delete');
        const row = select(args.where)[0];
        if (!row) throw knownError('P2025');
        remove(row);
        return pick(row, args.select);
      },
      deleteMany: async (args: Args = {}) => {
        await begin('deleteMany');
        const found = select(args.where);
        found.forEach(remove);
        return { count: found.length };
      },
    };
  }

  private add(model: FakeModel, data: FakeRow): FakeRow {
    const row: FakeRow = {
      id: randomUUID(),
      created: new Date(),
      ...DEFAULTS[model](),
      ...Object.fromEntries(
        Object.entries(data).filter(([, value]) => value !== undefined),
      ),
    };
    this.assertUnique(model, row);
    this.tables[model].push(row);
    return row;
  }

  private assertUnique(model: FakeModel, next: FakeRow, self?: FakeRow): void {
    const taken = UNIQUE_FIELDS[model].some(
      (field) =>
        next[field] !== null &&
        next[field] !== undefined &&
        this.tables[model].some(
          (row) => row !== self && row[field] === next[field],
        ),
    );
    if (taken) throw knownError('P2002');
  }
}
