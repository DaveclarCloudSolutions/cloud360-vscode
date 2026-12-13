// Cloud360 API v1 client. Source: API-V1-DOCS.md supplied Dec 11, 2026.
// PAT only: never a password. The caller owns SecretStorage; this module
// never stores, logs, or returns the token. No telemetry.
export const API_BASE = 'https://www.cloud360global.com/api/v1';
export const TOKEN_SETTINGS_URL = 'https://www.cloud360global.com/settings?section=api-tokens';
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const ALLOWED_UPLOAD_EXTENSIONS = ['.csv', '.xlsx', '.xls', '.json', '.txt', '.tsv', '.parquet'] as const;

export interface FetchResponseLike {
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}
export type FetchLike = (url: string, init: {
  method: string; headers: Record<string, string>; body?: unknown;
}) => Promise<FetchResponseLike>;

export interface CurrentUser { id: number | string; email: string; plan?: string; workspaceId?: string }
export interface Workspace { id: string; name: string }
export interface Dataset { id: string; name?: string; status: string; error?: string | null }
export interface ChatAnswer { answer: string; reportId?: string; url?: string }

export class Cloud360ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
    readonly retryAfterSeconds?: number,
  ) { super(message); this.name = 'Cloud360ApiError'; }
}

export function validateUpload(fileName: string, byteLength: number): void {
  const lower = fileName.toLowerCase();
  if (!ALLOWED_UPLOAD_EXTENSIONS.some((e) => lower.endsWith(e))) {
    throw new Cloud360ApiError(`Cloud360 API uploads allow only ${ALLOWED_UPLOAD_EXTENSIONS.join(', ')}. ${fileName} was not uploaded.`);
  }
  if (byteLength > MAX_UPLOAD_BYTES) {
    throw new Cloud360ApiError(`${fileName} is over the Cloud360 API 25 MB upload limit. It was not uploaded.`);
  }
  if (byteLength <= 0) throw new Cloud360ApiError(`${fileName} is empty. It was not uploaded.`);
}

/** Only ever open a report link on Cloud360's own HTTPS site. */
export function safeReportUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'www.cloud360global.com' ? u.toString() : undefined;
  } catch { return undefined; }
}

function friendly(status: number, code: string, serverMessage: string, retryAfter?: number): string {
  const detail = serverMessage ? ` (${code}: ${serverMessage})` : ` (${code})`;
  if (status === 401) return `Cloud360 token was rejected. Create a new personal access token in Settings → API tokens, then set it again.${detail}`;
  if (status === 402 || /subscription|unpaid|payment_required|pilot.*(expired|ended)|plan.*expired/i.test(`${code} ${serverMessage}`)) {
    return `Cloud360 refused this because the account subscription or pilot is not active. Check the account on the website.${detail}`;
  }
  if (status === 403 && code === 'forbidden_scope') return `This token is missing a required scope. Create a token with datasets:read, datasets:write, chat:write and reports:read.${detail}`;
  if (status === 403) return `Cloud360 refused access to that workspace or action.${detail}`;
  if (status === 429) return `Cloud360 rate limit reached (60 requests a minute). Wait ${retryAfter ?? 'a little'}${retryAfter ? ' seconds' : ''} and try again.${detail}`;
  if (status === 503) return `Cloud360 upload storage is not available right now. Nothing was completed; try later.${detail}`;
  if (status === 404) return `Cloud360 could not find that dataset, session or report in your account.${detail}`;
  return `Cloud360 API error ${status}.${detail}`;
}

export class Cloud360Api {
  constructor(
    private readonly token: string,
    private readonly fetchFn: FetchLike = ((globalThis as unknown as { fetch: FetchLike }).fetch),
    private readonly base = API_BASE,
  ) {}

