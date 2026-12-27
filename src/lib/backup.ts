import { getDocumentAsync } from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';
import { getTableName, sql } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { schema } from '../db/schema';
import { toISODate } from '../domain/dates';
import { formatAmount } from '../domain/money';
import { DB, tx } from '../services/core';
import { activity, lookups } from '../services/queries';
import { entryLabel } from '../ui/format';

const TABLES = Object.values(schema) as SQLiteTable[];
const FORMAT = 'moneybunny-backup';

export function buildBackup(db: DB) {
  const tables: Record<string, unknown[]> = {};
  for (const t of TABLES) tables[getTableName(t)] = db.all(sql`select * from ${t}`);
  return { format: FORMAT, version: 1, exportedAt: new Date().toISOString(), tables };
}

async function shareText(name: string, text: string, mimeType: string) {
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  await file.write(text);
  await shareAsync(file.uri, { mimeType, dialogTitle: name });
}

export async function exportBackup(db: DB) {
  await shareText(`moneybunny-${toISODate()}.json`, JSON.stringify(buildBackup(db)), 'application/json');
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function exportCsv(db: DB) {
  const L = lookups(db);
  const rows = activity(db, { limit: 1_000_000 });
  const header = ['id', 'date', 'time', 'type', 'title', 'amount_egp', 'wallet', 'category', 'account', 'to_account', 'contact', 'reversed', 'note'];
  const lines = rows.map(({ entry: e, reversed }) =>
    [
      e.id,
      e.occurredOn,
      new Date(e.occurredAt).toTimeString().slice(0, 5),
      e.type,
      entryLabel(e, L),
      formatAmount(e.amount, { decimals: 'always' }).replace(/,/g, ''),
      e.walletId ? L.wallet.get(e.walletId)?.name : '',
      e.categoryId ? L.category.get(e.categoryId)?.name : '',
      e.accountId ? L.account.get(e.accountId)?.name : '',
      e.toAccountId ? L.account.get(e.toAccountId)?.name : '',
      e.contactId ? L.contact.get(e.contactId)?.name : '',
      reversed ? 'yes' : '',
      e.note,
    ]
      .map(csvCell)
      .join(','),
  );
  await shareText(`moneybunny-${toISODate()}.csv`, [header.join(','), ...lines].join('\n'), 'text/csv');
}

/** Lets the user pick a backup file and returns its parsed contents (not yet applied). */
export async function pickBackup(): Promise<ReturnType<typeof buildBackup> | null> {
  const res = await getDocumentAsync({ type: ['application/json', '*/*'], copyToCacheDirectory: true });
  if (res.canceled || !res.assets?.[0]) return null;
  const text = await new File(res.assets[0].uri).text();
  const data = JSON.parse(text);
  if (data?.format !== FORMAT || typeof data.tables !== 'object') throw new Error('That file is not a MoneyBunny backup.');
  return data;
}

/** Replaces everything in the database with the backup's rows. */
export function restoreBackup(db: DB, data: ReturnType<typeof buildBackup>) {
  tx(db, (t) => {
    for (const table of TABLES) {
      const name = getTableName(table);
      t.run(sql.raw(`DELETE FROM "${name}"`));
      const rows = (data.tables[name] ?? []) as Record<string, unknown>[];
      for (const row of rows) {
        const cols = Object.keys(row);
        if (!cols.length) continue;
        t.run(sql`INSERT INTO ${sql.identifier(name)} (${sql.join(cols.map((c) => sql.identifier(c)), sql`, `)}) VALUES (${sql.join(cols.map((c) => sql`${row[c] as never}`), sql`, `)})`);
      }
    }
  });
}
