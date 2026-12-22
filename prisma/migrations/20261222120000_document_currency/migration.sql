-- Every amount used to be shown as PLN, although the invoice currency was already
-- stored in "xmlData". Existing uploads get their real currency back.
ALTER TABLE "Document" ADD COLUMN "currency" CHAR(3) NOT NULL DEFAULT 'PLN';

UPDATE "Document"
SET "currency" = "xmlData"->>'currency'
WHERE "xmlData"->>'currency' ~ '^[A-Z]{3}$';
