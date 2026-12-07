-- bluetooth_sessions: One row per time a Bluetooth device connected, on this Mac or a device it syncs with, from activity_bluetooth_connections: when it connected and when it disconnected. A query, not a view: name it in a WITH clause, as in WITH bluetooth_sessions AS (<this file>) SELECT ... FROM bluetooth_sessions, so a read-only session can use it.
-- origin: Where it happened: 'local' for this Mac, otherwise the synced device's identifier (activity_devices."deviceId").
-- address: Bluetooth address of the device.
-- device_name: Name of the device; NULL when it had none.
-- started_at: When the device connected.
-- ended_at: When it disconnected: the next record of the same device when that record is a disconnection. NULL while it is connected, or when the next record is another connection.
-- seconds: Seconds from started_at to ended_at; NULL when ended_at is.
SELECT
  origin,
  address,
  device_name,
  started_at,
  ended_at,
  extract(epoch FROM ended_at - started_at)::double precision AS seconds
FROM (
  SELECT
    origin,
    address,
    "deviceName" AS device_name,
    connected,
    "recordedAt" AS started_at,
    CASE WHEN NOT lead(connected) OVER next THEN lead("recordedAt") OVER next END AS ended_at
  FROM marts.activity_bluetooth_connections
  WINDOW next AS (PARTITION BY origin, address ORDER BY "recordedAt", segment, slot)
)
WHERE connected
