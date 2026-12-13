import express from "express";
import cors from "cors";
import { z } from "zod";
import { prisma } from "./prisma";
import { Prisma } from "@prisma/client";
import { hashPassword } from "./password";
import { verifyPassword } from "./password";
import { createAccessToken } from "./tokens";
import { requireAuth } from "./auth";
import { generateRefreshToken, hashRefreshToken, refreshExpiresAt } from "./refresh";
import { getSpaceAccess } from "./access";
import path from "node:path";

const createSpaceSchema = z.object({
  name: z.string().min(2),
  description: z.string().optional(),
}).strict();
const updateSpaceSchema = z.object({
  name: z.string().min(2).optional(),
  description: z.string().optional(),
});
const createBudgetSchema = z.object({
  name: z.string().min(2),
  limit: z.number().positive(),
});
const updateBudgetSchema = z.object({
  name: z.string().min(2).optional(),
  limit: z.number().positive().optional(),
});
const createTransactionSchema = z.object({
  type: z.literal("EXPENSE"),
  amount: z.number().positive(),
  comment: z.string().optional(),
  date: z.coerce.date(),
});
const updateTransactionSchema = z.object({
  type: z.literal("EXPENSE").optional(),
  amount: z.number().positive().optional(),
  comment: z.string().optional(),
  date: z.coerce.date().optional(),
});
const incomeAllocationSchema = z.object({ budgetId: z.number().int().positive(), amount: z.number().positive() }).strict();
const createIncomeSchema = z.object({
  source: z.string().trim().min(2),
  amount: z.number().positive(),
  comment: z.string().optional(),
  date: z.coerce.date(),
  allocations: z.array(incomeAllocationSchema).default([]),
}).strict();
const updateIncomeSchema = createIncomeSchema.omit({ allocations: true }).partial().extend({ allocations: z.array(incomeAllocationSchema).optional() }).strict();

async function incomeAllocationError(userId: number, amount: number, allocations: { budgetId: number; amount: number }[], checkAccess = true) {
  const ids = allocations.map((item) => item.budgetId);
  if (new Set(ids).size !== ids.length) return "Duplicate budget allocation";
  if (allocations.reduce((sum, item) => sum + Math.round(item.amount * 100), 0) > Math.round(amount * 100)) return "Allocations exceed income";
  if (!ids.length) return null;
  if (!checkAccess) return null;
  const count = await prisma.budget.count({ where: { id: { in: ids }, space: { OR: [{ userID: userId }, { members: { some: { userId } } }] } } });
  return count === ids.length ? null : "Budget is not accessible";
}
const registerSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().min(2),
  password: z.string().min(12),
});
const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});
const refreshSchema = z.object({ refreshToken: z.string().min(20) });
const blockUserSchema = z.object({ isBlocked: z.boolean() }).strict();
const changeRoleSchema = z.object({ role: z.enum(["USER", "AUDITOR"]) }).strict();

const app = express();

app.use(cors());
app.use(express.json());

app.get("/api/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    message: "Finance API is running",
  });
});
app.get("/api/auth/me", requireAuth, (req, res) => {
  res.status(200).json(req.authUser);
});
app.post("/api/auth/register", async (req, res) => {
  const result = registerSchema.safeParse(req.body);

  if (!result.success) {
    return res.status(422).json({
      error: "Invalid payload",
      details: result.error.flatten(),
    });
  }

  const { name, password } = result.data;
  const email = result.data.email.toLowerCase();

  try {
    const user = await prisma.user.create({
      data: {
        email,
        name,
        passwordHash: await hashPassword(password),
        role: "USER",
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        createdAt: true,
      },
    });

    return res.status(201).json(user);
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return res.status(409).json({ error: "Email already registered" });
    }

    throw error;
  }
});
app.post("/api/auth/login", async (req, res) => {
  const result = loginSchema.safeParse(req.body);

  if (!result.success) {
    return res.status(422).json({
      error: "Invalid payload",
      details: result.error.flatten(),
    });
  }

  const email = result.data.email.toLowerCase();
  const user = await prisma.user.findUnique({ where: { email } });

  if (!user) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  let passwordValid = false;
  try {
    passwordValid = await verifyPassword(
      user.passwordHash,
      result.data.password
    );
  } catch {
    passwordValid = false;
  }

  if (!passwordValid) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  if (user.isBlocked) {
    return res.status(403).json({ error: "Account is blocked" });
  }

  const accessToken = createAccessToken(user);
  const refreshToken = generateRefreshToken();
  await prisma.refreshSession.create({
    data: {
      userId: user.id,
      tokenHash: hashRefreshToken(refreshToken),
      expiresAt: refreshExpiresAt(),
    },
  });

  return res.status(200).json({
    accessToken,
    refreshToken,
    tokenType: "Bearer",
    expiresIn: 900,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    },
  });
});

