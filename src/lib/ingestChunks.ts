import { Platform } from 'react-native';
import type { DB } from '../services/core';
import { IncomingSms, ingestDetailed, IngestResult } from '../services/sms';

/**
 * Imports a large batch in small chunks, yielding between them so the UI stays
 * responsive (and the web preview's SQLite worker can free its buffers).
 * Chunks run oldest-first, so foreign-charge estimates still see earlier messages.
 */
// Web's sync SQLite allocates a buffer per call, so it needs small chunks and real pauses.
const WEB = Platform.OS === 'web';

export async function ingestInChunks(db: DB, list: IncomingSms[], size = WEB ? 5 : 100): Promise<IngestResult> {
  const sorted = [...list].sort((a, b) => a.date - b.date);
  const total: IngestResult = { added: 0, inbox: 0, history: 0, skipped: 0 };
  for (let i = 0; i < sorted.length; i += size) {
    const r = ingestDetailed(db, sorted.slice(i, i + size));
    total.added += r.added;
    total.inbox += r.inbox;
    total.history += r.history;
    total.skipped += r.skipped;
    await new Promise((resolve) => setTimeout(resolve, WEB ? 60 : 0));
  }
  return total;
}
