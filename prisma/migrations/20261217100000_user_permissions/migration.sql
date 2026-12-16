-- Owner 2026-12-16: ADMIN turns any task off for one account (perm_denies) or gives an account a
-- task of another role (perm_grants). Values are action keys from lib/permissions.ts. Additive only.
ALTER TABLE "users" ADD COLUMN "perm_grants" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "users" ADD COLUMN "perm_denies" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
