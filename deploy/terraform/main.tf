terraform {
  required_version = ">= 1.6.0"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }
}

variable "project_id" {
  type = string
}

variable "region" {
  type    = string
  default = "asia-south1"
}

variable "image_uri" {
  type = string
}

provider "google" {
  project = var.project_id
  region  = var.region
}

# Least-privilege service account for Cloud Run runtime
resource "google_service_account" "khaataflow_run" {
  account_id   = "khaataflow-run"
  display_name = "KhaataFlow Cloud Run Runtime SA"
}

resource "google_project_iam_member" "aiplatform_user" {
  project = var.project_id
  role    = "roles/aiplatform.user"
  member  = "serviceAccount:${google_service_account.khaataflow_run.email}"
}

resource "google_project_iam_member" "cloudsql_client" {
  project = var.project_id
  role    = "roles/cloudsql.client"
  member  = "serviceAccount:${google_service_account.khaataflow_run.email}"
}

resource "google_project_iam_member" "secret_accessor" {
  project = var.project_id
  role    = "roles/secretmanager.secretAccessor"
  member  = "serviceAccount:${google_service_account.khaataflow_run.email}"
}

# Cloud Storage bucket for damage evidence photos (single-bucket objectAdmin scope)
resource "google_storage_bucket" "damage_photos" {
  name                        = "${var.project_id}-khaataflow-damage-photos"
  location                    = var.region
  uniform_bucket_level_access = true
  force_destroy               = false
}

resource "google_storage_bucket_iam_member" "damage_photos_admin" {
  bucket = google_storage_bucket.damage_photos.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.khaataflow_run.email}"
}

# Cloud SQL PostgreSQL instance for append-only ledger & audit tables
resource "google_sql_database_instance" "khaataflow_pg" {
  name             = "khaataflow-pg"
  database_version = "POSTGRES_16"
  region           = var.region

  settings {
    tier = "db-f1-micro"
    backup_configuration {
      enabled                        = true
      point_in_time_recovery_enabled = true
    }
  }
}

resource "google_sql_database" "khaataflow_db" {
  name     = "khaataflow"
  instance = google_sql_database_instance.khaataflow_pg.name
}

# Secret Manager containers (versions populated out-of-band)
resource "google_secret_manager_secret" "gemini_key" {
  secret_id = "khaataflow-gemini-key"
  replication {
    auto {}
  }
}

resource "google_secret_manager_secret" "supervisor_token" {
  secret_id = "khaataflow-supervisor-token"
  replication {
    auto {}
  }
}

# Cloud Run v2 service with session affinity, 3600s WebSocket timeout, min_instances = 1
resource "google_cloud_run_v2_service" "khaataflow" {
  name     = "khaataflow"
  location = var.region

  template {
    service_account = google_service_account.khaataflow_run.email
    timeout         = "3600s"
    session_affinity = true

    scaling {
      min_instance_count = 1
      max_instance_count = 10
    }

    containers {
      image = var.image_uri
      ports {
        container_port = 3000
      }
      env {
        name  = "NODE_ENV"
        value = "production"
      }
      env {
        name  = "KHAATAFLOW_LIVE_MODEL"
        value = "gemini-4-live"
      }
      env {
        name  = "GCS_BUCKET"
        value = google_storage_bucket.damage_photos.name
      }
      env {
        name = "GEMINI_API_KEY"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.gemini_key.secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "SUPERVISOR_TOKEN"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.supervisor_token.secret_id
            version = "latest"
          }
        }
      }
    }
  }
}

output "service_url" {
  value = google_cloud_run_v2_service.khaataflow.uri
}