app.post("/api/auth/refresh", async (req, res) => {
  const result = refreshSchema.safeParse(req.body);
  if (!result.success) {
    return res.status(422).json({ error: "Invalid payload" });
  }

  const session = await prisma.refreshSession.findUnique({
    where: { tokenHash: hashRefreshToken(result.data.refreshToken) },
    include: { user: true },
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date() || session.user.isBlocked) {
    return res.status(401).json({ error: "Invalid refresh token" });
  }

  const refreshToken = generateRefreshToken();
  const rotated = await prisma.$transaction(async (tx) => {
    const update = await tx.refreshSession.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (update.count !== 1) return false;
    await tx.refreshSession.create({
      data: {
        userId: session.userId,
        tokenHash: hashRefreshToken(refreshToken),
        expiresAt: refreshExpiresAt(),
      },
    });
    return true;
  });
  if (!rotated) {
    return res.status(401).json({ error: "Invalid refresh token" });
  }

  return res.status(200).json({
    accessToken: createAccessToken(session.user),
    refreshToken,
    tokenType: "Bearer",
    expiresIn: 900,
  });
});

app.post("/api/auth/logout", async (req, res) => {
  const result = refreshSchema.safeParse(req.body);
  if (!result.success) {
    return res.status(422).json({ error: "Invalid payload" });
  }

  const session = await prisma.refreshSession.findUnique({
    where: { tokenHash: hashRefreshToken(result.data.refreshToken) },
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date()) {
    return res.status(401).json({ error: "Invalid refresh token" });
  }

  await prisma.$transaction([
    prisma.refreshSession.updateMany({
      where: { userId: session.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
    prisma.user.update({
      where: { id: session.userId },
      data: { tokenVersion: { increment: 1 } },
    }),
  ]);
  return res.status(204).send();
});

app.use("/api", requireAuth);
app.use("/api", (req, res, next) => {
  if (req.authUser!.role === "AUDITOR" && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    return res.status(403).json({ error: "Auditor access is read-only" });
  }
  next();
});

app.get("/api/incomes", async (req, res) => {
  const incomes = await prisma.income.findMany({ where: { userId: req.authUser!.id }, include: { allocations: { include: { budget: { select: { name: true, space: { select: { name: true } } } } } } }, orderBy: [{ date: "desc" }, { id: "desc" }] });
  return res.status(200).json(incomes);
});

app.post("/api/incomes", async (req, res) => {
  const result = createIncomeSchema.safeParse(req.body);
  if (!result.success) return res.status(422).json({ error: "Invalid payload", details: result.error.flatten() });
  const allocationError = await incomeAllocationError(req.authUser!.id, result.data.amount, result.data.allocations);
  if (allocationError) return res.status(422).json({ error: allocationError });
  const { allocations, ...data } = result.data;
  const income = await prisma.income.create({ data: { ...data, userId: req.authUser!.id, allocations: { create: allocations } }, include: { allocations: true } });
  return res.status(201).json(income);
});

app.get("/api/incomes/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "Invalid income id" });
  const income = await prisma.income.findUnique({ where: { id }, include: { allocations: true } });
  if (!income || income.userId !== req.authUser!.id) return res.status(404).json({ error: "Income not found" });
  return res.status(200).json(income);
});

app.patch("/api/incomes/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "Invalid income id" });
  const result = updateIncomeSchema.safeParse(req.body);
  if (!result.success) return res.status(422).json({ error: "Invalid payload", details: result.error.flatten() });
  const existing = await prisma.income.findUnique({ where: { id }, include: { allocations: true } });
  if (!existing || existing.userId !== req.authUser!.id) return res.status(404).json({ error: "Income not found" });
  const amount = result.data.amount ?? Number(existing.amount);
  const allocations = result.data.allocations ?? existing.allocations.map((item) => ({ budgetId: item.budgetId, amount: Number(item.amount) }));
  const allocationError = await incomeAllocationError(req.authUser!.id, amount, allocations, result.data.allocations !== undefined);
  if (allocationError) return res.status(422).json({ error: allocationError });
  const { allocations: replacement, ...data } = result.data;
  const income = await prisma.$transaction(async (tx) => {
    if (replacement !== undefined) await tx.incomeAllocation.deleteMany({ where: { incomeId: id } });
    return tx.income.update({ where: { id }, data: { ...data, ...(replacement !== undefined ? { allocations: { create: replacement } } : {}) }, include: { allocations: true } });
  });
  return res.status(200).json(income);
});

app.delete("/api/incomes/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "Invalid income id" });
  const existing = await prisma.income.findUnique({ where: { id } });
  if (!existing || existing.userId !== req.authUser!.id) return res.status(404).json({ error: "Income not found" });
  await prisma.income.delete({ where: { id } });
  return res.status(204).send();
});

app.get("/api/users", async (req, res) => {
  if (req.authUser!.role !== "ADMIN") {
    return res.status(403).json({ error: "Admin access required" });
  }
  const users = await prisma.user.findMany({
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      isBlocked: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  res.status(200).json(users);
});

app.patch("/api/users/:id/role", async (req, res) => {
  if (req.authUser!.role !== "ADMIN") return res.status(403).json({ error: "Admin access required" });
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "Invalid user id" });
  if (id === req.authUser!.id) return res.status(403).json({ error: "Cannot change own role" });
  const result = changeRoleSchema.safeParse(req.body);
  if (!result.success) return res.status(422).json({ error: "Invalid payload", details: result.error.flatten() });
  const existing = await prisma.user.findUnique({ where: { id }, select: { role: true } });
  if (!existing) return res.status(404).json({ error: "User not found" });
  if (existing.role === "ADMIN") return res.status(403).json({ error: "Cannot change another admin role" });
  if (existing.role === result.data.role) return res.status(200).json({ id, role: existing.role });
  const user = await prisma.$transaction(async (tx) => {
    const updated = await tx.user.update({
      where: { id },
      data: { role: result.data.role, tokenVersion: { increment: 1 } },
      select: { id: true, email: true, name: true, role: true, isBlocked: true },
    });
    await tx.refreshSession.updateMany({
      where: { userId: id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return updated;
  });
  return res.status(200).json(user);
});

app.patch("/api/users/:id/block", async (req, res) => {
  if (req.authUser!.role !== "ADMIN") {
    return res.status(403).json({ error: "Admin access required" });
  }
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: "Invalid user id" });
  }
  if (id === req.authUser!.id) {
    return res.status(403).json({ error: "Cannot block own account" });
  }
  const result = blockUserSchema.safeParse(req.body);
  if (!result.success) {
    return res.status(422).json({ error: "Invalid payload", details: result.error.flatten() });
  }
  const existing = await prisma.user.findUnique({ where: { id }, select: { id: true } });
  if (!existing) {
    return res.status(404).json({ error: "User not found" });
  }
  const user = await prisma.user.update({
    where: { id },
    data: { isBlocked: result.data.isBlocked, tokenVersion: { increment: 1 } },
    select: { id: true, email: true, role: true, isBlocked: true },
  });
  if (user.isBlocked) {
    await prisma.refreshSession.updateMany({
      where: { userId: id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  return res.status(200).json(user);
});

app.delete("/api/users/:id", async (req, res) => {
  if (req.authUser!.role !== "ADMIN") {
    return res.status(403).json({ error: "Admin access required" });
  }
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: "Invalid user id" });
  }
  if (id === req.authUser!.id) {
    return res.status(403).json({ error: "Cannot delete own account" });
  }
  const existing = await prisma.user.findUnique({ where: { id }, select: { id: true } });
  if (!existing) {
    return res.status(404).json({ error: "User not found" });
  }
  await prisma.user.delete({ where: { id } });
  return res.status(204).send();
});

app.get("/api/spaces", requireAuth, async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 10);
  const userID =
    req.query.userID === undefined ? undefined : Number(req.query.userID);

  if (
    !Number.isSafeInteger(page) ||
    !Number.isSafeInteger(limit) ||
    page < 1 ||
    limit < 1
  ) {
    return res.status(400).json({ error: "Invalid pagination parameters" });
  }

  if (
    userID !== undefined &&
    (!Number.isSafeInteger(userID) || userID < 1)
  ) {
    return res.status(400).json({ error: "Invalid user id" });
  }

  const currentUser = req.authUser!;

  if (currentUser.role !== "ADMIN" && currentUser.role !== "AUDITOR" && userID !== undefined) {
    return res.status(403).json({ error: "Admin access required" });
  }

  const where: Prisma.FinanceSpaceWhereInput =
    currentUser.role === "ADMIN" || currentUser.role === "AUDITOR"
      ? userID === undefined
        ? {}
        : { userID }
      : {
          OR: [
            { userID: currentUser.id },
            { members: { some: { userId: currentUser.id } } },
          ],
        };

  const [spaces, total] = await Promise.all([
    prisma.financeSpace.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { id: "asc" },
      include: { budgets: true, members: { select: { userId: true } } },
    }),
    prisma.financeSpace.count({ where }),
  ]);

  return res.status(200).json({
    data: spaces,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
});

app.patch("/api/spaces/:id", requireAuth, async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: "Invalid space id" });
  }

  const result = updateSpaceSchema.safeParse(req.body);

  if (!result.success) {
    return res.status(422).json({
      error: "Invalid payload",
      details: result.error.flatten(),
    });
  }

  const existingSpace = await prisma.financeSpace.findUnique({
    where: { id },
  });

  if (!existingSpace || existingSpace.userID !== req.authUser!.id) {
    return res.status(404).json({ error: "Finance space not found" });
  }

  const updatedSpace = await prisma.financeSpace.update({
    where: { id },
    data: result.data,
  });

  return res.status(200).json(updatedSpace);
});

