-- Owner 2026-12-21 (DECISIONS 109): how many sets of a model the main warehouse should hold. The
-- factory sees what is missing to reach it. NULL = the shared number in the settings (lowStockSets).
ALTER TABLE "variants" ADD COLUMN "stock_target_sets" INTEGER;
