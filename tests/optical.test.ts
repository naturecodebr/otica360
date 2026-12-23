import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { emptyEye, formatDiopter, isPrescriptionExpired, parseDecimal, validatePrescription } from '../src/utils/prescription';
import {
  SERVICE_ORDER_TRANSITIONS, addDays, canTransition, isServiceOrderLate, transitionError,
} from '../src/utils/serviceOrder';
import {
  addMonthsClamped, daysOverdue, expectedCash, installmentBalance, splitInstallments, summarizePlan, totalsByMethod, validatePlan,
} from '../src/utils/installments';
import { createDemoOpticalRepo, OPTICAL_DEMO_KEY } from '../src/services/optical/demoRepo';
import { toAppInstallmentPlan, toAppPrescription, toDbPrescription, toDbServiceOrderPatch, opticalError } from '../src/services/optical/supabaseRepo';
import { PrescriptionInput } from '../src/types/optical';

const basePrescription = (): PrescriptionInput => ({
  customerId: 'c1', prescriberName: '', prescriberRegistry: '', examDate: '2026-12-01', validUntil: null,
  lensType: null, od: emptyEye(), oe: emptyEye(), notes: '',
});

describe('receita', () => {
  it('aceita receita válida com cilindro e eixo', () => {
    const p = basePrescription();
    p.od = { ...emptyEye(), sphere: -2.25, cylinder: -0.75, axis: 180, addition: 2, dnp: 31.5 };
    expect(validatePrescription(p)).toEqual([]);
  });

  it('recusa grau fora do passo de 0,25, eixo inválido e cilindro sem eixo', () => {
    const p = basePrescription();
    p.od = { ...emptyEye(), sphere: -1.13 };
    p.oe = { ...emptyEye(), cylinder: -1 };
    const errors = validatePrescription(p);
    expect(errors.some(e => e.startsWith('OD: esférico'))).toBe(true);
    expect(errors.some(e => e.startsWith('OE: informe o eixo'))).toBe(true);
    p.oe = { ...emptyEye(), cylinder: -1, axis: 181 };
    expect(validatePrescription(p).some(e => e.startsWith('OE: eixo'))).toBe(true);
  });

  it('exige cliente, data e validade depois do exame', () => {
    const p = { ...basePrescription(), customerId: '', examDate: '2026-12-10', validUntil: '2026-12-01' };
    const errors = validatePrescription(p);
    expect(errors).toContain('Selecione o cliente.');
    expect(errors).toContain('A validade não pode ser antes da data do exame.');
  });

  it('formata e lê dioptrias no padrão brasileiro', () => {
    expect(formatDiopter(1.25)).toBe('+1,25');
    expect(formatDiopter(-2)).toBe('-2,00');
    expect(formatDiopter(0)).toBe('0,00');
    expect(formatDiopter(null)).toBe('—');
    expect(parseDecimal('-1,25')).toBe(-1.25);
    expect(parseDecimal('+2.5')).toBe(2.5);
    expect(parseDecimal('')).toBeNull();
    expect(Number.isNaN(parseDecimal('abc') as number)).toBe(true);
  });

  it('identifica receita vencida', () => {
    expect(isPrescriptionExpired('2026-01-01', '2026-12-23')).toBe(true);
    expect(isPrescriptionExpired('2027-01-01', '2026-12-23')).toBe(false);
    expect(isPrescriptionExpired(null, '2026-12-23')).toBe(false);
  });
});

