import 'dotenv/config';
import { createApp } from './app.ts';
import { configureFileLogging } from './logging.ts';
import type { EventEmitter } from 'node:events';

const port = Number(process.env.PORT) || 8787;
const logger = configureFileLogging(process.env.LISTING_STUDIO_LOG_FILE);
const app = createApp();
const server = app.listen(port, '127.0.0.1', () => {
  console.log('Taobao Listing Studio API: http://127.0.0.1:' + port);
});

let stopping = false;
let finished = false;
let forceTimer: NodeJS.Timeout | undefined;

async function finish(exitCode: number) {
  if (finished) return;
  finished = true;
  if (forceTimer) clearTimeout(forceTimer);
  if (logger) await logger.close();
  process.exit(exitCode);
}

function shutdown() {
  if (stopping) return;
  stopping = true;
  console.log('Shutdown requested; waiting for active requests to finish.');
  forceTimer = setTimeout(() => {
    console.warn('Graceful shutdown timed out; exiting now.');
    void finish(0);
  }, 10_000);
  forceTimer.unref();
  server.close((error) => {
    if (error) console.error(error);
    else console.log('Taobao Listing Studio stopped.');
    void finish(error ? 1 : 0);
  });
  server.closeIdleConnections();
}

(app as unknown as EventEmitter).on('shutdown', shutdown);
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
