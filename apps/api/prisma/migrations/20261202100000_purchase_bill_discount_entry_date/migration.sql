-- AlterTable
ALTER TABLE "purchase_bills"
  ADD COLUMN "entry_date" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "subtotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN "discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN "discount_amount" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- Existing bills: no discount, entered on the invoice date.
UPDATE "purchase_bills" SET "entry_date" = "purchase_date", "subtotal" = "total_amount";
