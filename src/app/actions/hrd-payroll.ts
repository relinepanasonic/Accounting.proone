'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/api/supabase-admin';
import { getAuthenticatedWorkspaceContext } from '@/lib/auth/workspace-context';
import { isHrdBodRole, isMissingHrdTableError } from '@/lib/hrd/types';
import { createExpense, updateExpense } from '@/app/actions/expenses';

export interface SavePayrollRunInput {
  userId: string;
  payrollMonth: string; // YYYY-MM
  staffId: string;
  employeeName: string;
  roleTitle: string;
  department: string;
  bankInfo: string;
  baseSalary: number;
  allowances: number;
  commissionRate: number;
  commissionBase: number;
  bonusAmount: number;
  overtimePay: number;
  kasbonDeduction: number;
  latePenalty: number;
  unpaidLeaveDeduction: number;
  otherDeduction: number;
  attendanceDays: number;
  lateMinutes: number;
  overtimeMinutes: number;
  unpaidLeaveDays: number;
  status: 'draft' | 'approved' | 'paid';
  notes?: string;
}

export async function saveStaffPayrollRun(
  input: SavePayrollRunInput
): Promise<{ success: boolean; error?: string; warning?: string; expenseMade?: boolean }> {
  try {
    const supabase = await createClient();
    const ctx = await getAuthenticatedWorkspaceContext(supabase);
    if (!ctx.userId || !ctx.activeWorkspaceId) return { success: false, error: 'Please sign in again.' };
    if (!isHrdBodRole(ctx.role)) {
      return { success: false, error: 'Only BOD (Founder, Superadmin, Accounting) can save payroll calculations.' };
    }

    const baseSalary = Math.max(0, Math.round(Number(input.baseSalary || 0)));
    const allowances = Math.max(0, Math.round(Number(input.allowances || 0)));
    const commissionRate = Math.max(0, Math.min(100, Number(input.commissionRate || 0)));
    const commissionBase = Math.max(0, Math.round(Number(input.commissionBase || 0)));
    const commissionAmount = Math.round((commissionBase * commissionRate) / 100);
    const bonusAmount = Math.max(0, Math.round(Number(input.bonusAmount || 0)));
    const overtimePay = Math.max(0, Math.round(Number(input.overtimePay || 0)));

    const kasbonDeduction = Math.max(0, Math.round(Number(input.kasbonDeduction || 0)));
    const latePenalty = Math.max(0, Math.round(Number(input.latePenalty || 0)));
    const unpaidLeaveDeduction = Math.max(0, Math.round(Number(input.unpaidLeaveDeduction || 0)));
    const otherDeduction = Math.max(0, Math.round(Number(input.otherDeduction || 0)));

    const grossSalary = baseSalary + allowances + commissionAmount + bonusAmount + overtimePay;
    const totalDeductions = kasbonDeduction + latePenalty + unpaidLeaveDeduction + otherDeduction;
    const netSalary = Math.max(0, grossSalary - totalDeductions);

    const db = createAdminClient();
    const nowIso = new Date().toISOString();

    const { error } = await db.from('hrd_payroll_runs').upsert(
      {
        workspace_id: ctx.activeWorkspaceId,
        user_id: input.userId,
        payroll_month: input.payrollMonth,
        staff_id: input.staffId || null,
        employee_name: input.employeeName,
        role_title: input.roleTitle || null,
        department: input.department || null,
        bank_info: input.bankInfo || null,
        base_salary: baseSalary,
        allowances,
        commission_rate: commissionRate,
        commission_base: commissionBase,
        commission_amount: commissionAmount,
        bonus_amount: bonusAmount,
        overtime_pay: overtimePay,
        kasbon_deduction: kasbonDeduction,
        late_penalty: latePenalty,
        unpaid_leave_deduction: unpaidLeaveDeduction,
        other_deduction: otherDeduction,
        gross_salary: grossSalary,
        total_deductions: totalDeductions,
        net_salary: netSalary,
        attendance_days: Math.max(0, Math.round(Number(input.attendanceDays || 0))),
        late_minutes: Math.max(0, Math.round(Number(input.lateMinutes || 0))),
        overtime_minutes: Math.max(0, Math.round(Number(input.overtimeMinutes || 0))),
        unpaid_leave_days: Math.max(0, Number(input.unpaidLeaveDays || 0)),
        status: input.status,
        notes: input.notes?.trim() || null,
        paid_at: input.status === 'paid' ? nowIso : null,
        updated_by: ctx.userName || ctx.userEmail || 'BOD',
        updated_at: nowIso,
      },
      { onConflict: 'workspace_id,user_id,payroll_month' }
    );

    if (error) {
      return {
        success: false,
        error: isMissingHrdTableError(error)
          ? 'Run supabase/migrations/20261215_hrd_payroll_commission.sql in Supabase SQL Editor first.'
          : error.message,
      };
    }

    // An approved or paid run is a salary to pay: it becomes an expense (bill) in Expenses, so the bank line is matched to it in Bank Reconcile
    // and nobody types the salary again. One expense per run; a later change of the net salary updates it while it is not reconciled.
    let warning: string | undefined;
    let expenseMade = false;
    if (input.status !== 'draft' && netSalary > 0) {
      try {
        const { data: run } = await db.from('hrd_payroll_runs').select('id, expense_id').eq('workspace_id', ctx.activeWorkspaceId).eq('user_id', input.userId).eq('payroll_month', input.payrollMonth).maybeSingle();
        const { data: prof } = await db.from('employee_profiles').select('bank_account_name').eq('workspace_id', ctx.activeWorkspaceId).eq('user_id', input.userId).maybeSingle();
        const vendor = String(prof?.bank_account_name || input.employeeName || 'Staff').trim().toUpperCase();
        const shortName = String(input.employeeName || '').trim().split(/\s+/)[0] || 'Staff';
        const payload = { vendor, category: '6010 - Salaries, Wages & Benefits', dueDate: `${input.payrollMonth}-25`, amount: netSalary, notes: `Gaji ${shortName}` };
        if (run && !run.expense_id) {
          const made = await createExpense(payload);
          if (made?.id) { await db.from('hrd_payroll_runs').update({ expense_id: made.id }).eq('id', run.id); expenseMade = true; }
        } else if (run?.expense_id) {
          const { data: tx } = await db.from('transactions').select('id, amount, reconciled').eq('id', run.expense_id).maybeSingle();
          if (tx && !tx.reconciled && Math.round(Number(tx.amount)) !== netSalary) await updateExpense(run.expense_id, payload);
        }
      } catch (e: any) {
        warning = `Payroll saved, but the expense could not be made: ${e?.message || 'unknown error'}. Run supabase/migrations/20261208_payroll_expense_link.sql if you have not.`;
      }
      revalidatePath('/expenses');
    }

    revalidatePath('/payroll');
    return { success: true, warning, expenseMade };
  } catch (e: any) {
    return { success: false, error: e?.message || 'Failed to save payroll calculation.' };
  }
}

export async function saveAllPayrollRuns(
  items: SavePayrollRunInput[]
): Promise<{ success: boolean; savedCount?: number; error?: string }> {
  try {
    let savedCount = 0;
    for (const item of items) {
      const res = await saveStaffPayrollRun(item);
      if (!res.success) return { success: false, error: res.error };
      savedCount += 1;
    }
    return { success: true, savedCount };
  } catch (e: any) {
    return { success: false, error: e?.message || 'Failed to save all payroll rows.' };
  }
}
