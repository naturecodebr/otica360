import { getSupabaseClient } from '../../utils/auth';
import {
  CashMovement, CashSession, EyeValues, Installment, InstallmentPlan, Lab, LabInput, Prescription,
  PrescriptionInput, ServiceOrder, ServiceOrderEvent, ServiceOrderPatch,
} from '../../types/optical';
import { OpticalData, OpticalRepo, OpticalResult } from './repo';

type Row = Record<string, unknown>;

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));

export function opticalError(e: unknown): string {
  const err = e as { message?: string; code?: string };
  if (err?.code === '42501' && !/fora da organização|não pertence/.test(err.message ?? '')) {
    return 'Permissão negada pelo servidor.';
  }
  if (err?.code === '23514') return 'Valor fora da faixa permitida.';
  if (err?.code === '23505') return 'Registro duplicado.';
  if (err?.code === '23503') return 'Este registro está ligado a outro e não pode ser removido.';
  return err?.message ?? 'Falha de comunicação com o servidor.';
}

function eye(row: Row, p: 'od' | 'oe'): EyeValues {
  return {
    sphere: num(row[`${p}_sphere`]),
    cylinder: num(row[`${p}_cylinder`]),
    axis: num(row[`${p}_axis`]),
    addition: num(row[`${p}_addition`]),
    dnp: num(row[`${p}_dnp`]),
    height: num(row[`${p}_height`]),
  };
}

