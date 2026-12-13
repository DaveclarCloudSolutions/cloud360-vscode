resource "snowflake_warehouse" "analytics" {
  name           = "ANALYTICS"
  warehouse_size = "SMALL"
  auto_suspend   = 120
  auto_resume    = true
}

resource "databricks_cluster" "jobs" {
  cluster_name            = "jobs"
  node_type_id            = "i3.xlarge"
  autotermination_minutes = 30

  autoscale {
    min_workers = 1
    max_workers = 8
  }
}

resource "aws_s3_bucket" "raw_data" {
  bucket = "company-raw-data"
}

resource "aws_s3_bucket_lifecycle_configuration" "raw_data" {
  bucket = aws_s3_bucket.raw_data.id
}
