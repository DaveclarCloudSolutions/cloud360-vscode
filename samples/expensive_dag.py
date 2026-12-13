from datetime import datetime, timedelta

from airflow import DAG
from airflow.operators.empty import EmptyOperator

default_args = {"retries": 8, "retry_delay": timedelta(minutes=1)}

with DAG(
    dag_id="events_every_few_minutes",
    start_date=datetime(2026, 1, 1),
    schedule="*/5 * * * *",
    catchup=True,
    default_args=default_args,
) as dag:
    EmptyOperator(task_id="run")
