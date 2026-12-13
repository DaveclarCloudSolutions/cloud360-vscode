# Cloud360 AI Dashboard & SQL Cost Checker — Snowflake, dbt, Databricks, CSV

![Cloud360 scan demo: SQL in, 16 expensive patterns with fixes out, then tell the AI what dashboard to build](images/demo.gif)

**34 checks. 60 seconds. No signup for the checker. Checker code never leaves your machine.**

- Scan the file you have open, or the whole workspace: SQL/dbt, Python/PySpark, Databricks notebooks, Airflow, Terraform, Snowflake/Databricks YAML and JSON config.
- Every finding gives the line, why it can cost you, and the fix — in Problems and the Cloud360 sidebar. No account, no telemetry, and the checker makes no network calls, and no savings or dollar figure is ever invented.
- Then build the report without the ticket queue: connect your data to Cloud360 and tell the AI what dashboard to build. **Free 30-day pilot, no card.**

Try the checker in your browser first, no install: https://www.cloud360global.com/cost-checker

## The product: tell the AI what report or dashboard to build

**Cloud360Global is chat with your data.** Connect files and data sources. Live-tested today: CSV file upload, REST API, Databricks and Snowflake. Other connectors are not claimed as proven until their live test passes.

**The chat is to tell the AI what kind of report / dashboard it should build for you with your data.**

Example: *"Build me a dashboard showing sales by region this quarter, with totals and the top 10 customers."*

It is not generic Q&A, and it is not a cloud-spend tool. The cost checker is a free bonus.

- **Cloud360 sidebar panel** in VS Code.
- Create a personal access token at https://www.cloud360global.com/settings?section=api-tokens , then run **Cloud360: Set Personal Access Token**. The token is kept only in VS Code SecretStorage — never your password, never in settings, never logged.
- **Right-click a CSV / TSV / JSON / TXT / XLSX / XLS / Parquet file** or choose one in the panel. CSV/TSV/JSON also get a local preview.
- Write what to build and click **Upload selected file and build**. A modal names the exact file first; nothing uploads without your yes. API limit: 25 MB, `.csv .xlsx .xls .json .txt .tsv .parquet`.
- The extension checks your account/workspace, uploads that one file, polls processing for about a minute, starts a chat session for the dataset, sends your request, and shows Cloud360's answer text plus **Open report on Cloud360** when the API returns a safe link.
- Connectors are created on the Cloud360 website; API v1 cannot create them from VS Code. Live-tested connectors today are Snowflake and Databricks, plus CSV file upload and REST API.
- Copy-request-for-website remains as a no-upload fallback (request and local file shape, no data rows).

## Honest limits

- API v1 returns answer text and a report URL. Its chart, table and schema payloads are empty, so this extension does not show or claim charts, tables or API schema in the panel. Local CSV/JSON preview is computed on your machine.
- No device sign-in: the API device-flow approve step is not built, so use a personal access token.
- Upload/chat need an active Cloud360 pilot or subscription and can be refused for token, scope, rate-limit (60/minute), storage or subscription reasons; the panel shows the real error. No AI answer is faked.
- No telemetry. Network calls happen only for token/account checks and the upload/chat you start. The cost checker is fully offline and ungated.

## Bonus: the 34 offline cost checks

One offline scan (current file, workspace, or on save), findings in Problems and a separate sidebar view, each with a plain explanation and fix. The scan is never gated behind an account.

- **SQL/dbt** (11 rules): `SELECT *`, full scans, cross joins, missing partition filters, repeated table scans and more.
- **Python / PySpark / Databricks notebooks** (`.py`, `.ipynb` code cells): `collect()` and `toPandas()` pulling data to the driver, `repartition(1)`/`coalesce(1)`, `cache()` with no `unpersist()`, whole-table reads with no filter, `SELECT *` in `spark.sql()`, queries/API calls inside loops, and likely-large pandas `read_csv` with no `usecols`/`chunksize`. Spark rules only fire when the file really uses Spark/Databricks.
- **Airflow and dbt:** DAGs scheduled every few minutes, high retries, `catchup=True`, dbt `full_refresh` left on, and large fact/events models built as plain tables instead of incremental.
- **Terraform** (`.tf`): X-Large+ Snowflake warehouses, auto-suspend off or very long, fixed Databricks clusters with no autoscaling, clusters with auto-termination missing or very long, very large instance/node types, and S3 buckets with no lifecycle rule.
- **Snowflake/Databricks YAML/JSON config:** large warehouse size, idle timeout off or very long, many fixed workers with no autoscaling, and very large node types.

Every finding is a pattern worth reviewing, not a bill.

## Commands

- `Cloud360 Bonus: Cost Checker: Scan Current File`
- `Cloud360 Bonus: Cost Checker: Scan Workspace`
- `Cloud360: Build a Report / Dashboard From This File`
- `Cloud360: Set Personal Access Token` / `Clear Personal Access Token`
- `Cloud360: Create Token — Open Cloud360 Settings`
- `Cloud360: Check Cloud360 Connection`
- `Cloud360: Start Free 30-Day Pilot — No Card`

Settings: `cloud360.scanOnSave` (default on, fully offline), `cloud360.maxFiles`.

## Plans

Pilot free for 30 days, no credit card. Then Individual $29/month, Business $99/month, Business Plus $199/month — https://www.cloud360global.com

Built by Daveclar Cloud Solutions.
