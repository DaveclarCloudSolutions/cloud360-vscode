# Changelog

## 0.5.0

- Wired to Cloud360 API v1: personal access token in VS Code SecretStorage only (no password, settings token, token logging, telemetry or device flow), token settings/check/clear commands.
- Explicit modal consent naming the selected file before any upload; 25 MB and documented extensions only; bounded processing poll; chat session with the dataset; answer text in the panel and a safe Open report link.
- Honest errors for rejected tokens, missing scopes, rate limits, storage, subscription and non-JSON API responses.
- API v1 chart/table/schema payloads are empty, so none are claimed. Connectors stay on the website. Bonus cost checker remains free, offline and ungated.

## 0.4.0

- Marketplace listing: searchable name (Cloud360 AI Dashboard & SQL Cost Checker — Snowflake, dbt, Databricks, CSV), 30 keywords, Data Science / Linters / Visualization / Machine Learning categories, new cloud-and-dashboard icon, rewritten README.
- After a scan that finds something: a **Build my dashboard** button on the result notification and at the top of the findings sidebar (free 30-day pilot, no card). The scan itself stays free, offline and ungated.
- A rating ask at most once, ever, and only after a scan found something. Dismiss it and it never comes back. No telemetry; the only state kept is a local boolean.
- Demo GIF/PNG generated from the real rules run on the sample SQL (16 findings), labelled as an illustration.
- Still not wired to a Cloud360 API: the AI report/dashboard is built in Cloud360, nothing is uploaded by the extension, and no AI answer is faked.

## 0.3.0

- Bonus cost checker expanded beyond SQL alone: 34 offline rules total.
- Python/PySpark and Databricks notebooks (`.py`, `.ipynb` code cells): `collect()`, `toPandas()`, `repartition(1)`/`coalesce(1)`, `cache()` with no `unpersist()`, whole-table reads, `SELECT *` in `spark.sql()`, queries/API calls in loops, likely-large pandas `read_csv`.
- Airflow/dbt: very frequent schedules, high retries, `catchup=True`, dbt `full_refresh`, large models not incremental.
- Terraform: large Snowflake warehouses, auto-suspend off/long, fixed Databricks clusters with no autoscaling, missing/long auto-termination, very large instance types, S3 with no lifecycle rule.
- Snowflake/Databricks YAML/JSON config: warehouse size, idle timeouts, fixed workers, large node types.
- Main product unchanged: Cloud360 chat — tell the AI what kind of report / dashboard it should build for you with your data. No telemetry, no dollar claims.

## 0.2.0

- Corrected to the real Cloud360Global product: **Cloud360: Chat With Your Data**. Connect files, spreadsheets, APIs and connectors; the chat is to tell the AI what kind of report / dashboard it should build for you with your data.
- Sidebar chat panel, right-click CSV/TSV/JSON/NDJSON, local preview, starter report/dashboard requests, copy request and open Cloud360, free 30-day pilot link.
- No public Cloud360 API exists yet, so no AI answer is faked.
- SQL Cost Checker kept as a secondary bonus feature.

## 0.1.0

- First release.
- Offline scan of the current SQL/dbt file or the whole workspace.
- 11 cost-pattern rules: SELECT *, unbounded scans, CROSS JOIN, DISTINCT + ORDER BY, functions on filter/join columns, missing date/partition filters, repeated table/CTE scans, ORDER BY without LIMIT, leading-wildcard LIKE, NOT IN subqueries, and JOINs with no ON condition.
- Findings in the Problems panel, a Cloud360 sidebar, and an Output summary.
- Scan on save (can be turned off). No telemetry, no network calls.
