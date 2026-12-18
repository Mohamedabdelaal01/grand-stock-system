-- Owner 2026-12-18: the wood division makes at most N sets a day; requests wait in a queue.
-- queue_pos orders NEW requests inside their priority (NULL = by created_at). The factory manager
-- moves a request up by giving it a smaller number.
ALTER TABLE "production_requests" ADD COLUMN "queue_pos" DOUBLE PRECISION;
