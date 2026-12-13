import type { Role } from "@/lib/generated/prisma/enums";

/** The authenticated user performing an action. Built from the session, never from client input. */
export interface Actor {
  id: string;
  role: Role;
  locationId: string | null;
  nameAr: string;
  ip?: string | null;
}

/** System actor used by jobs (housekeeping, backup). */
export const SYSTEM_ACTOR: Actor = {
  id: "00000000-0000-0000-0000-000000000000",
  role: "ADMIN",
  locationId: null,
  nameAr: "السيستم",
};
