-- Wyszukiwarka rejestru filtruje po fragmencie tekstu (ILIKE '%fraza%').
-- Indeks B-tree jest tu bezużyteczny, więc każde wyszukanie skanowało całą
-- tabelę. Trigramowy GIN obsługuje dopasowanie z wiodącym symbolem wieloznacznym.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Tabele są małe, więc zwykłe CREATE INDEX (blokada na czas budowy) jest
-- tańsze niż CONCURRENTLY, którego i tak nie da się uruchomić w transakcji
-- migracji Prismy.
CREATE INDEX "contractor_name_trgm" ON "Contractor" USING GIN ("name" gin_trgm_ops);

CREATE INDEX "document_invoice_number_trgm" ON "Document" USING GIN ("invoiceNumber" gin_trgm_ops);
