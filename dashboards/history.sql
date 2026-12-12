WITH samples AS (
  SELECT city, station_id, temperature,
         try(from_iso8601_timestamp("timestamp")) AS event_time,
         row_number() OVER (PARTITION BY city, station_id, event_id ORDER BY year, month, day, hour) AS copy_number
  FROM weather.telemetry
  WHERE trim(event_id) <> '' AND temperature IS NOT NULL
    -- partitions
    -- filters
)
SELECT from_unixtime(floor(to_unixtime(event_time) / bucket_seconds) * bucket_seconds) AS time,
       city, avg(temperature) AS mean, min(temperature) AS minimum, max(temperature) AS maximum
FROM samples
CROSS JOIN (SELECT greatest(60, ceil((${__to} - ${__from}) / 240000.0)) AS bucket_seconds)
WHERE copy_number = 1 AND to_unixtime(event_time) BETWEEN ${__from} / 1000.0 AND ${__to} / 1000.0
GROUP BY 1, 2 ORDER BY 1, 2
