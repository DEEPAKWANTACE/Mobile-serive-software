-- A branch can hide a shared (Super Admin) spare part from its own lists.
CREATE TABLE "branch_hidden_parts" (
    "branch_id" UUID NOT NULL,
    "part_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "branch_hidden_parts_pkey" PRIMARY KEY ("branch_id","part_id")
);

ALTER TABLE "branch_hidden_parts" ADD CONSTRAINT "branch_hidden_parts_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_hidden_parts" ADD CONSTRAINT "branch_hidden_parts_part_id_fkey" FOREIGN KEY ("part_id") REFERENCES "parts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Every branch gets its own copy of the shared part categories (the master list plus names used by shared parts),
-- which it can then rename or remove freely.
CREATE TEMP TABLE "_shared_cats" AS
  SELECT DISTINCT c."name" AS cat, NULL::text AS sub FROM "part_categories" c WHERE c."branch_id" IS NULL AND c."parent_id" IS NULL
  UNION
  SELECT DISTINCT p."name", c."name" FROM "part_categories" c JOIN "part_categories" p ON p."id" = c."parent_id" WHERE c."branch_id" IS NULL
  UNION
  SELECT DISTINCT "category", NULL FROM "parts" WHERE "branch_id" IS NULL AND "category" IS NOT NULL AND "category" <> ''
  UNION
  SELECT DISTINCT "category", "subcategory" FROM "parts" WHERE "branch_id" IS NULL AND "category" IS NOT NULL AND "category" <> '' AND "subcategory" IS NOT NULL AND "subcategory" <> '';

INSERT INTO "part_categories" ("id", "branch_id", "name")
SELECT gen_random_uuid(), b."id", s.cat
FROM "branches" b
CROSS JOIN (SELECT DISTINCT cat FROM "_shared_cats") s
WHERE NOT EXISTS (
  SELECT 1 FROM "part_categories" x WHERE x."branch_id" = b."id" AND x."parent_id" IS NULL AND lower(x."name") = lower(s.cat)
);

INSERT INTO "part_categories" ("id", "branch_id", "name", "parent_id")
SELECT gen_random_uuid(), b."id", s.sub, par."id"
FROM "branches" b
JOIN "_shared_cats" s ON s.sub IS NOT NULL
JOIN LATERAL (
  SELECT x."id" FROM "part_categories" x WHERE x."branch_id" = b."id" AND x."parent_id" IS NULL AND lower(x."name") = lower(s.cat) ORDER BY x."created_at" LIMIT 1
) par ON true
WHERE NOT EXISTS (
  SELECT 1 FROM "part_categories" y WHERE y."branch_id" = b."id" AND y."parent_id" = par."id" AND lower(y."name") = lower(s.sub)
);

DROP TABLE "_shared_cats";
