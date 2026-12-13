/**
 * Offline SQL/dbt cost-pattern rules for Cloud360 SQL Cost Checker.
 *
 * This module is deliberately dependency-free and has no VS Code import,
 * so the rules can be unit-tested with plain Node. It never makes a network
 * call, never sends code anywhere, and never invents a savings number:
 * every finding is a pattern worth reviewing, not a promised dollar amount.
 */

export type FindingSeverity = 'warning' | 'information' | 'hint';

export interface Finding {
  ruleId: string;
  title: string;
  message: string;
  explanation: string;
  fix: string;
  severity: FindingSeverity;
  /** 0-based line */
  line: number;
  /** 0-based start column */
  start: number;
  /** 0-based end column (exclusive) */
  end: number;
}

interface RuleMeta {
  title: string;
  explanation: string;
  fix: string;
  severity: FindingSeverity;
}

export const RULES: Record<string, RuleMeta> = {
  C360001: {
    title: 'SELECT *',
    explanation:
      'SELECT * reads every column. In Snowflake, Databricks and BigQuery you usually pay for the data scanned, so unused wide columns (text, JSON, blobs) can make a query far more expensive than it needs to be.',
    fix: 'List only the columns you actually use.',
    severity: 'warning',
  },
  C360002: {
    title: 'Unbounded scan (no WHERE, no LIMIT)',
    explanation:
      'This query reads a table with no filter and no row limit. On a large table that is a full scan every run.',
    fix: 'Add a WHERE filter (ideally on the date/partition column), or a LIMIT while exploring.',
    severity: 'warning',
  },
  C360003: {
    title: 'CROSS JOIN',
    explanation:
      'A CROSS JOIN multiplies rows: every row on the left is paired with every row on the right. A small mistake here can explode compute and warehouse cost.',
    fix: 'Confirm the cross join is intentional. If not, use an explicit JOIN ... ON with the matching keys, and filter both sides first.',
    severity: 'warning',
  },
  C360004: {
    title: 'DISTINCT together with ORDER BY',
    explanation:
      'DISTINCT forces a deduplication pass and ORDER BY forces a sort. Together on a large result they are often the slowest, most expensive part of a query — and DISTINCT is sometimes hiding a join that duplicated rows.',
    fix: 'Check whether the join keys are duplicating rows first. Keep DISTINCT only if needed, and sort only the final, filtered result.',
    severity: 'information',
  },
  C360005: {
    title: 'Function on a filter/join column',
    explanation:
      'Wrapping a column in a function in WHERE or JOIN (for example LOWER(email), DATE(created_at) or CAST(id AS STRING)) can stop the warehouse from pruning partitions/clusters and using its fast access paths.',
    fix: 'Compare the raw column to a prepared value instead, e.g. created_at >= DATE \'2026-01-01\' rather than DATE(created_at) = ...',
    severity: 'warning',
  },
  C360006: {
    title: 'Likely large table with no date/partition filter',
    explanation:
      'This looks like an events/logs/fact-style table, but the query has no date, time or partition filter. Without one, the warehouse may scan all history on every run.',
    fix: 'Filter on the partition/cluster column (often a date) so only the needed slice is scanned.',
    severity: 'information',
  },
  C360007: {
    title: 'Same table/CTE scanned repeatedly',
    explanation:
      'The same source is read several times in one query. Each scan can be billed again, and a CTE is not always materialised once.',
    fix: 'Read it once into a filtered CTE/temp result and reuse that, or combine the branches (for example with conditional aggregation).',
    severity: 'information',
  },
  C360008: {
    title: 'ORDER BY with no LIMIT',
    explanation:
      'Sorting a whole result set costs compute, and most dashboards/models do not need every row sorted.',
    fix: 'Add a LIMIT if you only need the top rows, or drop the ORDER BY and let the report sort.',
    severity: 'hint',
  },
  C360009: {
    title: 'Leading-wildcard LIKE',
    explanation:
      "A pattern like LIKE '%text' cannot use ordered/clustered access, so the warehouse generally has to check every value.",
    fix: 'Anchor the pattern if you can, filter on another column first, or use the warehouse search/text features.',
    severity: 'information',
  },
  C360010: {
    title: 'NOT IN with a subquery',
    explanation:
      'NOT IN (SELECT ...) is often slow and has a NULL trap: one NULL in the subquery can return no rows at all.',
    fix: 'Prefer NOT EXISTS, which is usually faster and NULL-safe.',
    severity: 'information',
  },
  C360011: {
    title: 'JOIN with no ON condition',
    explanation:
      'A JOIN without an ON/USING condition can behave like a cross join and multiply rows.',
    fix: 'Add the explicit join keys with ON, or write CROSS JOIN if that is truly intended.',
    severity: 'warning',
  },
};

