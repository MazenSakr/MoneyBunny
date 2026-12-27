/**
 * Reads the CSV that the "SMS Exporter" Android app produces:
 *   DateTime,Direction,Contact,Phone,Content,Type
 *   2024-08-26 09:14:15,Received,BanK-AlAhly,BanK-AlAhly,<body>,SMS
 * (with a free-text preamble before the header). DateTime is local time.
 */
export interface CsvSms {
  id: string;
  address: string;
  body: string;
  date: number;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (c !== '\r') field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function parseSmsExportCsv(text: string): CsvSms[] {
  const rows = parseCsv(text.replace(/^﻿/, ''));
  const headerAt = rows.findIndex((r) => r.map((x) => x.trim().toLowerCase()).includes('content'));
  if (headerAt < 0) throw new Error("This doesn't look like an SMS export (no Content column).");
  const header = rows[headerAt].map((x) => x.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  const iDate = col('datetime');
  const iDir = col('direction');
  const iContact = col('contact');
  const iPhone = col('phone');
  const iBody = col('content');
  const out: CsvSms[] = [];
  for (const r of rows.slice(headerAt + 1)) {
    if (r.length <= iBody) continue;
    if (iDir >= 0 && r[iDir] && r[iDir].toLowerCase() !== 'received') continue;
    const m = (r[iDate] ?? '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
    if (!m) continue;
    const date = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)).getTime();
    const address = (iPhone >= 0 && r[iPhone]) || (iContact >= 0 && r[iContact]) || 'unknown';
    const body = r[iBody];
    if (!body) continue;
    out.push({ id: `csv:${date}:${hash(address + body)}`, address, body, date });
  }
  return out;
}
