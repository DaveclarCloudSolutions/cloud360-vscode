import * as vscode from 'vscode';
import { ChatViewProvider, PILOT_URL } from './chat';
import { Finding, isSupportedCostFile, scanText } from './rules';

const REVIEW_URL = 'https://www.cloud360global.com/review';
const SITE_URL = 'https://www.cloud360global.com';
const COST_GLOB = '**/*.{sql,sql.jinja,jinja,ddl,py,ipynb,tf,yaml,yml,json}';
const EXCLUDE = '{**/{node_modules,.git,target,dbt_packages,.venv,venv}/**,**/package-lock.json}';

interface FileFinding {
  uri: vscode.Uri;
  finding: Finding;
}

let diagnostics: vscode.DiagnosticCollection;
let output: vscode.OutputChannel;
let tree: FindingsTree;
let extensionContext: vscode.ExtensionContext;
const RATING_ASKED_KEY = 'cloud360.ratingAskedOnce';
const latest = new Map<string, FileFinding[]>();

function toDiagnostic(f: Finding): vscode.Diagnostic {
  const range = new vscode.Range(f.line, f.start, f.line, f.end);
  const severity =
    f.severity === 'warning'
      ? vscode.DiagnosticSeverity.Warning
      : f.severity === 'information'
        ? vscode.DiagnosticSeverity.Information
        : vscode.DiagnosticSeverity.Hint;
  const d = new vscode.Diagnostic(range, f.message, severity);
  d.source = 'Cloud360 Cost Checker (bonus)';
  d.code = { value: f.ruleId, target: vscode.Uri.parse(REVIEW_URL) };
  return d;
}

function scanDocument(doc: vscode.TextDocument): FileFinding[] {
  const items = scanText(doc.fileName, doc.getText()).map((finding) => ({ uri: doc.uri, finding }));
  diagnostics.set(doc.uri, items.map((i) => toDiagnostic(i.finding)));
  latest.set(doc.uri.toString(), items);
  tree.refresh();
  return items;
}

function isCostFile(doc: vscode.TextDocument): boolean {
  return isSupportedCostFile(doc.fileName);
}

function summarise(title: string, items: FileFinding[], fileCount: number): void {
  output.appendLine('');
  output.appendLine(`Cloud360 Cost Checker (bonus) — ${title}`);
  output.appendLine(`${items.length} pattern(s) worth reviewing in ${fileCount} file(s). Offline scan: no code left this machine, and no savings figure is claimed.`);
  const byRule = new Map<string, number>();
  for (const { finding } of items) byRule.set(`${finding.ruleId} ${finding.title}`, (byRule.get(`${finding.ruleId} ${finding.title}`) ?? 0) + 1);
  for (const [rule, count] of [...byRule.entries()].sort()) output.appendLine(`  ${count} x ${rule}`);
  for (const { uri, finding } of items) {
    output.appendLine(`  ${vscode.workspace.asRelativePath(uri)}:${finding.line + 1}  ${finding.ruleId} ${finding.title} — ${finding.fix}`);
  }
  output.appendLine(`Cloud360 main product is chat with your data — tell the AI what report/dashboard to build: https://www.cloud360global.com  Bonus cost review: ${REVIEW_URL}`);
}

/**
 * Value-moment notification, explicit scans only (never scan-on-save).
 * The free scan is ungated: findings are already shown before this runs,
 * and nothing here blocks them. No telemetry — the only state kept is a
 * local boolean so the rating ask happens at most once, ever, and only
 * after a scan actually found something.
 */
async function notifyScanResult(message: string, findingCount: number): Promise<void> {
  if (findingCount <= 0) {
    void vscode.window.showInformationMessage(message);
    return;
  }
  const build = 'Build my dashboard';
  const rate = 'Rate Cloud360';
  const actions = [build];
  const alreadyAsked = extensionContext.globalState.get<boolean>(RATING_ASKED_KEY, false);
  if (!alreadyAsked) {
    // Mark before showing: dismissed, ignored or clicked, we never ask again.
    await extensionContext.globalState.update(RATING_ASKED_KEY, true);
    actions.push(rate);
  }
  const choice = await vscode.window.showInformationMessage(
    `${message} Want this as a dashboard your team can see? Tell Cloud360 AI what to build — free 30 days, no card.`,
    ...actions
  );
  if (choice === build) {
    await vscode.env.openExternal(vscode.Uri.parse(PILOT_URL));
  } else if (choice === rate) {
    await vscode.env.openExternal(
      vscode.Uri.parse(
        `https://marketplace.visualstudio.com/items?itemName=${extensionContext.extension.id}&ssr=false#review-details`
      )
    );
  }
}

async function scanCurrentFile(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    void vscode.window.showInformationMessage('Cloud360: open a SQL, Python, notebook, Terraform, YAML or JSON file first.');
    return;
  }
  if (!isCostFile(editor.document)) {
    void vscode.window.showInformationMessage('Cloud360 bonus checker scans SQL/dbt, Python/PySpark, notebooks, Terraform, YAML and JSON files.');
    return;
  }
  const items = scanDocument(editor.document);
  summarise(vscode.workspace.asRelativePath(editor.document.uri), items, 1);
  await notifyScanResult(
    items.length
      ? `Cloud360: ${items.length} expensive pattern(s) found. See Problems and the Cloud360 sidebar.`
      : 'Cloud360: no expensive patterns found in this file.',
    items.length
  );
}

