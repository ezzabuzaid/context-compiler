-- screen_time_sessions: One row per stretch of app usage Screen Time counts on this Mac, from activity_screen_time_app_usage: when it started and when it ended. Unlike app_focus_sessions it leaves out system interface such as the Dock and the login window. A query, not a view: name it in a WITH clause, as in WITH screen_time_sessions AS (<this file>) SELECT ... FROM screen_time_sessions, so a read-only session can use it.
-- origin: Where it happened: 'local' for this Mac.
-- bundle_id: Bundle identifier of the app in use.
-- started_at: When usage started.
-- ended_at: When it ended: the time of the next usage record, which is its own end or, when that end is missing, the next app's start. NULL while no later record exists.
-- seconds: Seconds from started_at to ended_at; NULL when ended_at is.
--
-- One app switch writes the app left and the app entered at one instant, in
-- that slot order, so records are ordered by time, then segment and slot.
SELECT
  origin,
  bundle_id,
  started_at,
  ended_at,
  extract(epoch FROM ended_at - started_at)::double precision AS seconds
FROM (
  SELECT
    origin,
    "bundleId" AS bundle_id,
    started,
    "occurredAt" AS started_at,
    lead("occurredAt") OVER (PARTITION BY origin ORDER BY "recordedAt", segment, slot) AS ended_at
  FROM marts.activity_screen_time_app_usage
)
WHERE started