/** Replace comments and string contents with spaces, keeping offsets/lines. */
export function maskCommentsAndStrings(sql: string, keepStrings = false): string {
  const out = sql.split('');
  const blank = (i: number) => {
    if (out[i] !== '\n' && out[i] !== '\r') out[i] = ' ';
  };
  let i = 0;
  while (i < sql.length) {
    const two = sql.slice(i, i + 2);
    if (two === '--' || two === '{#') {
      const endMarker = two === '--' ? '\n' : '#}';
      let end = sql.indexOf(endMarker, i + 2);
      if (end === -1) end = sql.length;
      for (let j = i; j < Math.min(sql.length, end + (two === '--' ? 0 : 2)); j++) blank(j);
      i = end + (two === '--' ? 0 : 2);
    } else if (two === '/*') {
      let end = sql.indexOf('*/', i + 2);
      end = end === -1 ? sql.length : end + 2;
      for (let j = i; j < end; j++) blank(j);
      i = end;
    } else if (sql[i] === "'" || sql[i] === '"') {
      const quote = sql[i];
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === quote) {
          if (sql[j + 1] === quote) { j += 2; continue; }
          j++;
          break;
        }
        j++;
      }
      if (!keepStrings) for (let k = i; k < j; k++) blank(k);
      i = j;
    } else {
      i++;
    }
  }
  return out.join('');
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return starts;
}

function locate(starts: number[], offset: number): { line: number; column: number } {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
  }
  return { line: lo, column: offset - starts[lo] };
}

interface Statement { text: string; offset: number }

function statements(masked: string): Statement[] {
  const result: Statement[] = [];
  let start = 0;
  for (let i = 0; i <= masked.length; i++) {
    if (i === masked.length || masked[i] === ';') {
      const text = masked.slice(start, i);
      if (text.trim()) result.push({ text, offset: start });
      start = i + 1;
    }
  }
  return result;
}

const LARGE_TABLE = /(^|[._])(events?|logs?|fact|clicks?|sessions?|transactions?|telemetry|pageviews?|raw|history)([._]|$)/i;
const DATE_FILTER = /\b\w*(date|time|timestamp|partition|dt|day|month|created|updated|loaded|ingested)\w*\s*(>=|<=|>|<|=|\bbetween\b|\bin\b)/i;
const FUNCTION_ON_COLUMN =
  /\b(?:where|and|or|on)\b[^;\n]{0,40}?\b(lower|upper|trim|date|to_date|date_trunc|cast|try_cast|year|month|day|substr|substring|coalesce)\s*\(\s*[A-Za-z_][\w.]*\s*(?:\)|,|as\b)/gi;

