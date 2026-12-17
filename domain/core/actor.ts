import type { Role } from "@/lib/generated/prisma/enums";

/** The authenticated user performing an action. Built from the session, never from client input. */
export interface Actor {
  id: string;
  role: Role;
  locationId: string | null;
  nameAr: string;
  ip?: string | null;
  /** FACTORY_MANAGER only (follow-up 03): null/undefined = both divisions. */
  factoryDivisionId?: string | null;
  /** Owner 2026-12-16: tasks ADMIN gave this account on top of its role (lib/permissions.ts). */
  grants?: readonly string[];
  /** Tasks of its role that ADMIN turned off for this account. */
  denies?: readonly string[];
  /** Set while someone acts as this account (lib/auth/switch.ts): the real person's id. */
  realId?: string | null;
}

/** System actor used by jobs (housekeeping, backup). */
export const SYSTEM_ACTOR: Actor = {
  id: "00000000-0000-0000-0000-000000000000",
  role: "ADMIN",
  locationId: null,
  nameAr: "السيستم",
};
