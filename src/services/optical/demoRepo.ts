import { v4 as uuid } from 'uuid';
import {
  CashMovement, CashMovementType, CashPaymentMethod, CashSession, InstallmentPlan, Lab, Prescription,
  ServiceOrder, ServiceOrderEvent, ServiceOrderStatus,
} from '../../types/optical';
import { validatePrescription } from '../../utils/prescription';
import { isFinal, transitionError } from '../../utils/serviceOrder';
import { expectedCash, installmentBalance, splitInstallments, toCents, validatePlan } from '../../utils/installments';
import { OpticalRepo, OpticalResult } from './repo';

// Modo demonstração: mesmas regras das RPCs, gravado no navegador.
export const OPTICAL_DEMO_KEY = 'otica360_optical_demo';

interface Store {
  prescriptions: Prescription[];
  labs: Lab[];
  serviceOrders: ServiceOrder[];
  events: ServiceOrderEvent[];
  sessions: CashSession[];
  movements: CashMovement[];
  plans: InstallmentPlan[];
}

function empty(): Store {
  return { prescriptions: [], labs: [], serviceOrders: [], events: [], sessions: [], movements: [], plans: [] };
}

function read(): Store {
  try {
    const raw = localStorage.getItem(OPTICAL_DEMO_KEY);
    return raw ? { ...empty(), ...JSON.parse(raw) } : empty();
  } catch {
    return empty();
  }
}

function write(s: Store): void {
  localStorage.setItem(OPTICAL_DEMO_KEY, JSON.stringify(s));
}

const now = () => new Date().toISOString();
const ok = <T>(data: T): OpticalResult<T> => ({ ok: true, error: null, data });
const fail = <T>(error: string): OpticalResult<T> => ({ ok: false, error });

export interface DemoCustomer {
  id: string;
  name: string;
}

