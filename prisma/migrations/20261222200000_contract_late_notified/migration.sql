-- DECISIONS 125: the warning that a contract may miss the customer's day has two stages, each
-- sent once per slip. risk_notified_at keeps the early one («ممكن يتأخر»); late_notified_at keeps
-- the real one («هيتأخر»). A contract alerted under the old single stage counts as alerted for
-- both, unless the only alert it ever got was an early warning.
ALTER TABLE "contracts" ADD COLUMN "late_notified_at" TIMESTAMPTZ(3);
UPDATE "contracts" c SET "late_notified_at" = c."risk_notified_at"
WHERE c."risk_notified_at" IS NOT NULL
  AND NOT (
    EXISTS (
      SELECT 1 FROM "notifications" n
      WHERE n."type" = 'contract.promise_at_risk' AND n."link" = '/contracts/' || c."id"::text AND n."title_ar" LIKE '%ممكن يتأخر%'
    )
    AND NOT EXISTS (
      SELECT 1 FROM "notifications" n
      WHERE n."type" = 'contract.promise_at_risk' AND n."link" = '/contracts/' || c."id"::text AND n."title_ar" LIKE '%هيتأخر%'
    )
  );

-- The first day the work allowed when the customer's date was agreed (at registration, or when
-- the date was moved earlier). The early warning never asks for the work before that day.
ALTER TABLE "contracts" ADD COLUMN "earliest_when_promised" DATE;
