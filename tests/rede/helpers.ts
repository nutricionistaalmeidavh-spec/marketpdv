import type { DatabaseSync } from 'node:sqlite';
import { openDb } from '../../server/db.ts';

/** Base em memória com todas as migrations aplicadas (inclusive as de P3/P4). */
export function memoryDb(..._ignored: string[]): DatabaseSync {
  return openDb(':memory:');
}