describe('ordem de serviço', () => {
  it('segue as transições da migration 008', () => {
    expect(canTransition('open', 'sent_to_lab')).toBe(true);
    expect(canTransition('open', 'delivered')).toBe(false);
    expect(canTransition('ready', 'sent_to_lab')).toBe(true);
    expect(SERVICE_ORDER_TRANSITIONS.delivered).toEqual([]);
    expect(SERVICE_ORDER_TRANSITIONS.cancelled).toEqual([]);
  });

  it('transições do app batem com a função SQL', () => {
    const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/008_optical_core.sql'), 'utf8');
    for (const [from, tos] of Object.entries(SERVICE_ORDER_TRANSITIONS)) {
      if (tos.length === 0) continue;
      const list = tos.map(t => `'${t}'`).join(', ');
      expect(sql).toContain(`WHEN '${from}' THEN p_to IN (${list})`);
    }
  });

  it('explica por que a mudança não pode', () => {
    expect(transitionError({ status: 'open', labId: null }, 'sent_to_lab', '')).toMatch(/laboratório/);
    expect(transitionError({ status: 'open', labId: 'l1' }, 'cancelled', ' ')).toMatch(/motivo/);
    expect(transitionError({ status: 'open', labId: null }, 'delivered', '')).toMatch(/Não dá/);
    expect(transitionError({ status: 'open', labId: 'l1' }, 'sent_to_lab', '')).toBeNull();
  });

  it('marca atraso só para OS em andamento', () => {
    expect(isServiceOrderLate({ status: 'sent_to_lab', promisedDate: '2026-12-20' }, '2026-12-23')).toBe(true);
    expect(isServiceOrderLate({ status: 'delivered', promisedDate: '2026-12-20' }, '2026-12-23')).toBe(false);
    expect(isServiceOrderLate({ status: 'open', promisedDate: null }, '2026-12-23')).toBe(false);
    expect(addDays('2026-12-30', 5)).toBe('2027-01-04');
  });
});

