import { createApp } from './app.js';
import { port } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './database/prisma.js';
import { logger } from './utils/logger.js';
import { startRetentionSweep } from './services/retentionService.js';
import { gracefulShutdown } from './utils/gracefulShutdown.js';

/** How long running requests get to finish on their own after a shutdown signal. */
const DRAIN_MS = 20_000;
/** After cutting the remaining connections, how long their handlers get to save. */
const SAVE_MS = 5_000;

async function main(): Promise<void> {
  await connectDatabase();

  startRetentionSweep();

  const app = createApp();
  const server = app.listen(port, '0.0.0.0', () => {
    logger.info(`Decodr API listening on port ${port}`);
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`${signal} received`);
    await gracefulShutdown(server, { drainMs: DRAIN_MS, saveMs: SAVE_MS });
    await disconnectDatabase();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error('Fatal startup error', err);
  process.exit(1);
});
