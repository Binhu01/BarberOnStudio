BEGIN;
-- The wider chk_document_type constraint already validates purchase documents.
-- Remove the older order/quote-only check that still blocks their numbering.
ALTER TABLE document_sequences DROP CONSTRAINT IF EXISTS document_sequences_document_type_check;
COMMIT;
