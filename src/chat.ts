import * as path from 'path';
import * as vscode from 'vscode';
import { Cloud360Api, TOKEN_SETTINGS_URL, validateUpload } from './api';
import { buildQuestionHandoff, DataPreview, previewData, suggestedQuestions } from './data';

export const SITE_URL = 'https://www.cloud360global.com';
export const PILOT_URL = 'https://www.cloud360global.com/r-ya7w1p9s35';
const TOKEN_KEY = 'cloud360.personalAccessToken';

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const errText = (e: unknown): string => e instanceof Error ? e.message : String(e);
const sizeText = (n: number): string => n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

/**
 * Cloud360 sidebar: tell the AI what report/dashboard to build.
 * API v1 with a personal access token in VS Code SecretStorage only.
 * No password, no settings token, no token logging, no telemetry, no
 * device flow (its approve step is not built). A file is uploaded only
 * after an explicit modal yes naming the file. The API returns answer
 * text and a report URL; charts/tables/schema are empty in API v1, so
 * this panel does not claim them. The cost checker stays offline.
 */
export class ChatViewProvider implements vscode.WebviewViewProvider {
  static readonly viewType = 'cloud360Chat';
  private view?: vscode.WebviewView;
  private preview?: DataPreview;
  private fileUri?: vscode.Uri;
  private fileName = '';
  private fileSize = 0;
  private lastRequest = '';
  private status = '';
  private answer = '';
  private reportUrl?: string;
  private hasToken = false;
  private busy = false;

