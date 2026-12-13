-- Sample: this dbt-style model should produce no findings.
{{ config(materialized='incremental', unique_key='event_id') }}

SELECT
    event_id,
    user_id,
    event_name,
    event_date
FROM analytics.fact_events
WHERE event_date >= DATE '2026-01-01'
  AND event_name = 'purchase'
LIMIT 1000;
