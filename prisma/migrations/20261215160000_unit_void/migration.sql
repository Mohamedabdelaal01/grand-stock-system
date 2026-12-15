-- A unit that was registered by mistake (wrong piece, entered twice) is cancelled with the
-- ENTRY_VOID movement and ends in status VOID. Nothing is deleted. Additive only.
ALTER TYPE "UnitStatus" ADD VALUE 'VOID';
ALTER TYPE "MovementType" ADD VALUE 'ENTRY_VOID';