app.delete("/api/spaces/:id", async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({
      error: "Invalid space id",
    });
  }

  const existingSpace = await prisma.financeSpace.findUnique({
    where: {
      id,
    },
  });

  if (!existingSpace || existingSpace.userID !== req.authUser!.id) {
    return res.status(404).json({
      error: "Finance space not found",
    });
  }

  await prisma.financeSpace.delete({
    where: {
      id,
    },
  });

  res.status(204).send();
});

app.get("/api/spaces/:id", requireAuth, async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({
      error: "Invalid space id",
    });
  }

  const space = await prisma.financeSpace.findUnique({
    where: { id },
    include: {
      budgets: {
        include: {
          transactions: true,
          allocations: true,
        },
      },
    },
  });

  if (!space || !(await getSpaceAccess(id, req.authUser!))) {
    return res.status(404).json({
      error: "Finance space not found",
    });
  }
  res.status(200).json({
    ...space,
    _links: {
      self: `/api/spaces/${space.id}`,
      budgets: `/api/budgets?spaceId=${space.id}`,
      update: `/api/spaces/${space.id}`,
      delete: `/api/spaces/${space.id}`,
    },
  });
});

app.get("/api/spaces/:id/budgets/:budgetId/transactions/:transactionId", async (req, res) => {
  const id = Number(req.params.id);
  const budgetId = Number(req.params.budgetId);
  const transactionId = Number(req.params.transactionId);

  if (![id, budgetId, transactionId].every((value) => Number.isSafeInteger(value) && value > 0)) {
    return res.status(400).json({
      error: "Invalid resource id",
    });
  }

  const space = await prisma.financeSpace.findUnique({
    where: {
      id,
    },
    include: {
      budgets: {
        where: {
          id: budgetId,
        },
        include: {
          transactions: {
            where: {
              id: transactionId,
            },
          },
        },
      },
    },
  });

  if (!space || !space.budgets[0]?.transactions[0] || !(await getSpaceAccess(id, req.authUser!))) {
    return res.status(404).json({
      error: "Finance space not found",
    });
  }

  res.status(200).json({
  ...space,
  _links: {
    self: `/api/spaces/${space.id}`,
    budgets: `/api/budgets?spaceId=${space.id}`,
    update: `/api/spaces/${space.id}`,
    delete: `/api/spaces/${space.id}`,
  },
});
});
const addMemberSchema = z.object({ email: z.string().trim().email() }).strict();

