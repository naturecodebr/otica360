import { CashMovement, CashSession, Installment, InstallmentPlan } from '../types/optical';

// Mesmas regras de create_installment_plan (migration 008):
// parcelas iguais em centavos, a última leva o resto; vencimento mensal
// a partir do primeiro, preso ao último dia do mês (31/01 -> 28/02 -> 31/03).

export interface InstallmentDraft {
  number: number;
  dueDate: string;
  amount: number;
}

export function addMonthsClamped(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const totalMonths = y * 12 + (m - 1) + months;
  const year = Math.floor(totalMonths / 12);
  const month = totalMonths % 12; // 0-11
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(d, lastDay);
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function toCents(value: number): number {
  return Math.round(value * 100);
}

export function validatePlan(total: number, downPayment: number, count: number, firstDueDate: string): string[] {
  const errors: string[] = [];
  if (!(total > 0)) errors.push('O total deve ser maior que zero.');
  if (downPayment < 0 || downPayment >= total) errors.push('A entrada deve ser menor que o total.');
  if (!Number.isInteger(count) || count < 1 || count > 24) errors.push('O número de parcelas deve ser de 1 a 24.');
  if (!firstDueDate) errors.push('Informe o primeiro vencimento.');
  if (errors.length === 0 && toCents(total) - toCents(downPayment) < count) {
    errors.push('Valor financiado pequeno demais para esse número de parcelas.');
  }
  return errors;
}

export function splitInstallments(total: number, downPayment: number, count: number, firstDueDate: string): InstallmentDraft[] {
  const financed = toCents(total) - toCents(downPayment);
  const base = Math.floor(financed / count);
  return Array.from({ length: count }, (_, i) => ({
    number: i + 1,
    dueDate: addMonthsClamped(firstDueDate, i),
    amount: (i === count - 1 ? financed - base * (count - 1) : base) / 100,
  }));
}

export function installmentBalance(i: Pick<Installment, 'amount' | 'paidAmount'>): number {
  return (toCents(i.amount) - toCents(i.paidAmount)) / 100;
}

export function isInstallmentOverdue(i: Pick<Installment, 'status' | 'dueDate'>, today: string): boolean {
  return i.status === 'open' && i.dueDate < today;
}

export function daysOverdue(dueDate: string, today: string): number {
  const ms = Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`);
  return Math.max(0, Math.round(ms / 86_400_000));
}

export interface PlanSummary {
  openBalance: number;
  overdueBalance: number;
  overdueCount: number;
  paidCount: number;
  nextDue: Installment | null;
}

export function summarizePlan(plan: Pick<InstallmentPlan, 'installments'>, today: string): PlanSummary {
  let open = 0;
  let overdue = 0;
  let overdueCount = 0;
  let paidCount = 0;
  let nextDue: Installment | null = null;
  for (const inst of [...plan.installments].sort((a, b) => a.number - b.number)) {
    if (inst.status === 'paid') paidCount += 1;
    if (inst.status !== 'open') continue;
    const bal = toCents(installmentBalance(inst));
    open += bal;
    if (isInstallmentOverdue(inst, today)) {
      overdue += bal;
      overdueCount += 1;
    }
    if (!nextDue) nextDue = inst;
  }
  return { openBalance: open / 100, overdueBalance: overdue / 100, overdueCount, paidCount, nextDue };
}

// Espelho de public.cash_session_expected_cash: abertura + entradas em
// dinheiro (recebimentos e suprimentos) - sangrias.
export function expectedCash(session: Pick<CashSession, 'openingAmount'>, movements: Pick<CashMovement, 'type' | 'paymentMethod' | 'amount'>[]): number {
  let cents = toCents(session.openingAmount);
  for (const m of movements) {
    if (m.type === 'withdrawal') cents -= toCents(m.amount);
    else if (m.paymentMethod === 'cash') cents += toCents(m.amount);
  }
  return cents / 100;
}

export function totalsByMethod(movements: Pick<CashMovement, 'type' | 'paymentMethod' | 'amount'>[]): Record<string, number> {
  const cents: Record<string, number> = {};
  for (const m of movements) {
    if (m.type === 'withdrawal' || m.type === 'deposit') continue;
    cents[m.paymentMethod] = (cents[m.paymentMethod] ?? 0) + toCents(m.amount);
  }
  return Object.fromEntries(Object.entries(cents).map(([k, v]) => [k, v / 100]));
}

export const CASH_METHOD_LABELS: Record<string, string> = {
  cash: 'Dinheiro',
  pix: 'Pix',
  credit: 'Cartão de crédito',
  debit: 'Cartão de débito',
  other: 'Outro',
};

export const CASH_MOVEMENT_LABELS: Record<string, string> = {
  sale_receipt: 'Recebimento de venda',
  down_payment: 'Entrada de crediário',
  installment_payment: 'Parcela de crediário',
  deposit: 'Suprimento',
  withdrawal: 'Sangria',
};
