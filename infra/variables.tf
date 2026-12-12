variable "aws_region" {
  description = "AWS region for the WeatherIoT lab."
  type        = string
  default     = "eu-central-1"
}

variable "stations" {
  description = "Station ID (also MQTT client ID) to city slug and existing active regional IoT certificate ARN."
  type = map(object({
    city            = string
    certificate_arn = string
  }))
  default = {}
  validation {
    condition = alltrue([for id, s in var.stations :
      can(regex("^[a-zA-Z0-9_-]{1,100}$", id)) &&
      can(regex("^[a-zA-Z0-9_-]{1,64}$", s.city)) &&
      can(regex("^arn:aws:iot:${var.aws_region}:[0-9]{12}:cert/[a-f0-9]{64}$", s.certificate_arn))
    ]) && length(distinct([for s in var.stations : s.certificate_arn])) == length(var.stations)
    error_message = "Use unique regional certificate ARNs and alphanumeric station/city slugs with underscores or hyphens."
  }
}

variable "grafana_admin_group_id" {
  description = "Regional IAM Identity Center group ID. Leave null to omit the billable Managed Grafana workspace."
  type        = string
  default     = null
  validation {
    condition     = var.grafana_admin_group_id == null || can(regex("^([0-9a-f]{10}-)?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$", var.grafana_admin_group_id))
    error_message = "Supply an Identity Center group ID."
  }
}

variable "alert_email" {
  description = "Email for SNS alarm notifications and account-wide budget alerts."
  type        = string
  validation {
    condition     = can(regex("^[^ @]+@[^ @]+[.][^ @]+$", var.alert_email))
    error_message = "Supply an alert email address."
  }
}

variable "monthly_budget_usd" {
  description = "Monthly account-wide AWS cost alert budget in USD."
  type        = number
  default     = 25
  validation {
    condition     = var.monthly_budget_usd > 0
    error_message = "Budget must be positive."
  }
}