  constructor(private readonly context: vscode.ExtensionContext) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.onDidReceiveMessage(async (msg: { type: string; text?: string }) => {
      if (msg.type === 'pick') await this.pickFile();
      else if (msg.type === 'build') await this.build(msg.text ?? '');
      else if (msg.type === 'copy') await this.prepare(msg.text ?? '');
      else if (msg.type === 'suggest') { this.lastRequest = msg.text ?? ''; this.render(); }
      else if (msg.type === 'setToken') await this.setToken();
      else if (msg.type === 'tokenPage') await this.openTokenSettings();
      else if (msg.type === 'report' && this.reportUrl) await vscode.env.openExternal(vscode.Uri.parse(this.reportUrl));
      else if (msg.type === 'open') await vscode.env.openExternal(vscode.Uri.parse(SITE_URL));
      else if (msg.type === 'pilot') await vscode.env.openExternal(vscode.Uri.parse(PILOT_URL));
      else if (msg.type === 'scanSql') await vscode.commands.executeCommand('cloud360.scanFile');
    });
    void this.refreshTokenState();
    this.render();
  }

  private async refreshTokenState(): Promise<void> {
    this.hasToken = Boolean(await this.context.secrets.get(TOKEN_KEY));
    this.render();
  }

  async openTokenSettings(): Promise<void> {
    await vscode.env.openExternal(vscode.Uri.parse(TOKEN_SETTINGS_URL));
  }

  async setToken(): Promise<boolean> {
    const token = await vscode.window.showInputBox({
      title: 'Cloud360 personal access token',
      prompt: 'Paste a c360_ token from Cloud360 Settings → API tokens. It is stored only in VS Code SecretStorage. Never enter your password.',
      password: true, ignoreFocusOut: true,
      validateInput: (v) => v.trim().startsWith('c360_') ? undefined : 'A Cloud360 personal access token starts with c360_.',
    });
    if (!token) return false;
    try {
      const user = await new Cloud360Api(token.trim()).me(); // verify before storing
      await this.context.secrets.store(TOKEN_KEY, token.trim());
      this.hasToken = true;
      this.status = `Connected as ${user.email}${user.plan ? ` (${user.plan})` : ''}. Token saved in VS Code SecretStorage.`;
      this.render();
      return true;
    } catch (e) {
      this.status = `${errText(e)} Token was not saved.`;
      this.render();
      void vscode.window.showErrorMessage(this.status);
      return false;
    }
  }

  async clearToken(): Promise<void> {
    await this.context.secrets.delete(TOKEN_KEY);
    this.hasToken = false;
    this.status = 'Cloud360 token removed from this VS Code. Revoke it on the website too if it should stop working everywhere.';
    this.render();
  }

  async checkConnection(): Promise<void> {
    const token = await this.context.secrets.get(TOKEN_KEY);
    if (!token) { this.status = 'No Cloud360 token saved yet.'; this.render(); return; }
    try {
      const api = new Cloud360Api(token);
      const [user, workspaces] = [await api.me(), await api.workspaces()];
      this.status = `Connected as ${user.email}${user.plan ? ` (${user.plan})` : ''}. Workspace: ${workspaces[0].name}.`;
    } catch (e) { this.status = errText(e); }
    this.render();
    void vscode.window.showInformationMessage(this.status);
  }

  async pickFile(): Promise<void> {
    const picked = await vscode.window.showOpenDialog({
      canSelectMany: false, openLabel: 'Choose for Cloud360',
      filters: { 'Data files': ['csv', 'tsv', 'json', 'txt', 'xlsx', 'xls', 'parquet', 'ndjson', 'jsonl'] },
    });
    if (picked?.[0]) await this.loadFile(picked[0]);
  }

  async loadFile(uri: vscode.Uri): Promise<void> {
    this.answer = ''; this.reportUrl = undefined; this.preview = undefined;
    try {
      const stat = await vscode.workspace.fs.stat(uri);
      this.fileUri = uri; this.fileName = path.basename(uri.fsPath); this.fileSize = stat.size; this.status = '';
      if (/\.(csv|tsv|json|ndjson|jsonl)$/i.test(this.fileName) && stat.size <= 50 * 1024 * 1024) {
        const bytes = await vscode.workspace.fs.readFile(uri);
        this.preview = previewData(this.fileName, new TextDecoder().decode(bytes.slice(0, 5_000_000)));
        if (bytes.length > 5_000_000) this.preview.note = 'Large file: local preview uses the first 5 MB only.';
      } else {
        this.status = `${this.fileName} (${sizeText(this.fileSize)}) selected. No local preview for this type; nothing has been uploaded.`;
      }
    } catch (e) {
      this.fileUri = undefined; this.fileName = '';
      this.status = `Could not read that file: ${errText(e)}`;
    }
    await vscode.commands.executeCommand('cloud360Chat.focus');
    this.render();
  }

  private async build(request: string): Promise<void> {
    if (this.busy) return;
    const trimmed = request.trim();
    this.lastRequest = trimmed;
    if (!trimmed) { this.status = 'Write what report or dashboard Cloud360 should build first.'; this.render(); return; }
    if (!this.fileUri) { this.status = 'Choose a data file first. Connectors are added on the Cloud360 website.'; this.render(); return; }
    let token = await this.context.secrets.get(TOKEN_KEY);
    if (!token) {
      const choice = await vscode.window.showInformationMessage(
        'Cloud360 needs a personal access token. Create one in Settings → API tokens, then paste it here. Never use your password.',
        { modal: true }, 'Open token settings', 'Paste token');
      if (choice === 'Open token settings') { await this.openTokenSettings(); return; }
      if (choice !== 'Paste token' || !(await this.setToken())) return;
      token = await this.context.secrets.get(TOKEN_KEY);
      if (!token) return;
    }
    try {
      const stat = await vscode.workspace.fs.stat(this.fileUri);
      this.fileSize = stat.size;
      validateUpload(this.fileName, stat.size);
    } catch (e) { this.status = errText(e); this.render(); return; }

    const consent = await vscode.window.showWarningMessage(
      `Upload ${this.fileName} (${sizeText(this.fileSize)}) to Cloud360Global and send your request? The file contents will leave this machine. The free cost checker never uploads anything.`,
      { modal: true }, 'Upload and build');
    if (consent !== 'Upload and build') { this.status = 'Cancelled. Nothing was uploaded.'; this.render(); return; }

    this.busy = true; this.answer = ''; this.reportUrl = undefined;
    const api = new Cloud360Api(token);
    const fileUri = this.fileUri;
    try {
      const uploaded = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'Cloud360' },
        async (progress) => {
          progress.report({ message: 'checking account…' });
          await api.me();
          const workspace = (await api.workspaces())[0];
          progress.report({ message: `uploading ${this.fileName}…` });
          const bytes = await vscode.workspace.fs.readFile(fileUri);
          validateUpload(this.fileName, bytes.byteLength);
          const dataset = await api.uploadDataset(workspace.id, this.fileName, bytes);
          progress.report({ message: 'waiting for processing (up to about a minute)…' });
          const final = await api.pollDataset(dataset.id, {
            onStatus: (s) => progress.report({ message: `dataset ${s}…` }),
          });
          return { workspace, final };
        });
      if (uploaded.final.status === 'failed') {
        throw new Error(`Cloud360 processing failed for ${this.fileName}. No chat request was sent.`);
      }
      if (uploaded.final.status !== 'ready') {
        const go = await vscode.window.showWarningMessage(
          `Cloud360 still shows ${this.fileName} as ${uploaded.final.status} after bounded polling. Sending now may fail or use unprocessed data.`,
          { modal: true }, 'Send request anyway');
        if (go !== 'Send request anyway') {
          this.status = `Uploaded, still ${uploaded.final.status}. No chat request was sent. Check it on Cloud360.`;
          return;
        }
      }
      const result = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'Cloud360: building your report…' },
        async () => {
          const session = await api.createSession(uploaded.workspace.id, [uploaded.final.id]);
          return api.sendMessage(session, trimmed);
        });
      this.answer = result.answer;
      this.reportUrl = result.url;
      this.status = result.url ? 'Cloud360 answer received.' : 'Cloud360 answer received, but it returned no safe report URL.';
    } catch (e) {
      this.status = errText(e);
      void vscode.window.showErrorMessage(this.status);
    } finally {
      this.busy = false;
      this.render();
    }
  }

  private async prepare(request: string): Promise<void> {
    const trimmed = request.trim();
    if (!trimmed) return;
    this.lastRequest = trimmed;
    await vscode.env.clipboard.writeText(this.preview ? buildQuestionHandoff(this.preview, trimmed) : trimmed);
    this.status = 'Copied request (local preview shape only, no data rows) for the Cloud360 website.';
    this.render();
  }

  private render(): void {
    if (!this.view) return;
    const p = this.preview;
    const nonce = Math.random().toString(36).slice(2);
    const previewHtml = p
      ? `<section><h3>${esc(p.fileName)}</h3>
         <p>${p.format} · ${p.rowCount} rows · ${p.columns.length} columns (local preview)${p.note ? `<br>${esc(p.note)}` : ''}</p>
         <table><tr>${p.columns.map((c) => `<th>${esc(c.name)}<br><small>${c.type}</small></th>`).join('')}</tr>
         ${p.sampleRows.map((r) => `<tr>${p.columns.map((_, i) => `<td>${esc((r[i] ?? '').slice(0, 40))}</td>`).join('')}</tr>`).join('')}
         </table><h3>Tell the AI what to build</h3>
         ${suggestedQuestions(p).map((q) => `<button class="suggest" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</section>`
      : this.fileName
        ? `<p><b>${esc(this.fileName)}</b> (${sizeText(this.fileSize)}) selected. Nothing uploaded yet.</p>`
        : `<p>Pick a data file, or right-click one in the Explorer.</p>`;
    this.view.webview.html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
body{font-family:var(--vscode-font-family);color:var(--vscode-foreground);padding:10px;font-size:13px}
button{background:var(--vscode-button-background);color:var(--vscode-button-foreground);border:0;padding:7px 10px;margin:3px 0;cursor:pointer;width:100%;text-align:left}
button.secondary{background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}
button.suggest{background:var(--vscode-editorWidget-background);color:var(--vscode-foreground);border:1px solid var(--vscode-panel-border)}
textarea{width:100%;box-sizing:border-box;background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border);padding:7px}
table{border-collapse:collapse;display:block;overflow-x:auto;font-size:11px}th,td{border:1px solid var(--vscode-panel-border);padding:3px 5px;white-space:nowrap}
.status{border-left:3px solid var(--vscode-focusBorder);padding:6px 8px;margin:8px 0}.muted{opacity:.8}.answer{white-space:pre-wrap;border:1px solid var(--vscode-panel-border);padding:8px}
</style></head><body>
<h2>Cloud360: Chat With Your Data</h2>
<p><b>The chat is to tell the AI what kind of report / dashboard it should build for you with your data.</b></p>
<p class="muted">${this.hasToken ? 'Token saved in VS Code SecretStorage.' : 'No token saved. The bonus cost checker works without one.'}</p>
<button id="tokenPage" class="secondary">Create token — Cloud360 Settings</button>
<button id="setToken" class="secondary">Set personal access token</button>
<button id="pick">Choose a data file</button>
${previewHtml}
<h3>Your report / dashboard request</h3>
<textarea id="q" rows="4" placeholder="Example: Build me a dashboard showing sales by region this quarter, with totals and the top 10 customers.">${esc(this.lastRequest)}</textarea>
<button id="build" ${this.busy ? 'disabled' : ''}>Upload selected file and build</button>
<button id="copy" class="secondary">Copy request for website instead</button>
${this.status ? `<div class="status">${esc(this.status)}</div>` : ''}
${this.answer ? `<h3>Cloud360 answer</h3><div class="answer">${esc(this.answer)}</div>` : ''}
${this.reportUrl ? `<button id="report">Open report on Cloud360</button>` : ''}
<button id="open" class="secondary">Open Cloud360 — connectors and chat</button>
<button id="pilot" class="secondary">Start free 30-day pilot — no card</button>
<p class="muted">Uploads happen only after you approve the named file. API limit 25 MB: CSV, XLSX, XLS, JSON, TXT, TSV, Parquet. API v1 returns answer text and a report link; it does not return chart, table or schema data to this panel. Connectors are created on the website. No telemetry.</p>
<h3>Bonus feature</h3>
<button id="scan" class="secondary">Bonus Cost Checker — scan current file (offline)</button>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const send = (type, text) => vscode.postMessage({type, text});
for (const id of ['pick','tokenPage','setToken','open','pilot']) document.getElementById(id).onclick = () => send(id);
document.getElementById('scan').onclick = () => send('scanSql');
document.getElementById('build').onclick = () => send('build', document.getElementById('q').value);
document.getElementById('copy').onclick = () => send('copy', document.getElementById('q').value);
const report = document.getElementById('report'); if (report) report.onclick = () => send('report');
document.querySelectorAll('.suggest').forEach(b => b.onclick = () => send('suggest', b.dataset.q));
</script></body></html>`;
  }
}