export function createDemoOpticalRepo(orgId: string, getCustomers: () => DemoCustomer[]): OpticalRepo {
  const customer = (id: string) => getCustomers().find(c => c.id === id);

  function recordMovement(s: Store, type: CashMovementType, method: CashPaymentMethod, amount: number,
                          description: string, referenceType: string | null, referenceId: string | null): string | null {
    const session = s.sessions.find(x => x.status === 'open');
    if (!session) return 'Abra o caixa antes de registrar recebimentos.';
    if (!(amount > 0)) return 'Valor deve ser maior que zero.';
    if ((type === 'deposit' || type === 'withdrawal') && method !== 'cash') return 'Suprimento e sangria são só em dinheiro.';
    if (type === 'withdrawal') {
      const cash = expectedCash(session, s.movements.filter(m => m.sessionId === session.id));
      if (cash < amount) return 'Sangria maior que o dinheiro em caixa.';
    }
    s.movements.push({
      id: uuid(), organizationId: orgId, sessionId: session.id, type, paymentMethod: method,
      amount: toCents(amount) / 100, description, referenceType, referenceId, createdAt: now(),
    });
    return null;
  }

  return {
    async load() {
      const s = read();
      const open = s.sessions.find(x => x.status === 'open') ?? null;
      return ok({
        prescriptions: [...s.prescriptions].sort((a, b) => b.examDate.localeCompare(a.examDate)),
        labs: [...s.labs].sort((a, b) => a.name.localeCompare(b.name)),
        serviceOrders: [...s.serviceOrders].sort((a, b) => b.number - a.number),
        installmentPlans: [...s.plans].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        openSession: open,
        sessionMovements: open ? s.movements.filter(m => m.sessionId === open.id) : [],
        recentSessions: s.sessions.filter(x => x.status === 'closed').sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? '')).slice(0, 10),
      });
    },

    async loadServiceOrderEvents(id) {
      return ok(read().events.filter(e => e.serviceOrderId === id));
    },

    async createPrescription(input) {
      const errors = validatePrescription(input);
      if (errors.length) return fail(errors[0]);
      if (!customer(input.customerId)) return fail('Cliente não encontrado.');
      const s = read();
      const row: Prescription = { ...input, id: uuid(), organizationId: orgId, createdAt: now(), updatedAt: now() };
      s.prescriptions.push(row);
      write(s);
      return ok(row);
    },

    async updatePrescription(id, input) {
      const errors = validatePrescription(input);
      if (errors.length) return fail(errors[0]);
      const s = read();
      const idx = s.prescriptions.findIndex(p => p.id === id);
      if (idx < 0) return fail('Receita não encontrada.');
      if (s.prescriptions[idx].customerId !== input.customerId) return fail('O cliente da receita não pode mudar.');
      s.prescriptions[idx] = { ...s.prescriptions[idx], ...input, updatedAt: now() };
      write(s);
      return ok(s.prescriptions[idx]);
    },

    async createLab(input) {
      if (!input.name.trim()) return fail('Informe o nome do laboratório.');
      const s = read();
      const row: Lab = { ...input, id: uuid(), organizationId: orgId, createdAt: now(), updatedAt: now() };
      s.labs.push(row);
      write(s);
      return ok(row);
    },

    async updateLab(id, patch) {
      const s = read();
      const idx = s.labs.findIndex(l => l.id === id);
      if (idx < 0) return fail('Laboratório não encontrado.');
      s.labs[idx] = { ...s.labs[idx], ...patch, updatedAt: now() };
      write(s);
      return ok(s.labs[idx]);
    },

    async createServiceOrder(input) {
      const c = customer(input.customerId);
      if (!c) return fail('Cliente não encontrado.');
      if (input.total < 0) return fail('O total da OS não pode ser negativo.');
      const s = read();
      if (input.prescriptionId && !s.prescriptions.some(p => p.id === input.prescriptionId && p.customerId === c.id)) {
        return fail('Receita não pertence a este cliente.');
      }
      const row: ServiceOrder = {
        id: uuid(), organizationId: orgId,
        number: s.serviceOrders.reduce((max, o) => Math.max(max, o.number), 0) + 1,
        customerId: c.id, customerName: c.name,
        prescriptionId: input.prescriptionId, labId: input.labId, saleId: input.saleId,
        status: 'open', frameDescription: input.frameDescription, lensDescription: input.lensDescription,
        notes: input.notes, total: toCents(input.total) / 100, promisedDate: input.promisedDate,
        sentAt: null, receivedAt: null, readyAt: null, deliveredAt: null, cancelledAt: null, cancelReason: '',
        createdAt: now(), updatedAt: now(),
      };
      s.serviceOrders.push(row);
      s.events.push({ id: uuid(), serviceOrderId: row.id, fromStatus: null, toStatus: 'open', notes: 'OS criada', createdAt: now() });
      write(s);
      return ok(row);
    },

    async updateServiceOrder(id, patch) {
      const s = read();
      const idx = s.serviceOrders.findIndex(o => o.id === id);
      if (idx < 0) return fail('OS não encontrada.');
      const order = s.serviceOrders[idx];
      if (isFinal(order.status)) return fail('OS entregue ou cancelada não pode ser alterada.');
      if (patch.prescriptionId && !s.prescriptions.some(p => p.id === patch.prescriptionId && p.customerId === order.customerId)) {
        return fail('Receita não pertence a este cliente.');
      }
      if (patch.total !== undefined && patch.total < 0) return fail('O total da OS não pode ser negativo.');
      s.serviceOrders[idx] = { ...order, ...patch, updatedAt: now() };
      write(s);
      return ok(s.serviceOrders[idx]);
    },

    async setServiceOrderStatus(id, status: ServiceOrderStatus, notes) {
      const s = read();
      const idx = s.serviceOrders.findIndex(o => o.id === id);
      if (idx < 0) return fail('OS não encontrada.');
      const order = s.serviceOrders[idx];
      if (order.status === status) return ok(order);
      const err = transitionError(order, status, notes);
      if (err) return fail(err);
      const t = now();
      const next: ServiceOrder = {
        ...order, status, updatedAt: t,
        sentAt: status === 'sent_to_lab' ? t : order.sentAt,
        receivedAt: status === 'received' ? t : order.receivedAt,
        readyAt: status === 'ready' ? t : order.readyAt,
        deliveredAt: status === 'delivered' ? t : order.deliveredAt,
        cancelledAt: status === 'cancelled' ? t : order.cancelledAt,
        cancelReason: status === 'cancelled' ? notes.trim() : order.cancelReason,
      };
      s.serviceOrders[idx] = next;
      s.events.push({ id: uuid(), serviceOrderId: id, fromStatus: order.status, toStatus: status, notes, createdAt: t });
      write(s);
      return ok(next);
    },

    async openCashSession(amount, notes) {
      if (!(amount >= 0)) return fail('Valor de abertura inválido.');
      const s = read();
      if (s.sessions.some(x => x.status === 'open')) return fail('Já existe um caixa aberto.');
      const row: CashSession = {
        id: uuid(), organizationId: orgId, status: 'open', openingAmount: toCents(amount) / 100, openedAt: now(),
        expectedCash: null, countedCash: null, difference: null, closedAt: null, notes,
      };
      s.sessions.push(row);
      write(s);
      return ok(row);
    },

    async addCashMovement(type, amount, method, description) {
      const s = read();
      const err = recordMovement(s, type, method, amount, description, null, null);
      if (err) return fail(err);
      write(s);
      return ok(s.movements[s.movements.length - 1]);
    },

    async closeCashSession(counted, notes) {
      if (!(counted >= 0)) return fail('Valor contado inválido.');
      const s = read();
      const idx = s.sessions.findIndex(x => x.status === 'open');
      if (idx < 0) return fail('Não há caixa aberto.');
      const session = s.sessions[idx];
      const expected = expectedCash(session, s.movements.filter(m => m.sessionId === session.id));
      const countedRounded = toCents(counted) / 100;
      s.sessions[idx] = {
        ...session, status: 'closed', expectedCash: expected, countedCash: countedRounded,
        difference: (toCents(countedRounded) - toCents(expected)) / 100, closedAt: now(),
        notes: notes || session.notes,
      };
      write(s);
      return ok(s.sessions[idx]);
    },

    async createInstallmentPlan(input) {
      const c = customer(input.customerId);
      if (!c) return fail('Cliente não encontrado.');
      const errors = validatePlan(input.total, input.downPayment, input.installmentCount, input.firstDueDate);
      if (errors.length) return fail(errors[0]);
      const s = read();
      const planId = uuid();
      if (input.downPayment > 0) {
        const err = recordMovement(s, 'down_payment', input.downPaymentMethod, input.downPayment,
          `Entrada do crediário de ${c.name}`, 'installment_plan', planId);
        if (err) return fail(err);
      }
      const plan: InstallmentPlan = {
        id: planId, organizationId: orgId, customerId: c.id, customerName: c.name,
        saleId: input.saleId, serviceOrderId: input.serviceOrderId, description: input.description,
        total: toCents(input.total) / 100, downPayment: toCents(input.downPayment) / 100,
        installmentCount: input.installmentCount, firstDueDate: input.firstDueDate, status: 'active', cancelReason: '',
        installments: splitInstallments(input.total, input.downPayment, input.installmentCount, input.firstDueDate)
          .map(d => ({ ...d, id: uuid(), planId, paidAmount: 0, status: 'open' as const, paidAt: null })),
        createdAt: now(),
      };
      s.plans.push(plan);
      write(s);
      return ok(plan);
    },

    async payInstallment(installmentId, amount, method) {
      const s = read();
      const plan = s.plans.find(p => p.installments.some(i => i.id === installmentId));
      const inst = plan?.installments.find(i => i.id === installmentId);
      if (!plan || !inst) return fail('Parcela não encontrada.');
      if (plan.status !== 'active' || inst.status !== 'open') return fail('Parcela não está em aberto.');
      const remaining = installmentBalance(inst);
      const pay = amount === null ? remaining : toCents(amount) / 100;
      if (!(pay > 0)) return fail('Valor deve ser maior que zero.');
      if (toCents(pay) > toCents(remaining)) return fail(`Valor maior que o saldo da parcela (${remaining.toFixed(2)}).`);
      const err = recordMovement(s, 'installment_payment', method, pay,
        `Parcela ${inst.number}/${plan.installmentCount} de ${plan.customerName}`, 'installment', inst.id);
      if (err) return fail(err);
      inst.paidAmount = (toCents(inst.paidAmount) + toCents(pay)) / 100;
      if (toCents(inst.paidAmount) >= toCents(inst.amount)) {
        inst.status = 'paid';
        inst.paidAt = now();
      }
      if (!plan.installments.some(i => i.status === 'open')) plan.status = 'paid';
      write(s);
      return ok(undefined);
    },

    async cancelInstallmentPlan(planId, reason) {
      if (!reason.trim()) return fail('Informe o motivo do cancelamento.');
      const s = read();
      const plan = s.plans.find(p => p.id === planId);
      if (!plan) return fail('Crediário não encontrado.');
      if (plan.status !== 'active') return fail('Crediário não está ativo.');
      plan.installments.forEach(i => { if (i.status === 'open') i.status = 'cancelled'; });
      plan.status = 'cancelled';
      plan.cancelReason = reason.trim();
      write(s);
      return ok(undefined);
    },
  };
}
