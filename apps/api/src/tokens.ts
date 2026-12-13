import "dotenv/config";
import type { User } from "@prisma/client";
import jwt from "jsonwebtoken";

export function createAccessToken(user: Pick<User, "id" | "role" | "tokenVersion">): string {
  const secret = process.env.JWT_SECRET;

  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET is missing or too short");
  }

  return jwt.sign(
    { role: user.role, ver: user.tokenVersion },
    secret,
    {
      algorithm: "HS256",
      subject: String(user.id),
      expiresIn: "15m",
    }
  );
}