async function scanWorkspace(): Promise<void> {
  const maxFiles = vscode.workspace.getConfiguration('cloud360').get<number>('maxFiles', 500);
  const uris = await vscode.workspace.findFiles(COST_GLOB, EXCLUDE, maxFiles);
  if (!uris.length) {
    void vscode.window.showInformationMessage('Cloud360: no SQL, Python, notebook, Terraform, YAML or JSON files found in this workspace.');
    return;
  }
  const all: FileFinding[] = [];
  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Cloud360: scanning ${uris.length} file(s) offline` },
    async () => {
      for (const uri of uris) {
        try {
          all.push(...scanDocument(await vscode.workspace.openTextDocument(uri)));
        } catch {
          output.appendLine(`Skipped unreadable file: ${uri.fsPath}`);
        }
      }
    }
  );
  summarise('workspace', all, uris.length);
  output.show(true);
  await notifyScanResult(
    `Cloud360: ${all.length} expensive pattern(s) in ${uris.length} file(s). See Problems, the sidebar and Output.`,
    all.length
  );
}

class FindingsTree implements vscode.TreeDataProvider<vscode.TreeItem> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  refresh(): void {
    this.changed.fire();
  }

  getTreeItem(item: vscode.TreeItem): vscode.TreeItem {
    return item;
  }

  getChildren(): vscode.TreeItem[] {
    const items = [...latest.values()].flat();
    if (!items.length) {
      const empty = new vscode.TreeItem('No findings yet — run "Cloud360: Cost Checker: Scan Current File"');
      empty.iconPath = new vscode.ThemeIcon('search');
      const review = new vscode.TreeItem('Free Cloud360 cost review');
      review.iconPath = new vscode.ThemeIcon('link-external');
      review.command = { command: 'cloud360.openReview', title: 'Free Cloud360 cost review' };
      return [empty, review];
    }
    const rows = items.map(({ uri, finding }) => {
      const item = new vscode.TreeItem(
        `${finding.ruleId} ${finding.title}`,
        vscode.TreeItemCollapsibleState.None
      );
      item.description = `${vscode.workspace.asRelativePath(uri)}:${finding.line + 1}`;
      item.tooltip = `${finding.explanation}\n\nFix: ${finding.fix}`;
      item.iconPath = new vscode.ThemeIcon(finding.severity === 'warning' ? 'warning' : 'info');
      item.command = {
        command: 'vscode.open',
        title: 'Open finding',
        arguments: [
          uri,
          { selection: new vscode.Range(finding.line, finding.start, finding.line, finding.end) },
        ],
      };
      return item;
    });
    const dashboard = new vscode.TreeItem('Build my dashboard');
    dashboard.description = 'free 30 days, no card';
    dashboard.tooltip =
      'Connect files, APIs or connectors, then tell Cloud360 AI what report or dashboard to build with your data.';
    dashboard.iconPath = new vscode.ThemeIcon('graph');
    dashboard.command = { command: 'cloud360.openPilot', title: 'Build my dashboard' };
    const review = new vscode.TreeItem('Bonus: free Cloud360 cost review');
    review.iconPath = new vscode.ThemeIcon('link-external');
    review.command = { command: 'cloud360.openReview', title: 'Free Cloud360 cost review' };
    return [dashboard, ...rows, review];
  }
}

export function activate(context: vscode.ExtensionContext): void {
  extensionContext = context;
  diagnostics = vscode.languages.createDiagnosticCollection('cloud360');
  output = vscode.window.createOutputChannel('Cloud360');
  const chat = new ChatViewProvider(context);
  tree = new FindingsTree();

  context.subscriptions.push(
    diagnostics,
    output,
    vscode.window.registerWebviewViewProvider(ChatViewProvider.viewType, chat),
    vscode.window.registerTreeDataProvider('cloud360Findings', tree),
    vscode.commands.registerCommand('cloud360.openChat', () => vscode.commands.executeCommand('cloud360Chat.focus')),
    vscode.commands.registerCommand('cloud360.pickDataFile', () => chat.pickFile()),
    vscode.commands.registerCommand('cloud360.askAboutFile', async (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (target) await chat.loadFile(target); else await chat.pickFile();
    }),
    vscode.commands.registerCommand('cloud360.connectAccount', () => vscode.env.openExternal(vscode.Uri.parse(PILOT_URL))),
    vscode.commands.registerCommand('cloud360.setToken', () => chat.setToken()),
    vscode.commands.registerCommand('cloud360.clearToken', () => chat.clearToken()),
    vscode.commands.registerCommand('cloud360.openTokenSettings', () => chat.openTokenSettings()),
    vscode.commands.registerCommand('cloud360.checkConnection', () => chat.checkConnection()),
    vscode.commands.registerCommand('cloud360.openPilot', () => vscode.env.openExternal(vscode.Uri.parse(PILOT_URL))),
    vscode.commands.registerCommand('cloud360.scanFile', scanCurrentFile),
    vscode.commands.registerCommand('cloud360.scanWorkspace', scanWorkspace),
    vscode.commands.registerCommand('cloud360.clearFindings', () => {
      diagnostics.clear();
      latest.clear();
      tree.refresh();
    }),
    vscode.commands.registerCommand('cloud360.openReview', () => vscode.env.openExternal(vscode.Uri.parse(REVIEW_URL))),
    vscode.commands.registerCommand('cloud360.openWebsite', () => vscode.env.openExternal(vscode.Uri.parse(SITE_URL))),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (isCostFile(doc) && vscode.workspace.getConfiguration('cloud360').get<boolean>('scanOnSave', true)) {
        scanDocument(doc);
      }
    }),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      // Keep workspace findings; only drop untitled buffers.
      if (doc.isUntitled) {
        diagnostics.delete(doc.uri);
        latest.delete(doc.uri.toString());
        tree.refresh();
      }
    })
  );
}

export function deactivate(): void {
  diagnostics?.dispose();
}
