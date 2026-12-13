"use server";

import { act } from "@/lib/action";
import { prisma } from "@/lib/db";

export async function markNotificationsReadAction(input: { requestId: string; ids?: string[] }) {
  return act(async (a) => {
    const r = await prisma.notification.updateMany({
      where: { userId: a.id, readAt: null, ...(input.ids ? { id: { in: input.ids } } : {}) },
      data: { readAt: new Date() },
    });
    return { count: r.count };
  }, ["/notifications"]);
}
