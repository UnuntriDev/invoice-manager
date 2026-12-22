-- A cost invoice and a sales invoice may share a number and a contractor.
ALTER TABLE "Document" ADD COLUMN "direction" "DocumentDirection";

UPDATE "Document"
SET "direction" = "DocumentType"."direction"
FROM "DocumentType"
WHERE "DocumentType"."id" = "Document"."documentTypeId";

ALTER TABLE "Document" ALTER COLUMN "direction" SET NOT NULL;

DROP INDEX "Document_invoiceNumber_contractorId_key";
CREATE UNIQUE INDEX "Document_invoiceNumber_contractorId_direction_key"
ON "Document"("invoiceNumber", "contractorId", "direction");
