-- media_sessions: One row per playback an app reported, on this Mac, from activity_media_usage: Biome writes its start and its stop with one "usageId". A query, not a view: name it in a WITH clause, as in WITH media_sessions AS (<this file>) SELECT ... FROM media_sessions, so a read-only session can use it.
-- origin: Where it happened: 'local' for this Mac.
-- usage_id: The playback's identifier (activity_media_usage."usageId").
-- bundle_id: Bundle identifier of the app that played media.
-- started_at: When playback started; NULL when its start is not loaded.
-- ended_at: When playback stopped; NULL while it plays or when its stop is not loaded.
-- seconds: Seconds from started_at to ended_at; NULL when either is.
SELECT
  origin,
  usage_id,
  bundle_id,
  started_at,
  ended_at,
  extract(epoch FROM ended_at - started_at)::double precision AS seconds
FROM (
  SELECT
    origin,
    "usageId" AS usage_id,
    max("bundleId") AS bundle_id,
    min("occurredAt") FILTER (WHERE started) AS started_at,
    max("occurredAt") FILTER (WHERE NOT started) AS ended_at
  FROM marts.activity_media_usage
  GROUP BY origin, "usageId"
)
