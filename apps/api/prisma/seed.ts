import { PrismaClient, TransactionType, UserRole } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  await prisma.transaction.deleteMany();
  await prisma.budget.deleteMany();
  await prisma.financeSpace.deleteMany();
  await prisma.user.deleteMany();

  const user = await prisma.user.create({
    data: {
      email: "user@example.com",
      name: "Demo User",
      passwordHash: "demo-password-hash",
      role: UserRole.USER,
      isBlocked: false,
      spaces: {
        create: [
          {
            name: "Asmeniniai finansai",
            description: "Kasdienės pajamos ir išlaidos",
            budgets: {
              create: [
                {
                  name: "Maistas",
                  limit: 450,
                  transactions: {
                    create: [
                      {
                        type: TransactionType.EXPENSE,
                        amount: 36.75,
                        comment: "Maisto prekės savaitei",
                        date: new Date("2026-09-20"),
                      },
                      {
                        type: TransactionType.EXPENSE,
                        amount: 12.5,
                        comment: "Pietūs mieste",
                        date: new Date("2026-09-22"),
                      },
                    ],
                  },
                },
                {
                  name: "Pajamos",
                  limit: 2500,
                  transactions: {
                    create: [
                      {
                        type: TransactionType.INCOME,
                        amount: 1800,
                        comment: "Atlyginimas",
                        date: new Date("2026-09-15"),
                      },
                    ],
                  },
                },
              ],
            },
          },
          {
            name: "Bendras buto biudžetas",
            description: "Bendrai nuomai ir komunaliniams",
            budgets: {
              create: [
                {
                  name: "Nuoma ir komunaliniai",
                  limit: 900,
                  transactions: {
                    create: [
                      {
                        type: TransactionType.EXPENSE,
                        amount: 520,
                        comment: "Nuoma",
                        date: new Date("2026-09-05"),
                      },
                      {
                        type: TransactionType.EXPENSE,
                        amount: 84.32,
                        comment: "Elektra ir vanduo",
                        date: new Date("2026-09-10"),
                      },
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
    },
  });

  await prisma.user.create({
    data: {
      email: "admin@example.com",
      name: "Admin User",
      passwordHash: "admin-password-hash",
      role: UserRole.ADMIN,
      isBlocked: false,
    },
  });

  console.log(`Seeded demo data for ${user.email}`);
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