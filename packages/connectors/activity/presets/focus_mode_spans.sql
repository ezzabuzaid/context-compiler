-- focus_mode_spans: One row per time a Focus turned on, on this Mac, from activity_focus_modes: when it turned on and when it turned off. A query, not a view: name it in a WITH clause, as in WITH focus_mode_spans AS (<this file>) SELECT ... FROM focus_mode_spans, so a read-only session can use it.
-- origin: Where it happened: 'local' for this Mac.
-- mode_id: Identifier of the configured Focus (activity_focus_modes."modeId").
-- semantic_mode_id: What kind of Focus it is, such as com.apple.focus.work or com.apple.sleep.sleep-mode.
-- started_at: When the Focus turned on.
-- ended_at: When it turned off: the next record of the same Focus when that record turns it off. NULL while it is on, or when the next record turns it on again.
-- seconds: Seconds from started_at to ended_at; NULL when ended_at is.
SELECT
  origin,
  mode_id,
  semantic_mode_id,
  started_at,
  ended_at,
  extract(epoch FROM ended_at - started_at)::double precision AS seconds
FROM (
  SELECT
    origin,
    "modeId" AS mode_id,
    "semanticModeId" AS semantic_mode_id,
    started,
    "recordedAt" AS started_at,
    CASE WHEN NOT lead(started) OVER next THEN lead("recordedAt") OVER next END AS ended_at
  FROM marts.activity_focus_modes
  WINDOW next AS (PARTITION BY origin, "modeId" ORDER BY "recordedAt", segment, slot)
)
WHERE started
