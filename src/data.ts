// Local, offline data preview for Cloud360: Chat With Your Data.
// This module never calls an AI model and never sends data anywhere.
// It only reads the file the user picked, describes its shape, and
// prepares a report/dashboard request the user can take into Cloud360.
// Ezekiel's definition: the chat is to tell the AI what kind of report /
// dashboard it should build for you with your data.

export interface ColumnInfo {
  name: string;
  type: 'number' | 'date' | 'boolean' | 'text' | 'empty';
  nonEmpty: number;
}

export interface DataPreview {
  fileName: string;
  format: 'CSV' | 'TSV' | 'JSON' | 'NDJSON';
  rowCount: number;
  columns: ColumnInfo[];
  sampleRows: string[][];
  note?: string;
}

export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((v) => v.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v.trim() !== '')) rows.push(row);
  return rows;
}

function inferType(values: string[]): ColumnInfo['type'] {
  const present = values.map((v) => v.trim()).filter(Boolean);
  if (!present.length) return 'empty';
  if (present.every((v) => /^(true|false|yes|no)$/i.test(v))) return 'boolean';
  if (present.every((v) => v !== '' && Number.isFinite(Number(v.replace(/[$,%]/g, ''))))) return 'number';
  if (present.every((v) => /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(Date.parse(v)))) return 'date';
  return 'text';
}

function fromRows(fileName: string, format: DataPreview['format'], headers: string[], rows: string[][], note?: string): DataPreview {
  const columns = headers.map((name, i) => {
    const values = rows.map((r) => r[i] ?? '');
    return { name: name || `column_${i + 1}`, type: inferType(values), nonEmpty: values.filter((v) => v.trim() !== '').length };
  });
  return { fileName, format, rowCount: rows.length, columns, sampleRows: rows.slice(0, 5), note };
}

function recordsToPreview(fileName: string, format: DataPreview['format'], records: unknown[], note?: string): DataPreview {
  const objects = records.filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null && !Array.isArray(r));
  if (!objects.length) {
    return fromRows(fileName, format, ['value'], records.map((r) => [String(r)]), note);
  }
  const headers = [...new Set(objects.flatMap((o) => Object.keys(o)))];
  const rows = objects.map((o) => headers.map((h) => {
    const v = o[h];
    return v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  }));
  return fromRows(fileName, format, headers, rows, note);
}

export function previewData(fileName: string, text: string): DataPreview {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.json')) {
    const parsed: unknown = JSON.parse(text);
    if (Array.isArray(parsed)) return recordsToPreview(fileName, 'JSON', parsed);
    if (typeof parsed === 'object' && parsed !== null) {
      const arrayEntry = Object.entries(parsed as Record<string, unknown>).find(([, v]) => Array.isArray(v));
      if (arrayEntry) return recordsToPreview(fileName, 'JSON', arrayEntry[1] as unknown[], `Previewing the "${arrayEntry[0]}" array inside this JSON object.`);
      return recordsToPreview(fileName, 'JSON', [parsed]);
    }
    return recordsToPreview(fileName, 'JSON', [parsed]);
  }
  if (lower.endsWith('.ndjson') || lower.endsWith('.jsonl')) {
    const records = text.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as unknown);
    return recordsToPreview(fileName, 'NDJSON', records);
  }
  const tsv = lower.endsWith('.tsv');
  const rows = parseDelimited(text, tsv ? '\t' : ',');
  if (!rows.length) throw new Error('This file is empty.');
  return fromRows(fileName, tsv ? 'TSV' : 'CSV', rows[0], rows.slice(1));
}

/** Starter report/dashboard requests based only on column names/types. Prompts, not answers. */
export function suggestedQuestions(p: DataPreview): string[] {
  const numbers = p.columns.filter((c) => c.type === 'number');
  const dates = p.columns.filter((c) => c.type === 'date');
  const text = p.columns.filter((c) => c.type === 'text');
  const out = ['Build me a dashboard from this data with the most important totals and findings.'];
  if (numbers[0] && text[0]) out.push(`Build a report showing total ${numbers[0].name} by ${text[0].name}, highest first.`);
  if (numbers[0] && dates[0]) out.push(`Build a dashboard showing how ${numbers[0].name} changes over time by ${dates[0].name}.`);
  if (numbers.length > 1) out.push(`Build a report ranking the highest and lowest ${numbers[1].name}, and explain what stands out.`);
  out.push('Build a data-quality report: missing values, duplicates, and outliers I should clean first.');
  return [...new Set(out)].slice(0, 5);
}

/**
 * Text the user can paste into Cloud360 chat after uploading the file there.
 * Deliberately contains the report/dashboard request and the file's shape only — no data rows.
 */
export function buildQuestionHandoff(p: DataPreview, question: string): string {
  return [
    question.trim(),
    '',
    `Dataset: ${p.fileName} (${p.format}, ${p.rowCount} rows)`,
    `Columns: ${p.columns.map((c) => `${c.name} (${c.type})`).join(', ')}`,
  ].join('\n');
}
