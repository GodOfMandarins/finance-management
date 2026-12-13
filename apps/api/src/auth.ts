import "dotenv/config";
import type { NextFunction, Request, Response } from "express";
import type { UserRole } from "@prisma/client";
import jwt from "jsonwebtoken";
import { prisma } from "./prisma";

declare global {
  namespace Express {
    interface Request {
      authUser?: { id: number; role: UserRole };
    }
  }
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const match = /^Bearer (.+)$/i.exec(req.header("Authorization") ?? "");

  if (!match) {
    return res.status(401).json({ error: "Authentication required" });
  }

  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET is missing or too short");
  }

  let payload;
  try {
    payload = jwt.verify(match[1], secret, { algorithms: ["HS256"] });
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  if (typeof payload === "string" || typeof payload.sub !== "string") {
    return res.status(401).json({ error: "Invalid token" });
  }

  const id = Number(payload.sub);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(401).json({ error: "Invalid token" });
  }

  const user = await prisma.user.findUnique({
    where: { id },
    select: { id: true, role: true, isBlocked: true, tokenVersion: true },
  });

  if (!user || payload.role !== user.role || payload.ver !== user.tokenVersion) {
    return res.status(401).json({ error: "Invalid token" });
  }

  if (user.isBlocked) {
    return res.status(403).json({ error: "Account is blocked" });
  }

  req.authUser = { id: user.id, role: user.role };
  next();
}