  private async request<T>(method: string, path: string, body?: unknown, json = true): Promise<T> {
    let res: FetchResponseLike;
    try {
      res = await this.fetchFn(`${this.base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: 'application/json',
          ...(body !== undefined && json ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: json ? JSON.stringify(body) : body } : {}),
      });
    } catch (e) {
      throw new Cloud360ApiError(`Could not reach Cloud360 API: ${e instanceof Error ? e.message : String(e)}`);
    }
    const text = await res.text();
    let data: unknown;
    try { data = text ? JSON.parse(text) : {}; } catch {
      // Live check Dec 11, 2026: unauthenticated /me returned the website
      // HTML, not API JSON. Never pretend that is a working API response.
      throw new Cloud360ApiError(
        `Cloud360 API did not return JSON (HTTP ${res.status}). The API route may not be deployed correctly yet.`,
        res.status, 'non_json_response');
    }
    if (!res.ok) {
      const err = (data as { error?: { code?: string; message?: string } })?.error ?? {};
      const code = err.code ?? 'api_error';
      const retry = Number(res.headers.get('retry-after'));
      const retryAfter = Number.isFinite(retry) && retry > 0 ? retry : undefined;
      throw new Cloud360ApiError(friendly(res.status, code, err.message ?? '', retryAfter), res.status, code, retryAfter);
    }
    return data as T;
  }

  async me(): Promise<CurrentUser> {
    const d = await this.request<{ user?: CurrentUser }>('GET', '/me');
    if (!d.user?.email) throw new Cloud360ApiError('Cloud360 /me response had no user.');
    return d.user;
  }

  async workspaces(): Promise<Workspace[]> {
    const d = await this.request<{ workspaces?: Workspace[] }>('GET', '/workspaces');
    if (!d.workspaces?.length || !d.workspaces[0].id) throw new Cloud360ApiError('Cloud360 returned no workspace.');
    return d.workspaces;
  }

  async uploadDataset(workspaceId: string, fileName: string, bytes: Uint8Array): Promise<Dataset> {
    validateUpload(fileName, bytes.byteLength);
    const form = new FormData();
    // Copy into a plain ArrayBuffer-backed view for Blob.
    form.append('file', new Blob([Uint8Array.from(bytes)]), fileName);
    const d = await this.request<Dataset>('POST', `/workspaces/${encodeURIComponent(workspaceId)}/datasets`, form, false);
    if (!d.id) throw new Cloud360ApiError('Cloud360 upload response had no dataset id.');
    return { ...d, id: String(d.id), status: d.status ?? 'uploading' };
  }

  async dataset(id: string): Promise<Dataset> {
    const d = await this.request<Dataset>('GET', `/datasets/${encodeURIComponent(id)}`);
    return { ...d, id: String(d.id ?? id), status: d.status ?? 'processing' };
  }

  /** Bounded polling: default 30 checks, 2 seconds apart. */
  async pollDataset(
    id: string,
    opts: { attempts?: number; delayMs?: number; sleep?: (ms: number) => Promise<void>; onStatus?: (s: string) => void } = {},
  ): Promise<Dataset> {
    const attempts = opts.attempts ?? 30;
    const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    let last: Dataset = { id, status: 'uploading' };
    for (let i = 0; i < attempts; i++) {
      last = await this.dataset(id);
      opts.onStatus?.(last.status);
      if (last.status === 'ready' || last.status === 'failed') return last;
      if (i < attempts - 1) await sleep(opts.delayMs ?? 2000);
    }
    return last; // caller tells the user it is still processing; no fake ready
  }

  async createSession(workspaceId: string, datasetIds: string[]): Promise<string> {
    const d = await this.request<{ id?: string }>(
      'POST', `/workspaces/${encodeURIComponent(workspaceId)}/chat/sessions`, { datasetIds });
    if (!d.id) throw new Cloud360ApiError('Cloud360 chat session response had no id.');
    return String(d.id);
  }

  async sendMessage(sessionId: string, message: string): Promise<ChatAnswer> {
    if (!message.trim()) throw new Cloud360ApiError('Write what report or dashboard Cloud360 should build first.');
    const d = await this.request<ChatAnswer>(
      'POST', `/chat/sessions/${encodeURIComponent(sessionId)}/messages`, { message: message.trim() });
    if (typeof d.answer !== 'string' || !d.answer.trim()) {
      throw new Cloud360ApiError('Cloud360 returned no answer text. No answer has been invented.');
    }
    return { answer: d.answer, reportId: d.reportId, url: safeReportUrl(d.url) };
  }
}
