import { getDocumentAsync } from 'expo-document-picker';
import { File } from 'expo-file-system';
import { parseSmsExportCsv } from '../domain/smsCsv';
import type { DB } from '../services/core';
import { getSenders, IngestResult, setSenders } from '../services/sms';
import { ingestInChunks } from './ingestChunks';

/** Pick an "SMS Exporter" CSV and import it (only your chosen bank senders, if set). */
export async function importSmsCsv(db: DB): Promise<IngestResult | null> {
  const res = await getDocumentAsync({ type: ['text/csv', 'text/comma-separated-values', 'text/plain', '*/*'], copyToCacheDirectory: true });
  if (res.canceled || !res.assets?.[0]) return null;
  const asset = res.assets[0];
  // On web the picker hands back a browser File; on Android, a cached file URI.
  const text = asset.file ? await asset.file.text() : await new File(asset.uri).text();
  let list = parseSmsExportCsv(text);
  const chosen = getSenders(db).map((s) => s.toLowerCase());
  if (chosen.length) list = list.filter((m) => chosen.includes(m.address.toLowerCase()));
  else {
    // No sender picked yet: adopt the bank sender(s) found in the file.
    const banks = [...new Set(list.map((m) => m.address))].filter((a) => /ahly|nbe|bank/i.test(a));
    if (banks.length) {
      setSenders(db, banks);
      list = list.filter((m) => banks.includes(m.address));
    }
  }
  return ingestInChunks(db, list);
}
