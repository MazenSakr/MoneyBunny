import { drizzle } from 'drizzle-orm/expo-sqlite';
import { openDatabaseAsync, openDatabaseSync } from 'expo-sqlite';
import { Platform } from 'react-native';
import { schema } from '../db/schema';
import type { DB } from '../services/core';

const NAME = 'moneybunny.db';
let instance: DB | null = null;

function open(): DB {
  if (!instance) {
    const sqlite = openDatabaseSync(NAME);
    sqlite.execSync('PRAGMA journal_mode = WAL;');
    instance = drizzle(sqlite, { schema }) as unknown as DB;
  }
  return instance;
}

/** On web the SQLite worker must load its WebAssembly before sync calls work (used for previews only). */
export async function initDb() {
  if (Platform.OS === 'web' && !instance) await openDatabaseAsync(NAME);
  open();
}

/** The app database. Opened on first use. */
export const db: DB = new Proxy({} as DB, {
  get(_target, prop) {
    const real = open();
    const value = Reflect.get(real as object, prop, real);
    return typeof value === 'function' ? value.bind(real) : value;
  },
});
