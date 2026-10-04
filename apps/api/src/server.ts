import express from "express";
import cors from "cors";
import { z } from "zod";
import { prisma } from "./prisma";

const createSpaceSchema = z.object({
  userID: z.number().int().positive(),
  name: z.string().min(2),
  description: z.string().optional(),
});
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
  type: z.enum(["INCOME", "EXPENSE"]),
  amount: z.number().positive(),
  comment: z.string().optional(),
  date: z.coerce.date(),
});
const updateTransactionSchema = z.object({
  type: z.enum(["INCOME", "EXPENSE"]).optional(),
  amount: z.number().positive().optional(),
  comment: z.string().optional(),
  date: z.coerce.date().optional(),
});

const app = express();

app.use(cors());
app.use(express.json());

app.get("/api/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    message: "Finance API is running",
  });
});
app.get("/api/users", async (req, res) => {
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

app.get("/api/spaces", async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 10);
  const userID = req.query.userID ? Number(req.query.userID) : undefined;

  if (
    Number.isNaN(page) ||
    Number.isNaN(limit) ||
    page < 1 ||
    limit < 1
  ) {
    return res.status(400).json({
      error: "Invalid pagination parameters",
    });
  }

  if (userID !== undefined && (Number.isNaN(userID) || userID < 1)) {
    return res.status(400).json({
      error: "Invalid user id",
    });
  }

  const skip = (page - 1) * limit;

  const where: {
    userID?: number;
  } = {};

  if (userID !== undefined) {
    where.userID = userID;
  }

  const [spaces, total] = await Promise.all([
    prisma.financeSpace.findMany({
      where,
      skip,
      take: limit,
      include: {
        budgets: true,
      },
    }),
    prisma.financeSpace.count({
      where,
    }),
  ]);

  res.status(200).json({
    data: spaces,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
});

app.patch("/api/spaces/:id", async (req, res) => {
  const id = Number(req.params.id);

  if (Number.isNaN(id)) {
    return res.status(400).json({
      error: "Invalid space id",
    });
  }

  const result = updateSpaceSchema.safeParse(req.body);

  if (!result.success) {
    return res.status(422).json({
      error: "Invalid payload",
      details: result.error.flatten(),
    });
  }

  const existingSpace = await prisma.financeSpace.findUnique({
    where: {
      id,
    },
  });

  if (!existingSpace) {
    return res.status(404).json({
      error: "Finance space not found",
    });
  }

  const updatedSpace = await prisma.financeSpace.update({
    where: {
      id,
    },
    data: result.data,
  });

  res.status(200).json(updatedSpace);
});
app.delete("/api/spaces/:id", async (req, res) => {
  const id = Number(req.params.id);

  if (Number.isNaN(id)) {
    return res.status(400).json({
      error: "Invalid space id",
    });
  }

  const existingSpace = await prisma.financeSpace.findUnique({
    where: {
      id,
    },
  });

  if (!existingSpace) {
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

app.get("/api/spaces/:id", async (req, res) => {
  const id = Number(req.params.id);

  if (Number.isNaN(id)) {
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
        },
      },
    },
  });

  if (!space) {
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
app.get("/api/budgets", async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 10);
  const spaceId = req.query.spaceId ? Number(req.query.spaceId) : undefined;

  if (
    Number.isNaN(page) ||
    Number.isNaN(limit) ||
    page < 1 ||
    limit < 1
  ) {
    return res.status(400).json({
      error: "Invalid pagination parameters",
    });
  }

  if (spaceId !== undefined && (Number.isNaN(spaceId) || spaceId < 1)) {
    return res.status(400).json({
      error: "Invalid space id",
    });
  }

  const skip = (page - 1) * limit;

  const where: {
    spaceId?: number;
  } = {};

  if (spaceId !== undefined) {
    where.spaceId = spaceId;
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

  if (Number.isNaN(id)) {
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

  if (!budget) {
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

  if (Number.isNaN(spaceId)) {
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

  if (!space) {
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

  if (Number.isNaN(id)) {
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

  if (!existingBudget) {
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

  if (Number.isNaN(id)) {
    return res.status(400).json({
      error: "Invalid budget id",
    });
  }

  const existingBudget = await prisma.budget.findUnique({
    where: {
      id,
    },
  });

  if (!existingBudget) {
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

app.post("/api/spaces", async (req, res) => {
  const result = createSpaceSchema.safeParse(req.body);

  if (!result.success) {
    return res.status(422).json({
      error: "Invalid payload",
      details: result.error.flatten(),
    });
  }

  const user = await prisma.user.findUnique({
    where: {
      id: result.data.userID,
    },
  });

  if (!user) {
    return res.status(404).json({
      error: "User not found",
    });
  }

  const space = await prisma.financeSpace.create({
    data: {
      userID: result.data.userID,
      name: result.data.name,
      description: result.data.description,
    },
  });

  res.status(201).json(space);
});
app.get("/api/transactions", async (req, res) => {
  const page = Number(req.query.page ?? 1);
const limit = Number(req.query.limit ?? 10);
const type = typeof req.query.type === "string" ? req.query.type : undefined;
const budgetId = req.query.budgetId ? Number(req.query.budgetId) : undefined;
  if (
    Number.isNaN(page) ||
    Number.isNaN(limit) ||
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
 if (budgetId !== undefined && (Number.isNaN(budgetId) || budgetId < 1)) {
  return res.status(400).json({
    error: "Invalid budget id",
  });
}
  const skip = (page - 1) * limit;

  const where: {
  type?: "INCOME" | "EXPENSE";
  budgetId?: number;
} = {};

  if (type === "INCOME" || type === "EXPENSE") {
    where.type = type;
  }
  if (budgetId !== undefined) {
  where.budgetId = budgetId;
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

  if (Number.isNaN(id)) {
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

  if (!transaction) {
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

  if (Number.isNaN(budgetId)) {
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

  if (!budget) {
    return res.status(404).json({
      error: "Budget not found",
    });
  }

  const transaction = await prisma.transaction.create({
    data: {
      budgetId,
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

  if (Number.isNaN(id)) {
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

  if (Number.isNaN(id)) {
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

  await prisma.transaction.delete({
    where: {
      id,
    },
  });

  res.status(204).send();
});
app.get("/api/spaces/:id/summary", async (req, res) => {
  const id = Number(req.params.id);

  if (Number.isNaN(id)) {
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
        },
      },
    },
  });

  if (!space) {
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

    return {
      id: budget.id,
      name: budget.name,
      limit: Number(budget.limit),
      spent,
      income,
      remaining: Number(budget.limit) - spent,
    };
  });

  const totalIncome = budgets.reduce((sum, budget) => sum + budget.income, 0);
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

const port = process.env.PORT || 3001;

app.listen(port, () => {
  console.log(`API server is running on http://localhost:${port}`);
});