app.post("/api/spaces/:id/members", async (req, res) => {
  const spaceId = Number(req.params.id);
  if (!Number.isSafeInteger(spaceId) || spaceId < 1) {
    return res.status(400).json({ error: "Invalid space id" });
  }
  if ((await getSpaceAccess(spaceId, req.authUser!)) !== "OWNER") {
    return res.status(404).json({ error: "Finance space not found" });
  }
  const result = addMemberSchema.safeParse(req.body);
  if (!result.success) {
    return res.status(422).json({ error: "Invalid payload", details: result.error.flatten() });
  }
  const user = await prisma.user.findUnique({
    where: { email: result.data.email.toLowerCase() },
    select: { id: true, isBlocked: true },
  });
  if (!user || user.isBlocked) {
    return res.status(404).json({ error: "User not found" });
  }
  if (user.id === req.authUser!.id) {
    return res.status(409).json({ error: "Owner is already in this space" });
  }
  try {
    const membership = await prisma.spaceMembership.create({
      data: { spaceId, userId: user.id },
    });
    return res.status(201).json(membership);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return res.status(409).json({ error: "User is already a member" });
    }
    throw error;
  }
});

app.get("/api/spaces/:id/members", async (req, res) => {
  const spaceId = Number(req.params.id);
  if (!Number.isSafeInteger(spaceId) || spaceId < 1) {
    return res.status(400).json({ error: "Invalid space id" });
  }
  if (!(await getSpaceAccess(spaceId, req.authUser!))) {
    return res.status(404).json({ error: "Finance space not found" });
  }
  const members = await prisma.spaceMembership.findMany({
    where: { spaceId },
    select: { user: { select: { id: true, name: true, email: true } }, joinedAt: true },
    orderBy: { id: "asc" },
  });
  return res.status(200).json(members);
});

