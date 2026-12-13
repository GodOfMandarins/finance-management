/// <reference types="node" />
import { PrismaClient, TransactionType, UserRole } from "@prisma/client";
import { hashPassword } from "../src/password";

const prisma = new PrismaClient();

async function main() {
  const demoPassword = process.env.SEED_USER_PASSWORD;
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (!demoPassword || demoPassword.length < 12 || !adminPassword || adminPassword.length < 12) {
    throw new Error("Set SEED_USER_PASSWORD and SEED_ADMIN_PASSWORD to at least 12 characters");
  }
  const demoPasswordHash = await hashPassword(demoPassword);
  const adminPasswordHash = await hashPassword(adminPassword);
  await prisma.transaction.deleteMany();
  await prisma.budget.deleteMany();
  await prisma.financeSpace.deleteMany();
  await prisma.user.deleteMany();

  const users = await Promise.all([
    prisma.user.create({
      data: {
        email: "ieva@example.com",
        name: "Ieva Mazvilaite",
        passwordHash: demoPasswordHash,
        role: UserRole.USER,
        isBlocked: false,
      },
    }),
    prisma.user.create({
      data: {
        email: "mantas@example.com",
        name: "Mantas Petrauskas",
        passwordHash: demoPasswordHash,
        role: UserRole.USER,
        isBlocked: false,
      },
    }),
    prisma.user.create({
      data: {
        email: "ruta@example.com",
        name: "Ruta Jonaitiene",
        passwordHash: demoPasswordHash,
        role: UserRole.USER,
        isBlocked: false,
      },
    }),
    prisma.user.create({
      data: {
        email: "tomas@example.com",
        name: "Tomas Kazlauskas",
        passwordHash: demoPasswordHash,
        role: UserRole.USER,
        isBlocked: true,
      },
    }),
    prisma.user.create({
      data: {
        email: "admin@example.com",
        name: "Admin User",
        passwordHash: adminPasswordHash,
        role: UserRole.ADMIN,
        isBlocked: false,
      },
    }),
  ]);

  const spaces = await Promise.all([
    prisma.financeSpace.create({
      data: {
        userID: users[0].id,
        name: "Personal finances",
        description: "Daily income and expenses for one person",
      },
    }),
    prisma.financeSpace.create({
      data: {
        userID: users[0].id,
        name: "Shared apartment budget",
        description: "Rent, utilities and shared home expenses",
      },
    }),
    prisma.financeSpace.create({
      data: {
        userID: users[1].id,
        name: "Family budget",
        description: "Monthly planning for household finances",
      },
    }),
    prisma.financeSpace.create({
      data: {
        userID: users[2].id,
        name: "Travel fund",
        description: "Savings and expenses for planned trips",
      },
    }),
    prisma.financeSpace.create({
      data: {
        userID: users[3].id,
        name: "Freelance income",
        description: "Project income and work related expenses",
      },
    }),
  ]);

  const budgets = await Promise.all([
    prisma.budget.create({
      data: {
        spaceId: spaces[0].id,
        name: "Food",
        limit: 450,
      },
    }),
    prisma.budget.create({
      data: {
        spaceId: spaces[1].id,
        name: "Rent and utilities",
        limit: 900,
      },
    }),
    prisma.budget.create({
      data: {
        spaceId: spaces[2].id,
        name: "Children and school",
        limit: 350,
      },
    }),
    prisma.budget.create({
      data: {
        spaceId: spaces[3].id,
        name: "Flights and hotels",
        limit: 1200,
      },
    }),
    prisma.budget.create({
      data: {
        spaceId: spaces[4].id,
        name: "Work equipment",
        limit: 700,
      },
    }),
  ]);

  await Promise.all([
    prisma.transaction.create({
      data: {
        budgetId: budgets[0].id,
        type: TransactionType.EXPENSE,
        amount: 36.75,
        comment: "Weekly groceries",
        date: new Date("2026-09-20"),
      },
    }),
    prisma.transaction.create({
      data: {
        budgetId: budgets[1].id,
        type: TransactionType.EXPENSE,
        amount: 520,
        comment: "Monthly rent payment",
        date: new Date("2026-09-05"),
      },
    }),
    prisma.transaction.create({
      data: {
        budgetId: budgets[2].id,
        type: TransactionType.EXPENSE,
        amount: 79.99,
        comment: "School supplies",
        date: new Date("2026-09-12"),
      },
    }),
    prisma.transaction.create({
      data: {
        budgetId: budgets[3].id,
        type: TransactionType.EXPENSE,
        amount: 310,
        comment: "Flight tickets",
        date: new Date("2026-09-18"),
      },
    }),
    prisma.transaction.create({
      data: {
        budgetId: budgets[4].id,
        type: TransactionType.EXPENSE,
        amount: 45,
        comment: "Software subscription",
        date: new Date("2026-09-25"),
      },
    }),
  ]);

  await prisma.income.create({
    data: {
      userId: users[0].id,
      source: "Salary",
      amount: 1450,
      date: new Date("2026-09-25"),
      allocations: {
        create: [
          { budgetId: budgets[0].id, amount: 450 },
          { budgetId: budgets[1].id, amount: 900 },
        ],
      },
    },
  });

  console.log("Seeded 5 users, 5 finance spaces, 5 budgets, 5 expense transactions and 1 income.");
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
