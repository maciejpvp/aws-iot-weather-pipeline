variable "aws_region" {
  description = "AWS region for the WeatherIoT lab."
  type        = string
  default     = "eu-central-1"

  validation {
    condition     = can(regex("^[a-z]+(-[a-z0-9]+)+-[0-9]+$", var.aws_region))
    error_message = "Use an AWS region identifier such as eu-central-1."
  }
}

variable "stations" {
  description = "Station ID (also MQTT client ID) to city slug and existing active regional IoT certificate ARN."
  type = map(object({
    city            = string
    certificate_arn = string
  }))
  default = {}

  validation {
    condition = alltrue([for id, station in var.stations :
      can(regex("^[a-zA-Z0-9_-]{1,100}$", id)) &&
      can(regex("^[a-zA-Z0-9_-]{1,64}$", station.city))
    ])
    error_message = "Station IDs (1–100 characters) and cities (1–64) may contain letters, digits, underscores and hyphens."
  }

  validation {
    condition = alltrue([for station in var.stations :
      can(regex("^${local.iot_arn}:cert/[a-f0-9]{64}$", station.certificate_arn))
    ])
    error_message = "Each station needs an IoT certificate ARN in the deployment account and region."
  }

  validation {
    condition     = length(distinct([for station in var.stations : station.certificate_arn if station != null])) == length(var.stations)
    error_message = "Each station needs its own certificate."
  }
}

variable "alert_email" {
  description = "Email for SNS alarm notifications and account-wide budget alerts."
  type        = string
  validation {
    condition     = can(regex("^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$", var.alert_email))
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
