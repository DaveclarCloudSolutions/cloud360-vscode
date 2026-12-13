import pandas as pd
import requests
from pyspark.sql import SparkSession

spark = SparkSession.builder.getOrCreate()

events = spark.table("analytics.fact_events")
rows = events.collect()
pdf = events.toPandas()
events.repartition(1).write.parquet("/tmp/events")
events.cache()
wide = spark.sql("SELECT * FROM analytics.fact_events")
big = pd.read_csv("s3://data/raw_events.csv")

for customer_id in customer_ids:
    result = spark.sql(f"SELECT id FROM orders WHERE customer_id = {customer_id}")
    requests.get(f"https://api.example.com/customers/{customer_id}")
