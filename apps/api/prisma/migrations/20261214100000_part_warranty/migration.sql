-- Warranty a spare part comes with ("3 months", "6 months" ...), picked when the part is added. NULL = not set.
ALTER TABLE "parts" ADD COLUMN "warranty" TEXT;
