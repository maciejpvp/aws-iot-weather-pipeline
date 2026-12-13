WITH recent AS (
  SELECT country, city, station_id, event_id, latitude, longitude, temperature, humidity, pressure, wind_speed,
         try(from_iso8601_timestamp("timestamp")) AS event_time
  FROM weather.telemetry
  WHERE year IN (date_format(current_timestamp, '%Y'), date_format(current_timestamp - INTERVAL '1' HOUR, '%Y'))
    AND month IN (date_format(current_timestamp, '%m'), date_format(current_timestamp - INTERVAL '1' HOUR, '%m'))
    AND day IN (date_format(current_timestamp, '%d'), date_format(current_timestamp - INTERVAL '1' HOUR, '%d'))
    AND hour IN (date_format(current_timestamp, '%H'), date_format(current_timestamp - INTERVAL '1' HOUR, '%H'))
    AND trim(event_id) <> ''
    AND temperature IS NOT NULL AND humidity BETWEEN 0 AND 100
    AND pressure > 0 AND wind_speed >= 0
), ranked AS (
  SELECT *, row_number() OVER (
    PARTITION BY country, city, station_id ORDER BY event_time DESC, event_id DESC
  ) AS rn
  FROM recent
  WHERE event_time BETWEEN current_timestamp - INTERVAL '5' MINUTE AND current_timestamp
)
-- city summary
SELECT country, city, avg(temperature) AS temperature, avg(humidity) AS humidity,
       avg(pressure) AS pressure, avg(wind_speed) AS wind_speed,
       count(*) AS active_stations, max(event_time) AS latest_measurement
FROM ranked WHERE rn = 1 GROUP BY country, city
