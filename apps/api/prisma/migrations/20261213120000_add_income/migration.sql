CREATE TABLE "Income" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "source" TEXT NOT NULL,
    "comment" TEXT,
    "date" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "legacyTransactionId" INTEGER,
    CONSTRAINT "Income_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Income" ADD CONSTRAINT "Income_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "IncomeAllocation" (
    "id" SERIAL NOT NULL,
    "incomeId" INTEGER NOT NULL,
    "budgetId" INTEGER NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    CONSTRAINT "IncomeAllocation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "IncomeAllocation_incomeId_budgetId_key" ON "IncomeAllocation"("incomeId", "budgetId");
ALTER TABLE "IncomeAllocation" ADD CONSTRAINT "IncomeAllocation_incomeId_fkey" FOREIGN KEY ("incomeId") REFERENCES "Income"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "IncomeAllocation" ADD CONSTRAINT "IncomeAllocation_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "Income" ("userId", "amount", "source", "comment", "date", "createdAt", "updatedAt", "legacyTransactionId")
SELECT COALESCE(t."createdById", s."userID"), t."amount", COALESCE(NULLIF(t."comment", ''), 'Pajamos'), t."comment", t."date", t."createdAt", t."updatedAt", t."id"
FROM "Transaction" t
JOIN "Budget" b ON b."id" = t."budgetId"
JOIN "FinanceSpace" s ON s."id" = b."spaceId"
WHERE t."type" = 'INCOME';

INSERT INTO "IncomeAllocation" ("incomeId", "budgetId", "amount")
SELECT i."id", t."budgetId", t."amount"
FROM "Income" i
JOIN "Transaction" t ON t."id" = i."legacyTransactionId";

DELETE FROM "Transaction" WHERE "type" = 'INCOME';
ALTER TABLE "Income" DROP COLUMN "legacyTransactionId";
