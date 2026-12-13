import type { UserRole } from "@prisma/client";
import { prisma } from "./prisma";

export type AuthUser = { id: number; role: UserRole };
export type SpaceAccess = "OWNER" | "MEMBER" | "AUDITOR" | "ADMIN" | null;

export async function getSpaceAccess(spaceId: number, user: AuthUser): Promise<SpaceAccess> {
  const space = await prisma.financeSpace.findUnique({
    where: { id: spaceId },
    select: {
      userID: true,
      members: {
        where: { userId: user.id },
        select: { id: true },
        take: 1,
      },
    },
  });
  if (!space) return null;
  if (space.userID === user.id) return "OWNER";
  if (space.members.length > 0) return "MEMBER";
  if (user.role === "AUDITOR") return "AUDITOR";
  if (user.role === "ADMIN") return "ADMIN";
  return null;
}