app.delete("/api/spaces/:id/members/:userId", async (req, res) => {
  const spaceId = Number(req.params.id);
  const userId = Number(req.params.userId);
  if (![spaceId, userId].every((value) => Number.isSafeInteger(value) && value > 0)) {
    return res.status(400).json({ error: "Invalid resource id" });
  }
  const access = await getSpaceAccess(spaceId, req.authUser!);
  if (access !== "OWNER" && req.authUser!.id !== userId) {
    return res.status(404).json({ error: "Membership not found" });
  }
  const deleted = await prisma.spaceMembership.deleteMany({ where: { spaceId, userId } });
  if (!deleted.count) {
    return res.status(404).json({ error: "Membership not found" });
  }
  return res.status(204).send();
});

app.get("/api/budgets", async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 10);
  const spaceId = req.query.spaceId ? Number(req.query.spaceId) : undefined;

  if (
    !Number.isSafeInteger(page) ||
    !Number.isSafeInteger(limit) ||
    page < 1 ||
    limit < 1
  ) {
    return res.status(400).json({
      error: "Invalid pagination parameters",
    });
  }

  if (spaceId !== undefined && (!Number.isSafeInteger(spaceId) || spaceId < 1)) {
    return res.status(400).json({
      error: "Invalid space id",
    });
  }

  const skip = (page - 1) * limit;

  const where: Prisma.BudgetWhereInput = {};

  if (spaceId !== undefined) {
    where.spaceId = spaceId;
  }
  if (req.authUser!.role !== "ADMIN" && req.authUser!.role !== "AUDITOR") {
    where.space = {
      OR: [
        { userID: req.authUser!.id },
        { members: { some: { userId: req.authUser!.id } } },
      ],
    };
  }

  const [budgets, total] = await Promise.all([
    prisma.budget.findMany({
      where,
      skip,
      take: limit,
      include: {
        space: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    }),
    prisma.budget.count({
      where,
    }),
  ]);

  res.status(200).json({
    data: budgets,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
});

app.get("/api/budgets/:id", async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({
      error: "Invalid budget id",
    });
  }

  const budget = await prisma.budget.findUnique({
    where: {
      id,
    },
    include: {
      space: {
        select: {
          id: true,
          name: true,
        },
      },
      transactions: true,
    },
  });

  if (!budget || !(await getSpaceAccess(budget.spaceId, req.authUser!))) {
    return res.status(404).json({
      error: "Budget not found",
    });
  }

  res.status(200).json({
  ...budget,
  _links: {
    self: `/api/budgets/${budget.id}`,
    space: `/api/spaces/${budget.spaceId}`,
    transactions: `/api/transactions?budgetId=${budget.id}`,
    update: `/api/budgets/${budget.id}`,
    delete: `/api/budgets/${budget.id}`,
  },
});
});
app.post("/api/spaces/:spaceId/budgets", async (req, res) => {
  const spaceId = Number(req.params.spaceId);

  if (!Number.isSafeInteger(spaceId)) {
    return res.status(400).json({
      error: "Invalid space id",
    });
  }

  const result = createBudgetSchema.safeParse(req.body);

  if (!result.success) {
    return res.status(422).json({
      error: "Invalid payload",
      details: result.error.flatten(),
    });
  }

  const space = await prisma.financeSpace.findUnique({
    where: {
      id: spaceId,
    },
  });

  if (!space || (await getSpaceAccess(spaceId, req.authUser!)) !== "OWNER") {
    return res.status(404).json({
      error: "Finance space not found",
    });
  }

  const budget = await prisma.budget.create({
    data: {
      spaceId,
      name: result.data.name,
      limit: result.data.limit,
    },
  });

  res.status(201).json(budget);
});
app.patch("/api/budgets/:id", async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({
      error: "Invalid budget id",
    });
  }

  const result = updateBudgetSchema.safeParse(req.body);

  if (!result.success) {
    return res.status(422).json({
      error: "Invalid payload",
      details: result.error.flatten(),
    });
  }

  const existingBudget = await prisma.budget.findUnique({
    where: {
      id,
    },
  });

  if (!existingBudget || (await getSpaceAccess(existingBudget.spaceId, req.authUser!)) !== "OWNER") {
    return res.status(404).json({
      error: "Budget not found",
    });
  }

  const updatedBudget = await prisma.budget.update({
    where: {
      id,
    },
    data: result.data,
  });

  res.status(200).json(updatedBudget);
});
app.delete("/api/budgets/:id", async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({
      error: "Invalid budget id",
    });
  }

  const existingBudget = await prisma.budget.findUnique({
    where: {
      id,
    },
  });

  if (!existingBudget || (await getSpaceAccess(existingBudget.spaceId, req.authUser!)) !== "OWNER") {
    return res.status(404).json({
      error: "Budget not found",
    });
  }

  await prisma.budget.delete({
    where: {
      id,
    },
  });

  res.status(204).send();
});