export function scanSql(sql: string): Finding[] {
  const masked = maskCommentsAndStrings(sql);
  const withStrings = maskCommentsAndStrings(sql, true);
  const starts = lineStarts(sql);
  const findings: Finding[] = [];

  const add = (ruleId: string, offset: number, length: number, detail?: string) => {
    const meta = RULES[ruleId];
    const { line, column } = locate(starts, offset);
    const lineEnd = sql.indexOf('\n', offset);
    const maxEnd = (lineEnd === -1 ? sql.length : lineEnd) - starts[line];
    findings.push({
      ruleId,
      title: meta.title,
      message: `Cloud360 ${ruleId}: ${meta.title}${detail ? ` — ${detail}` : ''}. ${meta.explanation} Fix: ${meta.fix}`,
      explanation: meta.explanation,
      fix: meta.fix,
      severity: meta.severity,
      line,
      start: column,
      end: Math.max(column + 1, Math.min(maxEnd, column + Math.max(1, length))),
    });
  };

  const each = (text: string, re: RegExp, fn: (m: RegExpExecArray) => void) => {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      fn(m);
      if (m[0].length === 0) re.lastIndex++;
    }
  };

  for (const stmt of statements(masked)) {
    const t = stmt.text;
    const base = stmt.offset;
    if (!/\bselect\b/i.test(t)) continue;

    each(t, /\bselect\s+(?:distinct\s+)?(?:[A-Za-z_]\w*\s*\.\s*)?\*/gi, (m) => add('C360001', base + m.index, m[0].length));
    each(t, /\bcross\s+join\b/gi, (m) => add('C360003', base + m.index, m[0].length));
    each(t, FUNCTION_ON_COLUMN, (m) => {
      const fnOffset = m[0].toLowerCase().lastIndexOf(m[1].toLowerCase());
      add('C360005', base + m.index + Math.max(0, fnOffset), m[1].length + 1, `${m[1].toUpperCase()}()`);
    });
    each(t, /\bnot\s+in\s*\(\s*select\b/gi, (m) => add('C360010', base + m.index, m[0].length));

    const hasWhere = /\bwhere\b/i.test(t);
    const hasLimit = /\b(limit|top\s+\d+|fetch\s+first|qualify)\b/i.test(t);
    const hasFrom = /\bfrom\b/i.test(t);
    const selectAt = t.search(/\bselect\b/i);

    if (hasFrom && !hasWhere && !hasLimit && !/\b(group\s+by|union|intersect|except)\b/i.test(t)) {
      add('C360002', base + selectAt, 6);
    }
    if (/\bdistinct\b/i.test(t) && /\border\s+by\b/i.test(t)) {
      const at = t.search(/\bdistinct\b/i);
      add('C360004', base + at, 8);
    }
    if (/\border\s+by\b/i.test(t) && !hasLimit) {
      const at = t.search(/\border\s+by\b/i);
      add('C360008', base + at, 8);
    }

    // JOIN without ON/USING before the next clause (CROSS/NATURAL excluded).
    each(t, /\b(?<!cross\s)(?<!natural\s)(?:inner\s+|left\s+(?:outer\s+)?|right\s+(?:outer\s+)?|full\s+(?:outer\s+)?)?join\s+([A-Za-z_][\w.]*|\{\{[^}]*\}\})(?:\s+(?:as\s+)?[A-Za-z_]\w*)?\s*(?=$|\bwhere\b|\bgroup\b|\border\b|\blimit\b|\bjoin\b|\bunion\b)/gi,
      (m) => add('C360011', base + m.index, Math.min(m[0].length, 24)));

    // Sources read in this statement.
    const sources = new Map<string, { count: number; first: number; label: string }>();
    each(t, /\b(?:from|join)\s+(?:\{\{\s*(?:ref|source)\s*\(|([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*))/gi, (m) => {
      if (!m[1]) return;
      const label = m[1];
      if (/^(unnest|values|lateral|table)$/i.test(label)) return;
      const key = label.toLowerCase();
      const entry = sources.get(key) ?? { count: 0, first: base + m.index, label };
      entry.count++;
      sources.set(key, entry);
    });

    for (const entry of sources.values()) {
      if (entry.count >= 3) {
        add('C360007', entry.first, 4, `${entry.label} is read ${entry.count} times`);
      }
      if (LARGE_TABLE.test(entry.label) && !DATE_FILTER.test(t)) {
        add('C360006', entry.first, 4, entry.label);
      }
    }
  }

  // Leading-wildcard LIKE needs the string contents, so use the string-keeping mask.
  each(withStrings, /\blike\s+'%/gi, (m) => add('C360009', m.index, m[0].length));

  return findings.sort((a, b) => a.line - b.line || a.start - b.start || a.ruleId.localeCompare(b.ruleId));
}

/* ------------------------------------------------------------------ *
 * Bonus cost checker, beyond SQL alone (Ezekiel, Dec 10, 2026).
 *
 * Same rules as the SQL scan: fully offline, no telemetry, no code
 * leaves the machine, no savings or dollar figure is ever claimed.
 * Only high-confidence patterns are flagged — Spark rules need a
 * Spark/Databricks context in the file, Airflow rules need an Airflow
 * context, Terraform cluster rules are read inside the resource
 * block, and config rules need the exact Snowflake/Databricks keys.
 * The main product stays Cloud360 chat: tell the AI what kind of
 * report / dashboard it should build for you with your data.
 * ------------------------------------------------------------------ */

Object.assign(RULES, {
  C360101: {
    title: 'Spark collect() pulls data to the driver',
    explanation:
      'collect() brings every row back to the driver. On a large DataFrame that can crash the driver and forces the cluster to materialise the whole result.',
    fix: 'Filter and aggregate in Spark first, then use take(n)/limit(n) if you only need a few rows, or write the result to a table/file.',
    severity: 'warning',
  },
  C360102: {
    title: 'Spark toPandas() pulls data to the driver',
    explanation:
      'toPandas() collects the whole Spark DataFrame into driver memory. Fine for a small summary, expensive and fragile for raw or fact-sized data.',
    fix: 'Aggregate/filter in Spark first so only a small summary comes back, or keep the work in Spark.',
    severity: 'warning',
  },
  C360103: {
    title: 'Single partition: repartition(1) / coalesce(1)',
    explanation:
      'Forcing one partition puts all the data through a single task. The rest of the cluster sits idle while you still pay for it, and one task can run out of memory.',
    fix: 'Remove it unless one output file is truly required — and then filter/aggregate first, or write partitioned output and let readers handle many files.',
    severity: 'warning',
  },
  C360104: {
    title: 'cache()/persist() with no unpersist()',
    explanation:
      'This file caches Spark data but never releases it. Cached data holds cluster memory for the rest of the session and can push later jobs to spill.',
    fix: 'Call unpersist() when the cached DataFrame is no longer needed, and cache only data that is reused.',
    severity: 'information',
  },
  C360105: {
    title: 'Whole table/file read with no filter',
    explanation:
      'This reads a table or dataset with no filter, limit or column selection in the read or on the variable afterwards. On a large source that is a full scan every run.',
    fix: 'Push a filter down (ideally on the date/partition column), select only the columns you use, or limit while exploring.',
    severity: 'information',
  },
  C360106: {
    title: 'SELECT * inside spark.sql()',
    explanation:
      'SELECT * reads every column, including wide text/JSON columns you may never use. In Databricks/Snowflake you pay for the data scanned.',
    fix: 'List only the columns you actually use, and add a WHERE filter on the partition/date column.',
    severity: 'warning',
  },
  C360107: {
    title: 'Query or API call inside a loop',
    explanation:
      'A query, collect/count or HTTP call inside a loop runs once per item. Hundreds of small jobs cost far more cluster time (and API calls) than one batched job.',
    fix: 'Batch it: one query with a join/IN list, a bulk API endpoint, or process the items as a DataFrame instead of one by one.',
    severity: 'warning',
  },
  C360108: {
    title: 'pandas read_csv on a likely large file, read whole',
    explanation:
      'This reads a likely large CSV (events/logs/fact/raw-style name or cloud path) fully into memory, with no usecols, chunksize or nrows.',
    fix: 'Pass usecols= for the columns you need and chunksize= (or nrows= while exploring), or read it with Spark/Cloud360 instead of one machine.',
    severity: 'information',
  },
  C360201: {
    title: 'Airflow schedule runs very often',
    explanation:
      'This DAG is scheduled every few minutes. Every run can start warehouse/cluster compute, even when no new data has arrived.',
    fix: 'Run only as often as the data really changes, or trigger on data arrival (sensor/dataset) instead of a tight clock.',
    severity: 'information',
  },
  C360202: {
    title: 'Airflow retries set high',
    explanation:
      'Many retries mean a failing task re-runs its warehouse/cluster work again and again before anyone looks at it.',
    fix: 'Keep retries low (often 1-2), add a retry delay, and alert on failure instead of paying for repeated failed runs.',
    severity: 'information',
  },
  C360203: {
    title: 'Airflow catchup=True',
    explanation:
      'catchup=True can backfill every missed interval when the DAG is unpaused or the start date changes — sometimes hundreds of paid runs at once.',
    fix: 'Set catchup=False unless a full backfill is intended, and backfill deliberately in controlled batches.',
    severity: 'warning',
  },
  C360204: {
    title: 'dbt full_refresh turned on',
    explanation:
      'full_refresh rebuilds the whole model from scratch instead of only new/changed rows. Left on, every run pays for all history.',
    fix: 'Turn full_refresh off for normal runs; use it only for a deliberate rebuild.',
    severity: 'warning',
  },
  C360205: {
    title: 'Large dbt model materialised as a plain table',
    explanation:
      'This looks like a fact/events/logs-style model built as a table with no incremental config, so dbt can rebuild all history on every run.',
    fix: 'Make it incremental (unique_key + a date/partition filter for new rows), or confirm the model is really small.',
    severity: 'information',
  },
  C360301: {
    title: 'Large Snowflake warehouse size',
    explanation:
      'X-Large and bigger warehouses burn credits fast, including while idle between queries if auto-suspend is slow.',
    fix: 'Start smaller and size up only with evidence; keep auto-suspend short and use multi-cluster scaling for concurrency instead of one huge warehouse.',
    severity: 'information',
  },
  C360302: {
    title: 'Snowflake auto-suspend off or very long',
    explanation:
      'Auto-suspend is off/zero or at least 30 minutes, so the warehouse can keep billing while nobody is querying it.',
    fix: 'Set auto_suspend to a few minutes (for example 60-300 seconds) and auto_resume on.',
    severity: 'warning',
  },
  C360303: {
    title: 'Fixed Databricks cluster with no autoscaling',
    explanation:
      'This cluster has a fixed worker count and no autoscale block, so you pay for every worker even when the job is small or waiting.',
    fix: 'Use an autoscale block with sensible min/max workers, or a job cluster sized to the job.',
    severity: 'information',
  },
  C360304: {
    title: 'Very large instance / node type',
    explanation:
      'This is a very large cloud instance or Databricks node type. Oversized nodes are a common silent cost, especially when they run all day.',
    fix: 'Check real CPU/memory use and step down a size, or autoscale so big capacity exists only while it is needed.',
    severity: 'information',
  },
  C360305: {
    title: 'S3 bucket with no lifecycle rule',
    explanation:
      'No lifecycle rule/configuration was found in this file for this bucket, so old objects and old versions can sit in full-price storage forever.',
    fix: 'Add a lifecycle configuration: expire temp/old versions and move cold data to cheaper storage classes.',
    severity: 'information',
  },
  C360306: {
    title: 'Databricks cluster may not auto-terminate',
    explanation:
      'This cluster has no autotermination_minutes, or it is set very long. A forgotten cluster bills until someone remembers to stop it.',
    fix: 'Set autotermination_minutes to something short (for example 30-60), or use job clusters that end with the job.',
    severity: 'warning',
  },
  C360401: {
    title: 'Large Snowflake warehouse size in config',
    explanation:
      'X-Large and bigger warehouses burn credits fast, including while idle between queries if auto-suspend is slow.',
    fix: 'Start smaller and size up only with evidence; keep auto-suspend short.',
    severity: 'information',
  },
  C360402: {
    title: 'Auto-suspend / auto-termination off or very long in config',
    explanation:
      'Auto-suspend or auto-termination is off/zero or very long, so compute can keep billing while nobody is using it.',
    fix: 'Set a short idle timeout (minutes, not hours) and let it resume on demand.',
    severity: 'warning',
  },
  C360403: {
    title: 'Many fixed workers, no autoscaling in config',
    explanation:
      'This config fixes a large worker count with no autoscale settings, so every worker is paid for even when the work is small.',
    fix: 'Add autoscale min/max workers, or size a job cluster to the job.',
    severity: 'information',
  },
  C360404: {
    title: 'Very large node / instance type in config',
    explanation:
      'This is a very large Databricks node or cloud instance type. Oversized nodes are a common silent cost, especially when they run all day.',
    fix: 'Check real CPU/memory use and step down a size, or autoscale.',
    severity: 'information',
  },
} as Record<string, RuleMeta>);

type Adder = (ruleId: string, offset: number, length: number, detail?: string) => void;

function makeAdder(text: string, findings: Finding[]): Adder {
  const starts = lineStarts(text);
  return (ruleId, offset, length, detail) => {
    const meta = RULES[ruleId];
    const safe = Math.max(0, Math.min(offset, Math.max(0, text.length - 1)));
    const { line, column } = locate(starts, safe);
    const lineEnd = text.indexOf('\n', safe);
    const maxEnd = (lineEnd === -1 ? text.length : lineEnd) - starts[line];
    findings.push({
      ruleId,
      title: meta.title,
      message: `Cloud360 ${ruleId}: ${meta.title}${detail ? ` — ${detail}` : ''}. ${meta.explanation} Fix: ${meta.fix}`,
      explanation: meta.explanation,
      fix: meta.fix,
      severity: meta.severity,
      line,
      start: column,
      end: Math.max(column + 1, Math.min(Math.max(maxEnd, column + 1), column + Math.max(1, length))),
    });
  };
}

function eachMatch(text: string, re: RegExp, fn: (m: RegExpExecArray) => void): void {
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    fn(m);
    if (m[0].length === 0) re.lastIndex++;
  }
}

function sortFindings(findings: Finding[]): Finding[] {
  return findings.sort((a, b) => a.line - b.line || a.start - b.start || a.ruleId.localeCompare(b.ruleId));
}

/** Blank Python/YAML/Terraform comments, keeping strings and offsets. */
function maskHashComments(text: string): string {
  const out = text.split('');
  let i = 0;
  while (i < text.length) {
    const three = text.slice(i, i + 3);
    if (three === '"""' || three === "'''") {
      const end = text.indexOf(three, i + 3);
      i = end === -1 ? text.length : end + 3;
    } else if (text[i] === '"' || text[i] === "'") {
      const quote = text[i];
      i++;
      while (i < text.length && text[i] !== quote && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1;
      i++;
    } else if (text[i] === '#' || text.slice(i, i + 2) === '//') {
      let end = text.indexOf('\n', i);
      if (end === -1) end = text.length;
      for (let j = i; j < end; j++) out[j] = ' ';
      i = end;
    } else {
      i++;
    }
  }
  return out.join('');
}

interface Block { text: string; offset: number; firstLine: number }

/** Logical Python statements: join bracket/backslash/dot continuations. */
function pythonBlocks(text: string): Block[] {
  const lines = text.split('\n');
  const starts = lineStarts(text);
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].trim()) { i++; continue; }
    const first = i;
    let depth = 0;
    const parts: string[] = [];
    while (i < lines.length) {
      const line = lines[i];
      parts.push(line);
      for (const ch of line) {
        if ('([{'.includes(ch)) depth++;
        else if (')]}'.includes(ch)) depth = Math.max(0, depth - 1);
      }
      i++;
      const next = (lines[i] ?? '').trim();
      if (depth <= 0 && !line.trimEnd().endsWith('\\') && !next.startsWith('.')) break;
    }
    blocks.push({ text: parts.join('\n'), offset: starts[first], firstLine: first });
  }
  return blocks;
}

export function scanPython(code: string): Finding[] {
  const text = maskHashComments(code);
  const findings: Finding[] = [];
  const add = makeAdder(code, findings);
  const spark = /\b(pyspark|SparkSession|spark\s*\.|databricks|dbutils)\b/.test(text);
  const airflow = /\b(airflow|DAG\s*\(|default_args|schedule_interval)\b/.test(text);

  if (spark) {
    eachMatch(text, /\.\s*collect\s*\(\s*\)/g, (m) => add('C360101', m.index + 1, m[0].length - 1));
    eachMatch(text, /\.\s*(?:toPandas|to_pandas)\s*\(/g, (m) => add('C360102', m.index + 1, m[0].length - 1));
    eachMatch(text, /\.\s*(?:repartition|coalesce)\s*\(\s*1\s*\)/g, (m) => add('C360103', m.index + 1, m[0].length - 1));
    if (!/\.\s*unpersist\s*\(/.test(text)) {
      eachMatch(text, /\.\s*(?:cache|persist)\s*\(/g, (m) => add('C360104', m.index + 1, m[0].length - 1));
    }
  }

  for (const block of pythonBlocks(text)) {
    const b = block.text;
    if (spark && /\bspark\s*\.\s*sql\s*\(/i.test(b) && /\bselect\s+(?:distinct\s+)?(?:[A-Za-z_]\w*\s*\.\s*)?\*/i.test(b)) {
      const at = b.search(/\bselect\b/i);
      add('C360106', block.offset + Math.max(0, at), 8);
    }
    const readAt = b.search(/\bspark\s*\.\s*(?:table\s*\(|read\s*\.\s*(?:table|parquet|csv|json|jdbc|delta)\s*\(|read\s*\.\s*format\s*\([^)]*\)\s*(?:\.\s*\w+\s*\([^)]*\)\s*)*\.\s*load\s*\()/i);
    if (spark && readAt >= 0 && !/\.\s*(?:filter|where|limit|select|head|sample)\s*\(/.test(b)) {
      const assigned = b.match(/^\s*([A-Za-z_]\w*)\s*=(?!=)/)?.[1];
      const laterNarrowed = assigned
        ? new RegExp(`\\b${assigned}\\s*(?:=\\s*${assigned}\\s*)?\\.\\s*(?:filter|where|limit|select)\\s*\\(`).test(
            text.slice(block.offset + b.length)
          )
        : false;
      if (!laterNarrowed) add('C360105', block.offset + readAt, 10);
    }
    const csvAt = b.search(/\b(?:pd|pandas)\s*\.\s*read_csv\s*\(/);
    if (
      csvAt >= 0 &&
      !/\b(?:usecols|chunksize|nrows)\s*=/.test(b) &&
      /(events?|logs?|fact|raw|history|telemetry|transactions?|s3:\/\/|gs:\/\/|abfss:\/\/|https?:\/\/)/i.test(b)
    ) {
      add('C360108', block.offset + csvAt, 11);
    }
  }

  // Query/API call inside a for/while body (indentation based).
  const lines = text.split('\n');
  const starts = lineStarts(text);
  for (let i = 0; i < lines.length; i++) {
    const loop = lines[i].match(/^(\s*)(?:for\s+.+\s+in\s+.+:|while\s+.+:)\s*$/);
    if (!loop) continue;
    const indent = loop[1].length;
    for (let j = i + 1; j < lines.length; j++) {
      if (!lines[j].trim()) continue;
      const lineIndent = lines[j].match(/^\s*/)?.[0].length ?? 0;
      if (lineIndent <= indent) break;
      const call = lines[j].search(
        /\b(?:requests\s*\.\s*(?:get|post|put|patch|delete)|spark\s*\.\s*sql|urllib\.request\.urlopen)\s*\(|\.\s*(?:collect|count)\s*\(\s*\)/
      );
      if (call >= 0 && (spark || /requests|urllib/.test(lines[j]))) {
        add('C360107', starts[j] + call, 12);
      }
    }
  }

  if (airflow) {
    eachMatch(text, /\b(?:schedule|schedule_interval)\s*=\s*(?:['"](\*|\*\/(\d+))\s+\*\s+\*\s+\*\s+\*['"]|timedelta\s*\(\s*(?:seconds\s*=\s*\d+|minutes\s*=\s*(\d+)))/g, (m) => {
      const every = m[2] ? Number(m[2]) : m[3] ? Number(m[3]) : 1;
      if (m[1] === '*' || every < 15) add('C360201', m.index, Math.min(m[0].length, 30));
    });
    eachMatch(text, /['"]?retries['"]?\s*[:=]\s*(\d+)/g, (m) => {
      if (Number(m[1]) >= 5) add('C360202', m.index, m[0].length, `retries=${m[1]}`);
    });
    eachMatch(text, /\bcatchup\s*=\s*True\b/g, (m) => add('C360203', m.index, m[0].length));
  }

  return sortFindings(findings);
}

export function scanNotebook(raw: string): Finding[] {
  let parsed: { cells?: Array<{ cell_type?: string; source?: string | string[] }> };
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const rawLines = raw.split('\n');
  const findings: Finding[] = [];
  for (const cell of parsed.cells ?? []) {
    if (cell.cell_type !== 'code') continue;
    const source = Array.isArray(cell.source) ? cell.source.join('') : cell.source ?? '';
    const cellLines = source.split('\n');
    for (const f of scanPython(source)) {
      // Point at the raw JSON line holding that code line, when findable.
      const needle = JSON.stringify((cellLines[f.line] ?? '').trim()).slice(1, -1);
      const rawLine = needle ? rawLines.findIndex((l) => l.includes(needle)) : -1;
      findings.push({
        ...f,
        line: rawLine >= 0 ? rawLine : 0,
        start: rawLine >= 0 ? Math.max(0, rawLines[rawLine].indexOf(needle)) : 0,
        end: rawLine >= 0 ? Math.max(1, rawLines[rawLine].length) : 1,
        message: `${f.message} (Notebook code cell.)`,
      });
    }
  }
  return sortFindings(findings);
}

const LARGE_WAREHOUSE = /\b(?:2X|3X|4X|5X|6X|X)-?LARGE\b/i;
const LARGE_INSTANCE = /(?:8xlarge|12xlarge|16xlarge|18xlarge|24xlarge|32xlarge|metal|_D(?:32|48|64|96)|_E(?:32|48|64|96)|_F(?:32|48|64|72))/i;

function resourceBlocks(text: string): Array<{ type: string; text: string; offset: number }> {
  const blocks: Array<{ type: string; text: string; offset: number }> = [];
  eachMatch(text, /\bresource\s+"([A-Za-z0-9_]+)"\s+"[A-Za-z0-9_-]+"\s*\{/g, (m) => {
    let depth = 0;
    let i = m.index + m[0].length - 1;
    for (; i < text.length; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}' && --depth === 0) { i++; break; }
    }
    blocks.push({ type: m[1], text: text.slice(m.index, i), offset: m.index });
  });
  return blocks;
}

export function scanTerraform(code: string): Finding[] {
  const text = maskHashComments(code);
  const findings: Finding[] = [];
  const add = makeAdder(code, findings);

  eachMatch(text, /\bwarehouse_size\s*=\s*"([^"]+)"/g, (m) => {
    if (LARGE_WAREHOUSE.test(m[1])) add('C360301', m.index, m[0].length, m[1]);
  });
  eachMatch(text, /\bauto_suspend\s*=\s*(null|\d+)/g, (m) => {
    if (m[1] === 'null' || Number(m[1]) === 0 || Number(m[1]) >= 1800) add('C360302', m.index, m[0].length, m[1]);
  });
  eachMatch(text, /\b(?:instance_type|node_type_id|driver_node_type_id)\s*=\s*"([^"]+)"/g, (m) => {
    if (LARGE_INSTANCE.test(m[1])) add('C360304', m.index, m[0].length, m[1]);
  });

  for (const block of resourceBlocks(text)) {
    if (block.type === 'databricks_cluster') {
      const workers = block.text.match(/\bnum_workers\s*=\s*(\d+)/);
      if (workers && Number(workers[1]) >= 4 && !/\bautoscale\s*\{/.test(block.text)) {
        add('C360303', block.offset + (workers.index ?? 0), workers[0].length, `${workers[1]} fixed workers`);
      }
      const term = block.text.match(/\bautotermination_minutes\s*=\s*(\d+)/);
      if (!term) add('C360306', block.offset, 8, 'no autotermination_minutes');
      else if (Number(term[1]) === 0 || Number(term[1]) > 120) {
        add('C360306', block.offset + (term.index ?? 0), term[0].length, `${term[1]} minutes`);
      }
    }
    if (block.type === 'aws_s3_bucket' && !/lifecycle_(?:rule|configuration)/.test(text)) {
      add('C360305', block.offset, 8);
    }
  }
  return sortFindings(findings);
}

export function scanConfig(code: string, isYaml: boolean): Finding[] {
  const text = isYaml ? maskHashComments(code) : code;
  const findings: Finding[] = [];
  const add = makeAdder(code, findings);

  if (isYaml) {
    eachMatch(text, /(?:^|\s)\+?full_refresh\s*:\s*(?:true|True|yes)\b/gm, (m) =>
      add('C360204', m.index + m[0].indexOf('full_refresh') - (m[0].includes('+full') ? 1 : 0), 18)
    );
    const lines = text.split('\n');
    const starts = lineStarts(text);
    for (let i = 0; i < lines.length; i++) {
      const name = lines[i].match(/^\s*-\s*name\s*:\s*["']?([A-Za-z_][\w]*)/)?.[1];
      if (!name || !LARGE_TABLE.test(name)) continue;
      const window = lines.slice(i, i + 12).join('\n');
      const tableAt = window.search(/\+?materialized\s*:\s*["']?table\b/);
      if (tableAt >= 0 && !/incremental/.test(window)) {
        add('C360205', starts[i] + tableAt, 20, name);
      }
    }
  }

  eachMatch(text, /["']?warehouse_size["']?\s*[:=]\s*["']([^"']+)["']/g, (m) => {
    if (LARGE_WAREHOUSE.test(m[1])) add('C360401', m.index, m[0].length, m[1]);
  });
  eachMatch(text, /["']?(auto_suspend|autotermination_minutes)["']?\s*[:=]\s*(null|0|\d+)/g, (m) => {
    const value = m[2] === 'null' ? 0 : Number(m[2]);
    const long = m[1] === 'auto_suspend' ? value >= 1800 : value > 120;
    if (value === 0 || long) add('C360402', m.index, m[0].length, `${m[1]}=${m[2]}`);
  });
  if (!/autoscale/.test(text)) {
    eachMatch(text, /["']?num_workers["']?\s*[:=]\s*(\d+)/g, (m) => {
      if (Number(m[1]) >= 10) add('C360403', m.index, m[0].length, `${m[1]} fixed workers`);
    });
  }
  eachMatch(text, /["']?(?:instance_type|node_type_id|driver_node_type_id)["']?\s*[:=]\s*["']([^"']+)["']/g, (m) => {
    if (LARGE_INSTANCE.test(m[1])) add('C360404', m.index, m[0].length, m[1]);
  });
  return sortFindings(findings);
}

export const SUPPORTED_COST_EXTENSIONS = ['sql', 'jinja', 'ddl', 'py', 'ipynb', 'tf', 'yaml', 'yml', 'json'] as const;

export function isSupportedCostFile(fileName: string): boolean {
  if (/(^|\/)package-lock\.json$/i.test(fileName)) return false;
  return /\.(sql\.jinja|sql|jinja|ddl|py|ipynb|tf|yaml|yml|json)$/i.test(fileName);
}

/** Bonus cost scan for one file, chosen by extension. Offline only. */
export function scanText(fileName: string, text: string): Finding[] {
  const name = fileName.toLowerCase();
  if (/(^|\/)package-lock\.json$/.test(name)) return [];
  if (/\.(sql\.jinja|sql|jinja|ddl)$/.test(name)) {
    const findings = scanSql(text);
    const add = makeAdder(text, findings);
    eachMatch(maskCommentsAndStrings(text, true), /\bfull_refresh\s*=\s*(?:true|True)\b/g, (m) =>
      add('C360204', m.index, m[0].length)
    );
    return sortFindings(findings);
  }
  if (name.endsWith('.py')) return scanPython(text);
  if (name.endsWith('.ipynb')) return scanNotebook(text);
  if (name.endsWith('.tf')) return scanTerraform(text);
  if (/\.(yaml|yml)$/.test(name)) return scanConfig(text, true);
  if (name.endsWith('.json')) return scanConfig(text, false);
  return [];
}
