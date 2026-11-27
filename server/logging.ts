import { createWriteStream, mkdirSync } from 'node:fs';
import path from 'node:path';
import { format } from 'node:util';

export interface RuntimeLogger {
  close: () => Promise<void>;
}

export function configureFileLogging(filename?: string): RuntimeLogger | null {
  if (!filename) return null;
  const logPath = path.resolve(filename);
  mkdirSync(path.dirname(logPath), { recursive: true });
  const stream = createWriteStream(logPath, { flags: 'a', encoding: 'utf8' });
  stream.on('error', () => {
    // Logging must never take down the application. The launcher can still inspect process state.
  });
  const write = (level: string, args: unknown[]) => {
    stream.write('[' + new Date().toISOString() + '] [' + level + '] ' + format(...args) + '\n');
  };
  console.log = (...args: unknown[]) => write('INFO', args);
  console.info = (...args: unknown[]) => write('INFO', args);
  console.warn = (...args: unknown[]) => write('WARN', args);
  console.error = (...args: unknown[]) => write('ERROR', args);
  return {
    close: () => new Promise((resolve) => {
      stream.end(resolve);
    }),
  };
}
