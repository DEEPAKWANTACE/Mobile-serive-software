-- CreateTable
CREATE TABLE "sales_categories" (
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "sales_categories_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "sales_categories_name_key" ON "sales_categories"("name");

-- The three categories that were fixed until now. New ones go between Accessories and Other.
INSERT INTO "sales_categories" ("key", "name", "sort_order") VALUES ('MOBILE', 'Mobile', 1), ('ACCESSORY', 'Accessories', 2), ('OTHER', 'Other', 1000);

-- AlterTable: the enum becomes text, every stored value stays as it is
ALTER TABLE "sales_subcategories" ALTER COLUMN "category" TYPE TEXT USING "category"::TEXT;
ALTER TABLE "sales_products" ALTER COLUMN "category" TYPE TEXT USING "category"::TEXT;
ALTER TABLE "sales_invoice_lines" ALTER COLUMN "category" TYPE TEXT USING "category"::TEXT;

-- DropEnum
DROP TYPE "SalesCategory";

-- AddForeignKey
ALTER TABLE "sales_subcategories" ADD CONSTRAINT "sales_subcategories_category_fkey" FOREIGN KEY ("category") REFERENCES "sales_categories"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_products" ADD CONSTRAINT "sales_products_category_fkey" FOREIGN KEY ("category") REFERENCES "sales_categories"("key") ON DELETE RESTRICT ON UPDATE CASCADE;
