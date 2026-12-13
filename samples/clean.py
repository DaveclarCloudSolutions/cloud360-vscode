import pandas as pd
from pyspark.sql import SparkSession
from pyspark.sql import functions as F

spark = SparkSession.builder.getOrCreate()

events = (
    spark.table("analytics.fact_events")
    .filter(F.col("event_date") >= "2026-01-01")
    .select("event_date", "region", "sales")
)
events.cache()
summary = events.groupBy("region").sum("sales")
summary.write.mode("overwrite").saveAsTable("analytics.sales_by_region")
events.unpersist()

sample = pd.read_csv("s3://data/raw_events.csv", usecols=["event_date", "region"], chunksize=50000)
