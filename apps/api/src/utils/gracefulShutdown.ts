import type { Server } from 'node:http';
import { drained, inFlight } from './inflight.js';
import { logger } from './logger.js';

/** Stops an HTTP server without losing the work it is in the middle of. */
export async function gracefulShutdown(
  server: Server,
  opts: {
    /** How long running requests get to finish on their own. */
    drainMs: number;
    /** After cutting the rest, how long their handlers get to save. */
    saveMs: number;
  },
): Promise<{ drainedCleanly: boolean }> {
  logger.info(`Shutting down — draining ${inFlight()} running request(s)`);

  server.close();
  server.closeIdleConnections();

  if (await drained(opts.drainMs)) return { drainedCleanly: true };

  logger.warn(`Drain window elapsed with ${inFlight()} request(s) still running — closing them`);
  server.closeAllConnections();
  if (!(await drained(opts.saveMs))) {
    logger.warn(`${inFlight()} request(s) did not finish saving before shutdown`);
  }
  return { drainedCleanly: false };
}
