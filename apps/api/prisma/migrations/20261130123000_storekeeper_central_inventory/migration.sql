-- AlterEnum
ALTER TYPE "StockTransferStatus" ADD VALUE IF NOT EXISTS 'REQUESTED';
ALTER TYPE "StockTransferStatus" ADD VALUE IF NOT EXISTS 'APPROVED';
ALTER TYPE "StockTransferStatus" ADD VALUE IF NOT EXISTS 'REJECTED';
ALTER TYPE "StockTransferStatus" ADD VALUE IF NOT EXISTS 'PARTIALLY_RECEIVED';

-- AlterEnum
ALTER TYPE "PurchaseOrderStatus" ADD VALUE IF NOT EXISTS 'DISPATCHED';
ALTER TYPE "PurchaseOrderStatus" ADD VALUE IF NOT EXISTS 'PARTIALLY_RECEIVED';
ALTER TYPE "PurchaseOrderStatus" ADD VALUE IF NOT EXISTS 'RECEIVED';
ALTER TYPE "PurchaseOrderStatus" ADD VALUE IF NOT EXISTS 'UNAVAILABLE';

-- AlterEnum
ALTER TYPE "PurchaseOrderSource" ADD VALUE IF NOT EXISTS 'AUTO_JOB';

-- CreateEnum
CREATE TYPE "AdjustmentRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "StockAdjustmentReason" AS ENUM ('DAMAGED', 'MISSING', 'MISMATCH', 'INCORRECT_ENTRY', 'OTHER');

-- AlterTable
ALTER TABLE "jobs"
  ADD COLUMN "spare_available_at" TIMESTAMP(3),
  ADD COLUMN "spare_available_note" TEXT;

-- AlterTable
ALTER TABLE "parts"
  ADD COLUMN "branch_sale_price" DECIMAL(10,2);

-- AlterTable
ALTER TABLE "stock_transfers"
  ALTER COLUMN "sent_by_id" DROP NOT NULL,
  ALTER COLUMN "sent_at" DROP NOT NULL,
  ADD COLUMN "requested_by_id" UUID,
  ADD COLUMN "requested_at" TIMESTAMP(3),
  ADD COLUMN "approved_by_id" UUID,
  ADD COLUMN "approved_at" TIMESTAMP(3),
  ADD COLUMN "shortage_resolved" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "shortage_note" TEXT;

-- AlterTable
ALTER TABLE "purchase_orders"
  ADD COLUMN "job_id" UUID;

-- CreateTable
CREATE TABLE "suppliers" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "gstin" TEXT,
    "address" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_bills" (
    "id" UUID NOT NULL,
    "bill_number" TEXT NOT NULL,
    "supplier_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "purchase_date" TEXT NOT NULL,
    "total_amount" DECIMAL(12,2) NOT NULL,
    "note" TEXT,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_bills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_bill_items" (
    "id" UUID NOT NULL,
    "bill_id" UUID NOT NULL,
    "part_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "purchase_rate" DECIMAL(10,2) NOT NULL,
    "branch_sale_rate" DECIMAL(10,2),
    "customer_rate" DECIMAL(10,2),
    "line_total" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "purchase_bill_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "po_remarks" (
    "id" UUID NOT NULL,
    "purchase_order_id" UUID NOT NULL,
    "remark" TEXT NOT NULL,
    "status" "PurchaseOrderStatus",
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "po_remarks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "po_status_history" (
    "id" UUID NOT NULL,
    "purchase_order_id" UUID NOT NULL,
    "from_status" "PurchaseOrderStatus",
    "to_status" "PurchaseOrderStatus" NOT NULL,
    "note" TEXT,
    "changed_by_id" UUID NOT NULL,
    "changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "po_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_adjustment_requests" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "part_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "reason" "StockAdjustmentReason" NOT NULL,
    "note" TEXT NOT NULL,
    "status" "AdjustmentRequestStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID NOT NULL,
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),
    "decision_note" TEXT,

    CONSTRAINT "stock_adjustment_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "purchase_orders_job_id_idx" ON "purchase_orders"("job_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_bills_supplier_id_bill_number_key" ON "purchase_bills"("supplier_id", "bill_number");

-- CreateIndex
CREATE INDEX "purchase_bills_branch_id_purchase_date_idx" ON "purchase_bills"("branch_id", "purchase_date");

-- CreateIndex
CREATE INDEX "purchase_bill_items_bill_id_idx" ON "purchase_bill_items"("bill_id");

-- CreateIndex
CREATE INDEX "purchase_bill_items_part_id_idx" ON "purchase_bill_items"("part_id");

-- CreateIndex
CREATE INDEX "po_remarks_purchase_order_id_created_at_idx" ON "po_remarks"("purchase_order_id", "created_at");

-- CreateIndex
CREATE INDEX "po_status_history_purchase_order_id_changed_at_idx" ON "po_status_history"("purchase_order_id", "changed_at");

-- CreateIndex
CREATE INDEX "stock_adjustment_requests_branch_id_status_idx" ON "stock_adjustment_requests"("branch_id", "status");

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_bills" ADD CONSTRAINT "purchase_bills_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_bills" ADD CONSTRAINT "purchase_bills_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_bills" ADD CONSTRAINT "purchase_bills_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_bill_items" ADD CONSTRAINT "purchase_bill_items_bill_id_fkey" FOREIGN KEY ("bill_id") REFERENCES "purchase_bills"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_bill_items" ADD CONSTRAINT "purchase_bill_items_part_id_fkey" FOREIGN KEY ("part_id") REFERENCES "parts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "po_remarks" ADD CONSTRAINT "po_remarks_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "po_remarks" ADD CONSTRAINT "po_remarks_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "po_status_history" ADD CONSTRAINT "po_status_history_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "po_status_history" ADD CONSTRAINT "po_status_history_changed_by_id_fkey" FOREIGN KEY ("changed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustment_requests" ADD CONSTRAINT "stock_adjustment_requests_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustment_requests" ADD CONSTRAINT "stock_adjustment_requests_part_id_fkey" FOREIGN KEY ("part_id") REFERENCES "parts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustment_requests" ADD CONSTRAINT "stock_adjustment_requests_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustment_requests" ADD CONSTRAINT "stock_adjustment_requests_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
