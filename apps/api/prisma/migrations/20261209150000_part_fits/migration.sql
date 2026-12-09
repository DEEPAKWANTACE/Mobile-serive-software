-- A spare part can fit several phones: a brand and model, or a brand alone (any model of it). No rows = any phone.
-- parts.brand_id / device_model_id stay as the main (first) fit for purchase orders, transfers and reports.
CREATE TABLE "part_fits" (
    "id" UUID NOT NULL,
    "part_id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "device_model_id" UUID,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "part_fits_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "part_fits_part_id_sort_order_idx" ON "part_fits"("part_id", "sort_order");
CREATE INDEX "part_fits_brand_id_idx" ON "part_fits"("brand_id");
CREATE INDEX "part_fits_device_model_id_idx" ON "part_fits"("device_model_id");

ALTER TABLE "part_fits" ADD CONSTRAINT "part_fits_part_id_fkey" FOREIGN KEY ("part_id") REFERENCES "parts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "part_fits" ADD CONSTRAINT "part_fits_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "part_fits" ADD CONSTRAINT "part_fits_device_model_id_fkey" FOREIGN KEY ("device_model_id") REFERENCES "device_models"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Every part's current brand / model becomes its first fit.
INSERT INTO "part_fits" ("id", "part_id", "brand_id", "device_model_id", "sort_order")
SELECT gen_random_uuid(), p."id", COALESCE(p."brand_id", m."brand_id"), p."device_model_id", 0
FROM "parts" p
LEFT JOIN "device_models" m ON m."id" = p."device_model_id"
WHERE COALESCE(p."brand_id", m."brand_id") IS NOT NULL;
