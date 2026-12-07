-- One reconciled expense belongs to ONE bank line. (Four equal salary lines were all linked to the same expense and looked reconciled.)
-- The database now refuses a second line on the same transaction. Older double links were cleaned first.
CREATE UNIQUE INDEX IF NOT EXISTS bank_statement_lines_one_per_transaction ON public.bank_statement_lines (transaction_id) WHERE transaction_id IS NOT NULL;
