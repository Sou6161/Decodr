import { PrismaClient, type Prisma } from '@prisma/client';

/** Either the shared client or the client of an open transaction. */
export type Db = Prisma.TransactionClient;
import { isProd } from '../config/env.js';
import { logger } from '../utils/logger.js';

/** Single shared PrismaClient. */
const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: isProd ? ['warn', 'error'] : ['warn', 'error'],
  });

if (!isProd) globalForPrisma.prisma = prisma;

export async function connectDatabase(): Promise<void> {
  await prisma.$connect();
  logger.info('Database connected');
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
  logger.info('Database disconnected');
}
