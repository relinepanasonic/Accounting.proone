-- The expense (bill) that an approved / paid payroll run made in Expenses: the bank line is then matched to it in Bank Reconcile.
ALTER TABLE public.hrd_payroll_runs ADD COLUMN IF NOT EXISTS expense_id uuid;
