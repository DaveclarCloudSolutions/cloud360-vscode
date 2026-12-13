resource "snowflake_warehouse" "analytics" {
  name           = "ANALYTICS"
  warehouse_size = "2X-LARGE"
  auto_suspend   = 3600
  auto_resume    = true
}

resource "databricks_cluster" "always_on" {
  cluster_name = "always-on"
  node_type_id = "i3.8xlarge"
  num_workers  = 12
}

resource "aws_s3_bucket" "raw_data" {
  bucket = "company-raw-data"
}
