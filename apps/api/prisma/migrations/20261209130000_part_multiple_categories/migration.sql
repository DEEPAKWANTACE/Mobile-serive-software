-- A part can be listed under several categories (or none). Each entry is "Category" or "Category" || chr(31) || "Subcategory".
-- category / subcategory stay as the main (first) entry for purchase orders and reports.
ALTER TABLE "parts" ADD COLUMN "categories" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

UPDATE "parts"
SET "categories" = ARRAY[
  CASE WHEN COALESCE(TRIM("subcategory"), '') = '' THEN TRIM("category") ELSE TRIM("category") || chr(31) || TRIM("subcategory") END
]
WHERE COALESCE(TRIM("category"), '') <> '';
