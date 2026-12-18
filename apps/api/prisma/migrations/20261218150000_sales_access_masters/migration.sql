-- AlterTable
ALTER TABLE "sales_settings" ADD COLUMN     "access" JSONB,
ADD COLUMN     "invoice_notes" TEXT,
ADD COLUMN     "pay_modes_off" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "sales_options" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "parent" TEXT NOT NULL DEFAULT '',
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "sales_options_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sales_options_type_parent_name_key" ON "sales_options"("type", "parent", "name");

-- Lists that were fixed in the app until now.
INSERT INTO "sales_options" ("id", "type", "name")
SELECT gen_random_uuid(), v.type, v.name FROM (VALUES
  ('EXPENSE', 'Transport / courier'), ('EXPENSE', 'Packing material'), ('EXPENSE', 'Advertising'), ('EXPENSE', 'Salary / incentive'), ('EXPENSE', 'Rent'),
  ('EXPENSE', 'Electricity'), ('EXPENSE', 'Tea / snacks'), ('EXPENSE', 'Stationery'), ('EXPENSE', 'Bank / card charges'), ('EXPENSE', 'Other'),
  ('WARRANTY', '1 month'), ('WARRANTY', '3 months'), ('WARRANTY', '6 months'), ('WARRANTY', '1 year'), ('WARRANTY', '2 years'),
  ('BOX_CONTENT', 'Phone'), ('BOX_CONTENT', 'Charger'), ('BOX_CONTENT', 'Cable'), ('BOX_CONTENT', 'SIM pin'), ('BOX_CONTENT', 'Manual'), ('BOX_CONTENT', 'Back cover'), ('BOX_CONTENT', 'Earphones'),
  ('RETURN_REASON', 'Not working'), ('RETURN_REASON', 'Wrong item given'), ('RETURN_REASON', 'Customer changed mind'), ('RETURN_REASON', 'Exchange for another item'),
  ('CANCEL_REASON', 'Billed by mistake'), ('CANCEL_REASON', 'Wrong item or rate'), ('CANCEL_REASON', 'Customer did not take the goods'),
  ('STOCK_REASON', 'Count correction'), ('STOCK_REASON', 'Damaged'), ('STOCK_REASON', 'Lost'), ('STOCK_REASON', 'Used in the shop')
) AS v(type, name);

-- Brands, models and colours already used on products; spellings that differ only in capitals are listed once.
INSERT INTO "sales_options" ("id", "type", "name")
SELECT gen_random_uuid(), 'BRAND', min("brand") FROM "sales_products" WHERE "brand" IS NOT NULL GROUP BY lower("brand");
INSERT INTO "sales_options" ("id", "type", "parent", "name")
SELECT gen_random_uuid(), 'MODEL', b."name", min(p."model") FROM "sales_products" p JOIN "sales_options" b ON b."type" = 'BRAND' AND lower(b."name") = lower(p."brand")
WHERE p."model" IS NOT NULL GROUP BY b."name", lower(p."model");
INSERT INTO "sales_options" ("id", "type", "name")
SELECT gen_random_uuid(), 'COLOUR', min("color") FROM "sales_products" WHERE "color" IS NOT NULL GROUP BY lower("color");
