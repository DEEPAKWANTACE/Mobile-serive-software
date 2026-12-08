-- Spare parts picked for the phone's model on the job sheet (a quote; stock is not touched).
CREATE TABLE "job_quoted_parts" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "part_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT,
    "unit_price" DECIMAL(10,2) NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_quoted_parts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "job_quoted_parts_job_id_idx" ON "job_quoted_parts"("job_id");

ALTER TABLE "job_quoted_parts" ADD CONSTRAINT "job_quoted_parts_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "job_quoted_parts" ADD CONSTRAINT "job_quoted_parts_part_id_fkey" FOREIGN KEY ("part_id") REFERENCES "parts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