export function toAppPrescription(row: Row): Prescription {
  return {
    id: str(row.id),
    organizationId: str(row.organization_id),
    customerId: str(row.customer_id),
    prescriberName: str(row.prescriber_name),
    prescriberRegistry: str(row.prescriber_registry),
    examDate: str(row.exam_date),
    validUntil: strOrNull(row.valid_until),
    lensType: (strOrNull(row.lens_type) as Prescription['lensType']),
    od: eye(row, 'od'),
    oe: eye(row, 'oe'),
    notes: str(row.notes),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

export function toDbPrescription(p: PrescriptionInput): Row {
  const out: Row = {
    customer_id: p.customerId,
    prescriber_name: p.prescriberName,
    prescriber_registry: p.prescriberRegistry,
    exam_date: p.examDate,
    valid_until: p.validUntil || null,
    lens_type: p.lensType,
    notes: p.notes,
  };
  for (const side of ['od', 'oe'] as const) {
    const e = p[side];
    out[`${side}_sphere`] = e.sphere;
    out[`${side}_cylinder`] = e.cylinder;
    out[`${side}_axis`] = e.axis;
    out[`${side}_addition`] = e.addition;
    out[`${side}_dnp`] = e.dnp;
    out[`${side}_height`] = e.height;
  }
  return out;
}

export function toAppLab(row: Row): Lab {
  return {
    id: str(row.id),
    organizationId: str(row.organization_id),
    name: str(row.name),
    phone: str(row.phone),
    email: str(row.email),
    defaultLeadDays: Number(row.default_lead_days ?? 7),
    notes: str(row.notes),
    active: row.active !== false,
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

function toDbLab(l: Partial<LabInput>): Row {
  const out: Row = {};
  if (l.name !== undefined) out.name = l.name;
  if (l.phone !== undefined) out.phone = l.phone;
  if (l.email !== undefined) out.email = l.email;
  if (l.defaultLeadDays !== undefined) out.default_lead_days = l.defaultLeadDays;
  if (l.notes !== undefined) out.notes = l.notes;
  if (l.active !== undefined) out.active = l.active;
  return out;
}

export function toAppServiceOrder(row: Row): ServiceOrder {
  return {
    id: str(row.id),
    organizationId: str(row.organization_id),
    number: Number(row.number),
    customerId: str(row.customer_id),
    customerName: str(row.customer_name),
    prescriptionId: strOrNull(row.prescription_id),
    labId: strOrNull(row.lab_id),
    saleId: strOrNull(row.sale_id),
    status: str(row.status) as ServiceOrder['status'],
    frameDescription: str(row.frame_description),
    lensDescription: str(row.lens_description),
    notes: str(row.notes),
    total: Number(row.total ?? 0),
    promisedDate: strOrNull(row.promised_date),
    sentAt: strOrNull(row.sent_at),
    receivedAt: strOrNull(row.received_at),
    readyAt: strOrNull(row.ready_at),
    deliveredAt: strOrNull(row.delivered_at),
    cancelledAt: strOrNull(row.cancelled_at),
    cancelReason: str(row.cancel_reason),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

export function toDbServiceOrderPatch(p: ServiceOrderPatch): Row {
  const out: Row = {};
  if (p.prescriptionId !== undefined) out.prescription_id = p.prescriptionId || null;
  if (p.labId !== undefined) out.lab_id = p.labId || null;
  if (p.saleId !== undefined) out.sale_id = p.saleId || null;
  if (p.frameDescription !== undefined) out.frame_description = p.frameDescription;
  if (p.lensDescription !== undefined) out.lens_description = p.lensDescription;
  if (p.notes !== undefined) out.notes = p.notes;
  if (p.total !== undefined) out.total = p.total;
  if (p.promisedDate !== undefined) out.promised_date = p.promisedDate || null;
  return out;
}

function toAppEvent(row: Row): ServiceOrderEvent {
  return {
    id: str(row.id),
    serviceOrderId: str(row.service_order_id),
    fromStatus: strOrNull(row.from_status) as ServiceOrderEvent['fromStatus'],
    toStatus: str(row.to_status) as ServiceOrderEvent['toStatus'],
    notes: str(row.notes),
    createdAt: str(row.created_at),
  };
}

export function toAppCashSession(row: Row): CashSession {
  return {
    id: str(row.id),
    organizationId: str(row.organization_id),
    status: str(row.status) as CashSession['status'],
    openingAmount: Number(row.opening_amount ?? 0),
    openedAt: str(row.opened_at),
    expectedCash: num(row.expected_cash),
    countedCash: num(row.counted_cash),
    difference: num(row.difference),
    closedAt: strOrNull(row.closed_at),
    notes: str(row.notes),
  };
}

export function toAppCashMovement(row: Row): CashMovement {
  return {
    id: str(row.id),
    organizationId: str(row.organization_id),
    sessionId: str(row.session_id),
    type: str(row.type) as CashMovement['type'],
    paymentMethod: str(row.payment_method) as CashMovement['paymentMethod'],
    amount: Number(row.amount ?? 0),
    description: str(row.description),
    referenceType: strOrNull(row.reference_type),
    referenceId: strOrNull(row.reference_id),
    createdAt: str(row.created_at),
  };
}

function toAppInstallment(row: Row): Installment {
  return {
    id: str(row.id),
    planId: str(row.plan_id),
    number: Number(row.number),
    dueDate: str(row.due_date),
    amount: Number(row.amount ?? 0),
    paidAmount: Number(row.paid_amount ?? 0),
    status: str(row.status) as Installment['status'],
    paidAt: strOrNull(row.paid_at),
  };
}

export function toAppInstallmentPlan(row: Row): InstallmentPlan {
  const items = ((row.installments as Row[] | undefined) ?? []).map(toAppInstallment).sort((a, b) => a.number - b.number);
  return {
    id: str(row.id),
    organizationId: str(row.organization_id),
    customerId: str(row.customer_id),
    customerName: str(row.customer_name),
    saleId: strOrNull(row.sale_id),
    serviceOrderId: strOrNull(row.service_order_id),
    description: str(row.description),
    total: Number(row.total ?? 0),
    downPayment: Number(row.down_payment ?? 0),
    installmentCount: Number(row.installment_count ?? items.length),
    firstDueDate: str(row.first_due_date),
    status: str(row.status) as InstallmentPlan['status'],
    cancelReason: str(row.cancel_reason),
    installments: items,
    createdAt: str(row.created_at),
  };
}

function client() {
  const c = getSupabaseClient();
  if (!c) throw new Error('Supabase não configurado');
  return c;
}

async function run<T>(fn: () => Promise<T>): Promise<OpticalResult<T>> {
  try {
    return { ok: true, error: null, data: await fn() };
  } catch (e) {
    return { ok: false, error: opticalError(e) };
  }
}

function must<T>(res: { data: T | null; error: unknown }): T {
  if (res.error) throw res.error;
  return res.data as T;
}

export function createSupabaseOpticalRepo(orgId: string): OpticalRepo {
  const rpc = async (fn: string, args: Row): Promise<Row> => must(await client().rpc(fn, args)) as Row;

  return {
    load: () => run(async (): Promise<OpticalData> => {
      const c = client();
      const [prescriptions, labs, orders, plans, open, recent] = await Promise.all([
        c.from('prescriptions').select('*').eq('organization_id', orgId).order('exam_date', { ascending: false }),
        c.from('labs').select('*').eq('organization_id', orgId).order('name'),
        c.from('service_orders').select('*').eq('organization_id', orgId).order('number', { ascending: false }),
        c.from('installment_plans').select('*, installments(*)').eq('organization_id', orgId).order('created_at', { ascending: false }),
        c.from('cash_sessions').select('*').eq('organization_id', orgId).eq('status', 'open').maybeSingle(),
        c.from('cash_sessions').select('*').eq('organization_id', orgId).eq('status', 'closed').order('closed_at', { ascending: false }).range(0, 9),
      ]);
      const openRow = must(open) as Row | null;
      let movements: Row[] = [];
      if (openRow) {
        movements = must(await c.from('cash_movements').select('*').eq('session_id', openRow.id as string).order('created_at')) as Row[];
      }
      return {
        prescriptions: (must(prescriptions) as Row[]).map(toAppPrescription),
        labs: (must(labs) as Row[]).map(toAppLab),
        serviceOrders: (must(orders) as Row[]).map(toAppServiceOrder),
        installmentPlans: (must(plans) as Row[]).map(toAppInstallmentPlan),
        openSession: openRow ? toAppCashSession(openRow) : null,
        sessionMovements: movements.map(toAppCashMovement),
        recentSessions: (must(recent) as Row[]).map(toAppCashSession),
      };
    }),

    loadServiceOrderEvents: (id) => run(async () =>
      (must(await client().from('service_order_events').select('*').eq('service_order_id', id).order('created_at')) as Row[]).map(toAppEvent)),

    createPrescription: (input) => run(async () =>
      toAppPrescription(must(await client().from('prescriptions').insert({ ...toDbPrescription(input), organization_id: orgId }).select('*').single()) as Row)),

    updatePrescription: (id, input) => run(async () => {
      const { customer_id: _ignored, ...patch } = toDbPrescription(input);
      return toAppPrescription(must(await client().from('prescriptions').update(patch).eq('id', id).select('*').single()) as Row);
    }),

    createLab: (input) => run(async () =>
      toAppLab(must(await client().from('labs').insert({ ...toDbLab(input), organization_id: orgId }).select('*').single()) as Row)),

    updateLab: (id, patch) => run(async () =>
      toAppLab(must(await client().from('labs').update(toDbLab(patch)).eq('id', id).select('*').single()) as Row)),

    createServiceOrder: (input) => run(async () => toAppServiceOrder(await rpc('create_service_order', {
      p_data: {
        customer_id: input.customerId,
        prescription_id: input.prescriptionId,
        lab_id: input.labId,
        sale_id: input.saleId,
        frame_description: input.frameDescription,
        lens_description: input.lensDescription,
        notes: input.notes,
        total: input.total,
        promised_date: input.promisedDate,
      },
    }))),

    updateServiceOrder: (id, patch) => run(async () =>
      toAppServiceOrder(must(await client().from('service_orders').update(toDbServiceOrderPatch(patch)).eq('id', id).select('*').single()) as Row)),

    setServiceOrderStatus: (id, status, notes) => run(async () =>
      toAppServiceOrder(await rpc('set_service_order_status', { p_id: id, p_status: status, p_notes: notes }))),

    openCashSession: (amount, notes) => run(async () =>
      toAppCashSession(await rpc('open_cash_session', { p_opening_amount: amount, p_notes: notes }))),

    addCashMovement: (type, amount, method, description) => run(async () =>
      toAppCashMovement(await rpc('add_cash_movement', { p_type: type, p_amount: amount, p_method: method, p_description: description }))),

    closeCashSession: (counted, notes) => run(async () =>
      toAppCashSession(await rpc('close_cash_session', { p_counted_cash: counted, p_notes: notes }))),

    createInstallmentPlan: (input) => run(async () => toAppInstallmentPlan(await rpc('create_installment_plan', {
      p_data: {
        customer_id: input.customerId,
        total: input.total,
        down_payment: input.downPayment,
        down_payment_method: input.downPaymentMethod,
        installment_count: input.installmentCount,
        first_due_date: input.firstDueDate,
        description: input.description,
        sale_id: input.saleId,
        service_order_id: input.serviceOrderId,
      },
    }))),

    payInstallment: (id, amount, method) => run(async () => {
      await rpc('pay_installment', { p_installment_id: id, p_amount: amount, p_method: method });
      return undefined;
    }),

    cancelInstallmentPlan: (id, reason) => run(async () => {
      await rpc('cancel_installment_plan', { p_plan_id: id, p_reason: reason });
      return undefined;
    }),
  };
}
