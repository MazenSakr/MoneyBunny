import { hasSmsPermission, readMessages, smsAvailable } from '../../modules/sms-reader';
import type { DB } from '../services/core';
import { getSenders, IngestResult, lastScanAt, setLastScanAt } from '../services/sms';
import { ingestInChunks } from './ingestChunks';

/**
 * Pulls new messages from your chosen bank senders into the inbox.
 * `full` re-reads everything; otherwise only what's new since the last check.
 */
const EMPTY: IngestResult = { added: 0, inbox: 0, history: 0, skipped: 0 };

export async function syncSms(db: DB, opts: { full?: boolean } = {}): Promise<IngestResult> {
  if (!smsAvailable || !hasSmsPermission()) return EMPTY;
  const senders = getSenders(db);
  if (!senders.length) return EMPTY;
  const last = lastScanAt(db);
  // First check reads everything: messages from before you started the app become history.
  const since = opts.full || last == null ? 0 : last;
  const list = await readMessages(since, senders);
  const res = await ingestInChunks(db, list);
  const newest = list.reduce((m, x) => Math.max(m, x.date), last ?? 0);
  if (newest) setLastScanAt(db, newest);
  return res;
}
