import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { schema } from '../db/schema';
import type { DB } from '../services/core';
import { migrate, seed } from '../services/setup';

export function makeDb(): DB {
  const db = drizzle(new Database(':memory:'), { schema }) as unknown as DB;
  migrate(db);
  seed(db);
  return db;
}
