-- Remembers KSeF invoices rejected in the buffer, so the next import skips them.
CREATE TABLE "RejectedKSeFInvoice" (
    "ksefNumber" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RejectedKSeFInvoice_pkey" PRIMARY KEY ("ksefNumber")
);