app.post("/api/spaces", requireAuth, async (req, res) => {
  const result = createSpaceSchema.safeParse(req.body);

  if (!result.success) {
    return res.status(422).json({
      error: "Invalid payload",
      details: result.error.flatten(),
    });
  }

  const space = await prisma.financeSpace.create({
    data: {
      userID: req.authUser!.id,
      name: result.data.name,
      description: result.data.description,
    },
  });

  return res.status(201).json(space);
});

app.get("/api/transactions", async (req, res) => {
  const page = Number(req.query.page ?? 1);
const limit = Number(req.query.limit ?? 10);
const type = typeof req.query.type === "string" ? req.query.type : undefined;
const budgetId = req.query.budgetId ? Number(req.query.budgetId) : undefined;
  if (
    !Number.isSafeInteger(page) ||
    !Number.isSafeInteger(limit) ||
    page < 1 ||
    limit < 1
  ) {
    return res.status(400).json({
      error: "Invalid pagination parameters",
    });
  }

  if (type && type !== "INCOME" && type !== "EXPENSE") {
    return res.status(400).json({
      error: "Invalid transaction type",
    });
  }
 if (budgetId !== undefined && (!Number.isSafeInteger(budgetId) || budgetId < 1)) {
  return res.status(400).json({
    error: "Invalid budget id",
  });
}
  const skip = (page - 1) * limit;

  const where: Prisma.TransactionWhereInput = {};

  if (type === "INCOME" || type === "EXPENSE") {
    where.type = type;
  }
  if (budgetId !== undefined) {
  where.budgetId = budgetId;
  }
  if (req.authUser!.role !== "ADMIN" && req.authUser!.role !== "AUDITOR") {
    where.budget = {
      space: {
        OR: [
          { userID: req.authUser!.id },
          { members: { some: { userId: req.authUser!.id } } },
        ],
      },
    };
  }

  const [transactions, total] = await Promise.all([
    prisma.transaction.findMany({
      where,
      skip,
      take: limit,
      include: {
        budget: {
          select: {
            id: true,
            name: true,
            spaceId: true,
          },
        },
      },
    }),
    prisma.transaction.count({
      where,
    }),
  ]);

  res.status(200).json({
    data: transactions,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
});

app.get("/api/transactions/:id", async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({
      error: "Invalid transaction id",
    });
  }

  const transaction = await prisma.transaction.findUnique({
    where: {
      id,
    },
    include: {
      budget: {
        select: {
          id: true,
          name: true,
          spaceId: true,
        },
      },
    },
  });

  if (!transaction || !(await getSpaceAccess(transaction.budget.spaceId, req.authUser!))) {
    return res.status(404).json({
      error: "Transaction not found",
    });
  }

  res.status(200).json({
  ...transaction,
  _links: {
    self: `/api/transactions/${transaction.id}`,
    budget: `/api/budgets/${transaction.budgetId}`,
    update: `/api/transactions/${transaction.id}`,
    delete: `/api/transactions/${transaction.id}`,
  },
});
});
app.post("/api/budgets/:budgetId/transactions", async (req, res) => {
  const budgetId = Number(req.params.budgetId);

  if (!Number.isSafeInteger(budgetId)) {
    return res.status(400).json({
      error: "Invalid budget id",
    });
  }

  const result = createTransactionSchema.safeParse(req.body);

  if (!result.success) {
    return res.status(422).json({
      error: "Invalid payload",
      details: result.error.flatten(),
    });
  }

  const budget = await prisma.budget.findUnique({
    where: {
      id: budgetId,
    },
  });

  if (!budget || !(await getSpaceAccess(budget.spaceId, req.authUser!))) {
    return res.status(404).json({
      error: "Budget not found",
    });
  }

  const transaction = await prisma.transaction.create({
    data: {
      budgetId,
      createdById: req.authUser!.id,
      type: result.data.type,
      amount: result.data.amount,
      comment: result.data.comment,
      date: result.data.date,
    },
  });

  res.status(201).json(transaction);
});
app.patch("/api/transactions/:id", async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({
      error: "Invalid transaction id",
    });
  }

  const result = updateTransactionSchema.safeParse(req.body);

  if (!result.success) {
    return res.status(422).json({
      error: "Invalid payload",
      details: result.error.flatten(),
    });
  }

  const existingTransaction = await prisma.transaction.findUnique({
    where: {
      id,
    },
  });

  if (!existingTransaction) {
    return res.status(404).json({
      error: "Transaction not found",
    });
  }

  const budget = await prisma.budget.findUnique({
    where: { id: existingTransaction.budgetId },
    select: { spaceId: true },
  });
  const access = budget && await getSpaceAccess(budget.spaceId, req.authUser!);
  if (access !== "OWNER" && !(access === "MEMBER" && existingTransaction.createdById === req.authUser!.id)) {
    return res.status(404).json({ error: "Transaction not found" });
  }

  const updatedTransaction = await prisma.transaction.update({
    where: {
      id,
    },
    data: result.data,
  });

  res.status(200).json(updatedTransaction);
});
app.delete("/api/transactions/:id", async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({
      error: "Invalid transaction id",
    });
  }

  const existingTransaction = await prisma.transaction.findUnique({
    where: {
      id,
    },
  });

  if (!existingTransaction) {
    return res.status(404).json({
      error: "Transaction not found",
    });
  }

  const budget = await prisma.budget.findUnique({
    where: { id: existingTransaction.budgetId },
    select: { spaceId: true },
  });
  const access = budget && await getSpaceAccess(budget.spaceId, req.authUser!);
  if (access !== "OWNER" && !(access === "MEMBER" && existingTransaction.createdById === req.authUser!.id)) {
    return res.status(404).json({ error: "Transaction not found" });
  }

  await prisma.transaction.delete({
    where: {
      id,
    },
  });

  res.status(204).send();
});
app.get("/api/spaces/:id/summary", async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({
      error: "Invalid space id",
    });
  }

  const space = await prisma.financeSpace.findUnique({
    where: {
      id,
    },
    include: {
      budgets: {
        include: {
          transactions: true,
          allocations: true,
        },
      },
    },
  });

  if (!space || !(await getSpaceAccess(id, req.authUser!))) {
    return res.status(404).json({
      error: "Finance space not found",
    });
  }

  const budgets = space.budgets.map((budget) => {
    const spent = budget.transactions
      .filter((transaction) => transaction.type === "EXPENSE")
      .reduce((sum, transaction) => sum + Number(transaction.amount), 0);

    const income = budget.transactions
      .filter((transaction) => transaction.type === "INCOME")
      .reduce((sum, transaction) => sum + Number(transaction.amount), 0);
    const allocated = income + budget.allocations.reduce((sum, allocation) => sum + Number(allocation.amount), 0);

    return {
      id: budget.id,
      name: budget.name,
      limit: Number(budget.limit),
      spent,
      income,
      allocated,
      available: allocated - spent,
      remaining: Number(budget.limit) - spent,
    };
  });

  const totalIncome = budgets.reduce((sum, budget) => sum + budget.allocated, 0);
  const totalExpenses = budgets.reduce((sum, budget) => sum + budget.spent, 0);

  res.status(200).json({
    space: {
      id: space.id,
      name: space.name,
      description: space.description,
    },
    totals: {
      income: totalIncome,
      expenses: totalExpenses,
      balance: totalIncome - totalExpenses,
    },
    budgets,
    _links: {
      self: `/api/spaces/${space.id}/summary`,
      space: `/api/spaces/${space.id}`,
      budgets: `/api/budgets?spaceId=${space.id}`,
    },
  });
});

app.use("/api", (_req, res) => res.status(404).json({ error: "API endpoint not found" }));

const publicDirectory = path.resolve(__dirname, "../public");
app.use(express.static(publicDirectory));
app.use((req, res, next) => {
  if (req.method !== "GET") return next();
  return res.sendFile(path.join(publicDirectory, "index.html"));
});

const port = process.env.PORT || 3001;

app.listen(port, () => {
  console.log(`API server is running on http://localhost:${port}`);
});
