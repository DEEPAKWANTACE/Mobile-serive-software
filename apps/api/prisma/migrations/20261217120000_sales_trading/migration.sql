-- Sales & Trading department: own tables only. Service tables are untouched except jobs.cancel_refund_split.

-- CreateEnum
CREATE TYPE "SalesCategory" AS ENUM ('MOBILE', 'ACCESSORY', 'OTHER');

-- CreateEnum
CREATE TYPE "SalesCondition" AS ENUM ('NEW', 'USED');

-- CreateEnum
CREATE TYPE "SalesPayMode" AS ENUM ('CASH', 'UPI', 'CARD', 'EMI', 'EXCHANGE', 'CREDIT_NOTE');

-- CreateEnum
CREATE TYPE "SalesPaymentKind" AS ENUM ('RECEIPT', 'REFUND');

-- CreateEnum
CREATE TYPE "SalesMovementType" AS ENUM ('OPENING', 'PURCHASE', 'PURCHASE_CANCEL', 'TRANSFER_OUT', 'TRANSFER_IN', 'SALE', 'SALE_CANCEL', 'RETURN', 'EXCHANGE_IN', 'EXCHANGE_OUT', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "SalesUnitStatus" AS ENUM ('IN_STOCK', 'IN_TRANSIT', 'SOLD', 'REMOVED');

-- CreateEnum
CREATE TYPE "SalesInvoiceStatus" AS ENUM ('ACTIVE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SalesTransferStatus" AS ENUM ('SENT', 'RECEIVED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'SALES_OPERATOR';

-- AlterTable
ALTER TABLE "jobs" ADD COLUMN     "cancel_refund_split" JSONB;

-- CreateTable
CREATE TABLE "sales_subcategories" (
    "id" UUID NOT NULL,
    "category" "SalesCategory" NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "sales_subcategories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_products" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" "SalesCategory" NOT NULL,
    "subcategory_id" UUID,
    "brand" TEXT,
    "model" TEXT,
    "color" TEXT,
    "condition" "SalesCondition" NOT NULL DEFAULT 'NEW',
    "hsn_code" TEXT,
    "gst_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "tax_inclusive" BOOLEAN NOT NULL DEFAULT true,
    "selling_price" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "latest_cost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "average_cost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "warranty" TEXT,
    "reorder_level" INTEGER NOT NULL DEFAULT 1,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_stocks" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "sales_stocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_units" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "imei1" TEXT NOT NULL,
    "imei2" TEXT,
    "active_imei" TEXT,
    "status" "SalesUnitStatus" NOT NULL DEFAULT 'IN_STOCK',
    "cost" DECIMAL(12,2) NOT NULL,
    "selling_price" DECIMAL(12,2),
    "purchase_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_movements" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "type" "SalesMovementType" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "unit_cost" DECIMAL(12,2),
    "imeis" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reference" TEXT,
    "note" TEXT,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_suppliers" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "gstin" TEXT,
    "address" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_purchases" (
    "id" UUID NOT NULL,
    "bill_number" TEXT NOT NULL,
    "supplier_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "purchase_date" TEXT NOT NULL,
    "subtotal" DECIMAL(12,2) NOT NULL,
    "discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "gst_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(12,2) NOT NULL,
    "note" TEXT,
    "cancelled_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_purchases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_purchase_items" (
    "id" UUID NOT NULL,
    "purchase_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "rate" DECIMAL(12,2) NOT NULL,
    "gst_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "unit_cost" DECIMAL(12,2) NOT NULL,
    "line_total" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "sales_purchase_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_supplier_payments" (
    "id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "purchase_id" UUID,
    "branch_id" UUID NOT NULL,
    "mode" "SalesPayMode" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "reference" TEXT,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_supplier_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_transfers" (
    "id" UUID NOT NULL,
    "transfer_number" TEXT NOT NULL,
    "from_branch_id" UUID NOT NULL,
    "to_branch_id" UUID NOT NULL,
    "status" "SalesTransferStatus" NOT NULL DEFAULT 'SENT',
    "note" TEXT,
    "sent_by_id" UUID NOT NULL,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "received_by_id" UUID,
    "received_at" TIMESTAMP(3),

    CONSTRAINT "sales_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_transfer_lines" (
    "id" UUID NOT NULL,
    "transfer_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "imeis" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "sales_transfer_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_invoices" (
    "id" UUID NOT NULL,
    "invoice_number" TEXT NOT NULL,
    "branch_id" UUID NOT NULL,
    "is_gst" BOOLEAN NOT NULL,
    "customer_name" TEXT NOT NULL,
    "customer_phone" TEXT NOT NULL,
    "customer_address" TEXT,
    "customer_gstin" TEXT,
    "place_of_supply" TEXT,
    "is_inter_state" BOOLEAN NOT NULL DEFAULT false,
    "gross_amount" DECIMAL(12,2) NOT NULL,
    "discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "taxable" DECIMAL(12,2) NOT NULL,
    "gst_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(12,2) NOT NULL,
    "paid" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "return_adjusted" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "due" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "shop" JSONB NOT NULL,
    "status" "SalesInvoiceStatus" NOT NULL DEFAULT 'ACTIVE',
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by_id" UUID,
    "cancel_reason" TEXT,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_invoice_lines" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "unit_id" UUID,
    "category" "SalesCategory" NOT NULL,
    "subcategory" TEXT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "brand" TEXT,
    "model" TEXT,
    "condition" "SalesCondition" NOT NULL,
    "imei1" TEXT,
    "imei2" TEXT,
    "serial_number" TEXT,
    "hsn_code" TEXT,
    "gst_rate" DECIMAL(5,2) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "rate" DECIMAL(12,2) NOT NULL,
    "discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "taxable" DECIMAL(12,2) NOT NULL,
    "gst_amount" DECIMAL(12,2) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "unit_cost" DECIMAL(12,2) NOT NULL,
    "warranty" TEXT,
    "returned_qty" INTEGER NOT NULL DEFAULT 0,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "sales_invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_payments" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "return_id" UUID,
    "kind" "SalesPaymentKind" NOT NULL,
    "mode" "SalesPayMode" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "reference" TEXT,
    "unit_id" UUID,
    "received_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_returns" (
    "id" UUID NOT NULL,
    "return_number" TEXT NOT NULL,
    "invoice_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "taxable" DECIMAL(12,2) NOT NULL,
    "gst_amount" DECIMAL(12,2) NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "adjusted_to_due" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "refunded" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "credit_used" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_return_lines" (
    "id" UUID NOT NULL,
    "return_id" UUID NOT NULL,
    "invoice_line_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "taxable" DECIMAL(12,2) NOT NULL,
    "gst_amount" DECIMAL(12,2) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "restocked" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "sales_return_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_expenses" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "mode" "SalesPayMode" NOT NULL,
    "expense_date" TEXT NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMP(3),
    "voided_by_id" UUID,
    "void_reason" TEXT,

    CONSTRAINT "sales_expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_day_closings" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "date" TEXT NOT NULL,
    "expected_cash" DECIMAL(12,2) NOT NULL,
    "counted_cash" DECIMAL(12,2) NOT NULL,
    "note" TEXT,
    "closed_by_id" UUID NOT NULL,
    "closed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_day_closings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_counters" (
    "key" TEXT NOT NULL,
    "last_value" INTEGER NOT NULL,

    CONSTRAINT "sales_counters_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "sales_settings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "cost_method" TEXT NOT NULL DEFAULT 'LATEST',
    "tax_inclusive" BOOLEAN NOT NULL DEFAULT true,
    "category_defaults" JSONB NOT NULL,

    CONSTRAINT "sales_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_branch_settings" (
    "branch_id" UUID NOT NULL,
    "shop_name" TEXT,
    "gstin" TEXT,
    "address" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "invoice_terms" TEXT,
    "gst_prefix" TEXT,
    "bill_prefix" TEXT,
    "max_discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 10,
    "counter_can_edit_rate" BOOLEAN NOT NULL DEFAULT true,
    "counter_can_return" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "sales_branch_settings_pkey" PRIMARY KEY ("branch_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sales_subcategories_category_name_key" ON "sales_subcategories"("category", "name");

-- CreateIndex
CREATE UNIQUE INDEX "sales_products_code_key" ON "sales_products"("code");

-- CreateIndex
CREATE INDEX "sales_products_category_is_active_idx" ON "sales_products"("category", "is_active");

-- CreateIndex
CREATE INDEX "sales_stocks_branch_id_idx" ON "sales_stocks"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_stocks_product_id_branch_id_key" ON "sales_stocks"("product_id", "branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_units_active_imei_key" ON "sales_units"("active_imei");

-- CreateIndex
CREATE INDEX "sales_units_product_id_branch_id_status_idx" ON "sales_units"("product_id", "branch_id", "status");

-- CreateIndex
CREATE INDEX "sales_units_imei1_idx" ON "sales_units"("imei1");

-- CreateIndex
CREATE INDEX "sales_units_imei2_idx" ON "sales_units"("imei2");

-- CreateIndex
CREATE INDEX "sales_movements_branch_id_created_at_idx" ON "sales_movements"("branch_id", "created_at");

-- CreateIndex
CREATE INDEX "sales_movements_product_id_branch_id_created_at_idx" ON "sales_movements"("product_id", "branch_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "sales_suppliers_name_key" ON "sales_suppliers"("name");

-- CreateIndex
CREATE INDEX "sales_purchases_branch_id_purchase_date_idx" ON "sales_purchases"("branch_id", "purchase_date");

-- CreateIndex
CREATE INDEX "sales_purchases_supplier_id_idx" ON "sales_purchases"("supplier_id");

-- CreateIndex
CREATE INDEX "sales_purchase_items_purchase_id_idx" ON "sales_purchase_items"("purchase_id");

-- CreateIndex
CREATE INDEX "sales_purchase_items_product_id_idx" ON "sales_purchase_items"("product_id");

-- CreateIndex
CREATE INDEX "sales_supplier_payments_supplier_id_idx" ON "sales_supplier_payments"("supplier_id");

-- CreateIndex
CREATE INDEX "sales_supplier_payments_branch_id_created_at_idx" ON "sales_supplier_payments"("branch_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "sales_transfers_transfer_number_key" ON "sales_transfers"("transfer_number");

-- CreateIndex
CREATE INDEX "sales_transfers_to_branch_id_status_idx" ON "sales_transfers"("to_branch_id", "status");

-- CreateIndex
CREATE INDEX "sales_transfers_from_branch_id_status_idx" ON "sales_transfers"("from_branch_id", "status");

-- CreateIndex
CREATE INDEX "sales_transfer_lines_transfer_id_idx" ON "sales_transfer_lines"("transfer_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_invoices_invoice_number_key" ON "sales_invoices"("invoice_number");

-- CreateIndex
CREATE INDEX "sales_invoices_branch_id_created_at_idx" ON "sales_invoices"("branch_id", "created_at");

-- CreateIndex
CREATE INDEX "sales_invoices_customer_phone_idx" ON "sales_invoices"("customer_phone");

-- CreateIndex
CREATE INDEX "sales_invoice_lines_invoice_id_idx" ON "sales_invoice_lines"("invoice_id");

-- CreateIndex
CREATE INDEX "sales_invoice_lines_product_id_idx" ON "sales_invoice_lines"("product_id");

-- CreateIndex
CREATE INDEX "sales_payments_invoice_id_idx" ON "sales_payments"("invoice_id");

-- CreateIndex
CREATE INDEX "sales_payments_branch_id_created_at_idx" ON "sales_payments"("branch_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "sales_returns_return_number_key" ON "sales_returns"("return_number");

-- CreateIndex
CREATE INDEX "sales_returns_branch_id_created_at_idx" ON "sales_returns"("branch_id", "created_at");

-- CreateIndex
CREATE INDEX "sales_returns_invoice_id_idx" ON "sales_returns"("invoice_id");

-- CreateIndex
CREATE INDEX "sales_return_lines_return_id_idx" ON "sales_return_lines"("return_id");

-- CreateIndex
CREATE INDEX "sales_return_lines_invoice_line_id_idx" ON "sales_return_lines"("invoice_line_id");

-- CreateIndex
CREATE INDEX "sales_expenses_branch_id_expense_date_idx" ON "sales_expenses"("branch_id", "expense_date");

-- CreateIndex
CREATE UNIQUE INDEX "sales_day_closings_branch_id_date_key" ON "sales_day_closings"("branch_id", "date");

-- AddForeignKey
ALTER TABLE "sales_products" ADD CONSTRAINT "sales_products_subcategory_id_fkey" FOREIGN KEY ("subcategory_id") REFERENCES "sales_subcategories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_stocks" ADD CONSTRAINT "sales_stocks_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "sales_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_stocks" ADD CONSTRAINT "sales_stocks_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_units" ADD CONSTRAINT "sales_units_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "sales_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_units" ADD CONSTRAINT "sales_units_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_units" ADD CONSTRAINT "sales_units_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "sales_purchases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_movements" ADD CONSTRAINT "sales_movements_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "sales_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_movements" ADD CONSTRAINT "sales_movements_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_movements" ADD CONSTRAINT "sales_movements_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_purchases" ADD CONSTRAINT "sales_purchases_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "sales_suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_purchases" ADD CONSTRAINT "sales_purchases_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_purchases" ADD CONSTRAINT "sales_purchases_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_purchase_items" ADD CONSTRAINT "sales_purchase_items_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "sales_purchases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_purchase_items" ADD CONSTRAINT "sales_purchase_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "sales_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_supplier_payments" ADD CONSTRAINT "sales_supplier_payments_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "sales_suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_supplier_payments" ADD CONSTRAINT "sales_supplier_payments_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "sales_purchases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_supplier_payments" ADD CONSTRAINT "sales_supplier_payments_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_supplier_payments" ADD CONSTRAINT "sales_supplier_payments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_transfers" ADD CONSTRAINT "sales_transfers_from_branch_id_fkey" FOREIGN KEY ("from_branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_transfers" ADD CONSTRAINT "sales_transfers_to_branch_id_fkey" FOREIGN KEY ("to_branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_transfers" ADD CONSTRAINT "sales_transfers_sent_by_id_fkey" FOREIGN KEY ("sent_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_transfers" ADD CONSTRAINT "sales_transfers_received_by_id_fkey" FOREIGN KEY ("received_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_transfer_lines" ADD CONSTRAINT "sales_transfer_lines_transfer_id_fkey" FOREIGN KEY ("transfer_id") REFERENCES "sales_transfers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_transfer_lines" ADD CONSTRAINT "sales_transfer_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "sales_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoice_lines" ADD CONSTRAINT "sales_invoice_lines_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "sales_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoice_lines" ADD CONSTRAINT "sales_invoice_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "sales_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoice_lines" ADD CONSTRAINT "sales_invoice_lines_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "sales_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_payments" ADD CONSTRAINT "sales_payments_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_payments" ADD CONSTRAINT "sales_payments_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "sales_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_payments" ADD CONSTRAINT "sales_payments_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "sales_returns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_payments" ADD CONSTRAINT "sales_payments_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "sales_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_payments" ADD CONSTRAINT "sales_payments_received_by_id_fkey" FOREIGN KEY ("received_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "sales_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return_lines" ADD CONSTRAINT "sales_return_lines_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "sales_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return_lines" ADD CONSTRAINT "sales_return_lines_invoice_line_id_fkey" FOREIGN KEY ("invoice_line_id") REFERENCES "sales_invoice_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_expenses" ADD CONSTRAINT "sales_expenses_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_expenses" ADD CONSTRAINT "sales_expenses_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_expenses" ADD CONSTRAINT "sales_expenses_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_day_closings" ADD CONSTRAINT "sales_day_closings_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_day_closings" ADD CONSTRAINT "sales_day_closings_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_branch_settings" ADD CONSTRAINT "sales_branch_settings_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
