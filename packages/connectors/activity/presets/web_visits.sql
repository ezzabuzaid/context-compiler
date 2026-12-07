-- web_visits: One row per web page visit Screen Time counted, on this Mac, from activity_web_usage: Biome writes its start (usage state 2) and its end (state 1) with one "usageId". A query, not a view: name it in a WITH clause, as in WITH web_visits AS (<this file>) SELECT ... FROM web_visits, so a read-only session can use it.
-- origin: Where it happened: 'local' for this Mac.
-- usage_id: The visit's identifier (activity_web_usage."usageId").
-- url: The page URL.
-- domain: The web domain Screen Time counts.
-- bundle_id: Bundle identifier of the browser.
-- safari_profile_id: The Safari profile the page was open in; NULL when none was recorded.
-- started_at: When the visit started; NULL when its start is not loaded.
-- ended_at: When it ended; NULL while the page is open or when its end is not loaded.
-- seconds: Seconds from started_at to ended_at; NULL when either is.
SELECT
  origin,
  usage_id,
  url,
  domain,
  bundle_id,
  safari_profile_id,
  started_at,
  ended_at,
  extract(epoch FROM ended_at - started_at)::double precision AS seconds
FROM (
  SELECT
    origin,
    "usageId" AS usage_id,
    max(url) AS url,
    max(domain) AS domain,
    max("bundleId") AS bundle_id,
    max("safariProfileId") AS safari_profile_id,
    min("occurredAt") FILTER (WHERE "usageState" = 2) AS started_at,
    max("occurredAt") FILTER (WHERE "usageState" = 1) AS ended_at
  FROM marts.activity_web_usage
  GROUP BY origin, "usageId"
)