describe('crediário e caixa', () => {
  it('divide em centavos com o resto na última parcela', () => {
    expect(splitInstallments(1000, 0, 3, '2027-02-10').map(i => i.amount)).toEqual([333.33, 333.33, 333.34]);
    expect(splitInstallments(1000, 100, 3, '2027-01-31').map(i => i.amount)).toEqual([300, 300, 300]);
    expect(splitInstallments(0.1, 0, 3, '2027-01-01').map(i => i.amount)).toEqual([0.03, 0.03, 0.04]);
  });

  it('vence todo mês preso ao último dia (igual ao Postgres)', () => {
    expect(splitInstallments(300, 0, 3, '2027-01-31').map(i => i.dueDate)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
    expect(addMonthsClamped('2027-11-30', 3)).toBe('2028-02-29');
    expect(addMonthsClamped('2026-12-15', 1)).toBe('2027-01-15');
  });

  it('valida o plano', () => {
    expect(validatePlan(500, 500, 2, '2027-01-01')).toContain('A entrada deve ser menor que o total.');
    expect(validatePlan(500, 0, 25, '2027-01-01')).toContain('O número de parcelas deve ser de 1 a 24.');
    expect(validatePlan(500, 0, 2, '')).toContain('Informe o primeiro vencimento.');
    expect(validatePlan(0.02, 0, 3, '2027-01-01')).toContain('Valor financiado pequeno demais para esse número de parcelas.');
    expect(validatePlan(500, 100, 4, '2027-01-01')).toEqual([]);
  });

  it('resume saldo, atraso e próxima parcela', () => {
    const plan = { installments: [
      { id: 'a', planId: 'p', number: 1, dueDate: '2026-11-10', amount: 100, paidAmount: 100, status: 'paid' as const, paidAt: 'x' },
      { id: 'b', planId: 'p', number: 2, dueDate: '2026-12-10', amount: 100, paidAmount: 40, status: 'open' as const, paidAt: null },
      { id: 'c', planId: 'p', number: 3, dueDate: '2027-01-10', amount: 100, paidAmount: 0, status: 'open' as const, paidAt: null },
    ] };
    const s = summarizePlan(plan, '2026-12-23');
    expect(s).toMatchObject({ openBalance: 160, overdueBalance: 60, overdueCount: 1, paidCount: 1 });
    expect(s.nextDue?.number).toBe(2);
    expect(installmentBalance(plan.installments[1])).toBe(60);
    expect(daysOverdue('2026-12-10', '2026-12-23')).toBe(13);
  });

  it('calcula o dinheiro esperado na gaveta', () => {
    const movs = [
      { type: 'down_payment' as const, paymentMethod: 'cash' as const, amount: 100 },
      { type: 'installment_payment' as const, paymentMethod: 'pix' as const, amount: 100 },
      { type: 'installment_payment' as const, paymentMethod: 'cash' as const, amount: 200 },
      { type: 'deposit' as const, paymentMethod: 'cash' as const, amount: 20 },
      { type: 'withdrawal' as const, paymentMethod: 'cash' as const, amount: 50 },
    ];
    expect(expectedCash({ openingAmount: 100 }, movs)).toBe(370);
    expect(totalsByMethod(movs)).toEqual({ cash: 300, pix: 100 });
  });
});

describe('repositório do modo demonstração', () => {
  const customers = [{ id: 'c1', name: 'Maria' }, { id: 'c2', name: 'João' }];
  const repo = () => createDemoOpticalRepo('org1', () => customers);

  beforeEach(() => localStorage.removeItem(OPTICAL_DEMO_KEY));

  it('fluxo completo: receita, OS no laboratório, caixa e crediário', async () => {
    const r = repo();
    const p = basePrescription();
    p.od = { ...emptyEye(), sphere: -1.5 };
    const rx = await r.createPrescription(p);
    expect(rx.ok).toBe(true);

    const lab = await r.createLab({ name: 'Lab Recife', phone: '', email: '', notes: '', active: true, defaultLeadDays: 5 });
    const os = await r.createServiceOrder({
      customerId: 'c1', prescriptionId: rx.data!.id, labId: null, saleId: null,
      frameDescription: 'Armação', lensDescription: 'Lente', notes: '', total: 800, promisedDate: null,
    });
    expect(os.data?.number).toBe(1);
    expect((await r.setServiceOrderStatus(os.data!.id, 'sent_to_lab', '')).error).toMatch(/laboratório/);
    await r.updateServiceOrder(os.data!.id, { labId: lab.data!.id });
    for (const s of ['sent_to_lab', 'received', 'ready', 'delivered'] as const) {
      expect((await r.setServiceOrderStatus(os.data!.id, s, '')).ok).toBe(true);
    }
    expect((await r.updateServiceOrder(os.data!.id, { notes: 'x' })).error).toMatch(/não pode ser alterada/);
    expect((await r.loadServiceOrderEvents(os.data!.id)).data).toHaveLength(5);

    const noCash = await r.createInstallmentPlan({
      customerId: 'c1', total: 800, downPayment: 200, downPaymentMethod: 'cash', installmentCount: 3,
      firstDueDate: '2027-01-31', description: '', saleId: null, serviceOrderId: os.data!.id,
    });
    expect(noCash.error).toMatch(/Abra o caixa/);

    await r.openCashSession(50, '');
    expect((await r.openCashSession(10, '')).error).toMatch(/Já existe/);
    const plan = await r.createInstallmentPlan({
      customerId: 'c1', total: 800, downPayment: 200, downPaymentMethod: 'cash', installmentCount: 3,
      firstDueDate: '2027-01-31', description: '', saleId: null, serviceOrderId: os.data!.id,
    });
    expect(plan.data?.installments.map(i => i.amount)).toEqual([200, 200, 200]);
    const first = plan.data!.installments[0].id;
    expect((await r.payInstallment(first, 250, 'cash')).error).toMatch(/maior que o saldo/);
    expect((await r.payInstallment(first, 50, 'pix')).ok).toBe(true);
    expect((await r.payInstallment(first, null, 'cash')).ok).toBe(true);
    expect((await r.addCashMovement('withdrawal', 1000, 'cash', '')).error).toMatch(/Sangria maior/);

    const closed = await r.closeCashSession(390, '');
    // 50 abertura + 200 entrada + 150 parcela em dinheiro = 400
    expect(closed.data).toMatchObject({ expectedCash: 400, countedCash: 390, difference: -10, status: 'closed' });
    expect((await r.payInstallment(plan.data!.installments[1].id, null, 'cash')).error).toMatch(/Abra o caixa/);

    expect((await r.cancelInstallmentPlan(plan.data!.id, '')).error).toMatch(/motivo/);
    expect((await r.cancelInstallmentPlan(plan.data!.id, 'devolução')).ok).toBe(true);
    const data = (await r.load()).data!;
    expect(data.installmentPlans[0].installments.map(i => i.status)).toEqual(['paid', 'cancelled', 'cancelled']);
    expect(data.recentSessions).toHaveLength(1);
    expect(data.openSession).toBeNull();
  });

  it('recusa receita de outro cliente na OS', async () => {
    const r = repo();
    const rx = await r.createPrescription(basePrescription());
    const os = await r.createServiceOrder({
      customerId: 'c2', prescriptionId: rx.data!.id, labId: null, saleId: null,
      frameDescription: '', lensDescription: '', notes: '', total: 0, promisedDate: null,
    });
    expect(os.error).toMatch(/não pertence/);
  });
});

describe('mapeamento do banco', () => {
  it('converte receita ida e volta', () => {
    const p = basePrescription();
    p.od = { ...emptyEye(), sphere: -1.25, axis: 90, cylinder: -0.5 };
    const db = toDbPrescription(p);
    expect(db).toMatchObject({ customer_id: 'c1', od_sphere: -1.25, od_axis: 90, valid_until: null });
    const back = toAppPrescription({ ...db, id: 'x', organization_id: 'o', od_sphere: '-1.25' });
    expect(back.od.sphere).toBe(-1.25);
    expect(back.oe.sphere).toBeNull();
  });

  it('patch da OS envia só os campos informados', () => {
    expect(toDbServiceOrderPatch({ labId: '', notes: 'n' })).toEqual({ lab_id: null, notes: 'n' });
  });

  it('ordena parcelas e converte números', () => {
    const plan = toAppInstallmentPlan({
      id: 'p', total: '300.00', down_payment: '0', installment_count: 2, status: 'active',
      installments: [{ id: 'b', number: 2, amount: '150.00', paid_amount: '0' }, { id: 'a', number: 1, amount: '150.00', paid_amount: '150' }],
    });
    expect(plan.total).toBe(300);
    expect(plan.installments.map(i => i.id)).toEqual(['a', 'b']);
  });

  it('traduz erros do servidor', () => {
    expect(opticalError({ code: '42501', message: 'permission denied for table x' })).toBe('Permissão negada pelo servidor.');
    expect(opticalError({ code: '42501', message: 'cliente fora da organização' })).toBe('cliente fora da organização');
    expect(opticalError({ code: 'P0001', message: 'abra o caixa antes de registrar recebimentos' })).toMatch(/abra o caixa/);
  });
});

describe('migration 008 (estática)', () => {
  const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/008_optical_core.sql'), 'utf8');

  it('liga RLS em todas as tabelas novas', () => {
    for (const t of ['prescriptions', 'labs', 'service_orders', 'service_order_events', 'cash_sessions', 'cash_movements', 'installment_plans', 'installments', 'fiscal_documents']) {
      expect(sql).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY`);
    }
  });

  it('fecha escrita direta em dinheiro e status', () => {
    expect(sql).toMatch(/REVOKE ALL ON public\.service_order_events, public\.cash_sessions, public\.cash_movements,\s+public\.installment_plans, public\.installments, public\.fiscal_documents FROM authenticated/);
    expect(sql).toMatch(/GRANT UPDATE \(prescription_id, lab_id, sale_id, frame_description, lens_description, notes, total, promised_date\)/);
    expect(sql).not.toMatch(/GRANT UPDATE \([^)]*status/);
  });

  it('não apaga dados existentes', () => {
    expect(sql).not.toMatch(/DROP TABLE/i);
    expect(sql).not.toMatch(/TRUNCATE/i);
    expect(sql).not.toMatch(/DELETE FROM/i);
  });

  it('migration 005 não tem mais o trecho duplicado', () => {
    const m005 = readFileSync(resolve(process.cwd(), 'supabase/migrations/005_stock_control.sql'), 'utf8');
    expect(m005.match(/CREATE OR REPLACE FUNCTION public\.create_sale_with_items/g)).toHaveLength(1);
    expect(m005.trimEnd().endsWith('GRANT EXECUTE ON FUNCTION public.cancel_sale_with_stock(UUID) TO authenticated;')).toBe(true);
  });
});
