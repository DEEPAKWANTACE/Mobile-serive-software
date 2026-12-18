-- CreateTable
CREATE TABLE "service_list_items" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "service_list_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "service_list_items_type_name_key" ON "service_list_items"("type", "name");

-- Lists that were fixed in the app until now.
INSERT INTO "service_list_items" ("id", "type", "name")
SELECT gen_random_uuid(), v.type, v.name FROM (VALUES
  ('EXPENSE', 'Tea / snacks'), ('EXPENSE', 'Travel / conveyance'), ('EXPENSE', 'Courier'), ('EXPENSE', 'Stationery'), ('EXPENSE', 'Electricity'), ('EXPENSE', 'Rent'),
  ('EXPENSE', 'Salary / advance'), ('EXPENSE', 'Spare purchase (cash)'), ('EXPENSE', 'Repairs & maintenance'), ('EXPENSE', 'Tea'), ('EXPENSE', 'Snacks'), ('EXPENSE', 'Breakfast'),
  ('EXPENSE', 'Drinking water'), ('EXPENSE', 'Office maintenance'), ('EXPENSE', 'Transportation'), ('EXPENSE', 'Staff expenses'), ('EXPENSE', 'Miscellaneous'), ('EXPENSE', 'Other'),
  ('REPAIR_WARRANTY', 'No warranty'), ('REPAIR_WARRANTY', '7 days'), ('REPAIR_WARRANTY', '15 days'), ('REPAIR_WARRANTY', '30 days'), ('REPAIR_WARRANTY', '3 months'), ('REPAIR_WARRANTY', '6 months'),
  ('PART_WARRANTY', 'No warranty'), ('PART_WARRANTY', '7 days'), ('PART_WARRANTY', '15 days'), ('PART_WARRANTY', '30 days'), ('PART_WARRANTY', '3 months'), ('PART_WARRANTY', '6 months'), ('PART_WARRANTY', '1 year')
) AS v(type, name);
