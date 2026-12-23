import { ServiceOrder, ServiceOrderStatus } from '../types/optical';

// Espelho de public.service_order_transition_allowed (migration 008). Manter iguais.
export const SERVICE_ORDER_TRANSITIONS: Record<ServiceOrderStatus, ServiceOrderStatus[]> = {
  open: ['sent_to_lab', 'ready', 'cancelled'],
  sent_to_lab: ['in_production', 'received', 'cancelled'],
  in_production: ['received', 'cancelled'],
  received: ['ready', 'sent_to_lab', 'cancelled'],
  ready: ['delivered', 'sent_to_lab', 'cancelled'],
  delivered: [],
  cancelled: [],
};

export const SERVICE_ORDER_STATUS_LABELS: Record<ServiceOrderStatus, string> = {
  open: 'Aberta',
  sent_to_lab: 'No laboratório',
  in_production: 'Em produção',
  received: 'Recebida do laboratório',
  ready: 'Pronta para entrega',
  delivered: 'Entregue',
  cancelled: 'Cancelada',
};

export const SERVICE_ORDER_STATUS_COLORS: Record<ServiceOrderStatus, string> = {
  open: 'bg-slate-100 text-slate-700',
  sent_to_lab: 'bg-indigo-100 text-indigo-700',
  in_production: 'bg-amber-100 text-amber-800',
  received: 'bg-sky-100 text-sky-700',
  ready: 'bg-emerald-100 text-emerald-700',
  delivered: 'bg-green-100 text-green-800',
  cancelled: 'bg-red-100 text-red-700',
};

// Rótulo do botão que leva a cada status.
export const SERVICE_ORDER_ACTION_LABELS: Record<ServiceOrderStatus, string> = {
  open: 'Reabrir',
  sent_to_lab: 'Enviar ao laboratório',
  in_production: 'Marcar em produção',
  received: 'Registrar chegada',
  ready: 'Marcar pronta',
  delivered: 'Entregar ao cliente',
  cancelled: 'Cancelar OS',
};

export function canTransition(from: ServiceOrderStatus, to: ServiceOrderStatus): boolean {
  return SERVICE_ORDER_TRANSITIONS[from].includes(to);
}

export function isFinal(status: ServiceOrderStatus): boolean {
  return SERVICE_ORDER_TRANSITIONS[status].length === 0;
}

// Problema que impede a mudança, ou null.
export function transitionError(
  order: Pick<ServiceOrder, 'status' | 'labId'>,
  to: ServiceOrderStatus,
  notes: string,
): string | null {
  if (order.status === to) return null;
  if (!canTransition(order.status, to)) {
    return `Não dá para ir de "${SERVICE_ORDER_STATUS_LABELS[order.status]}" para "${SERVICE_ORDER_STATUS_LABELS[to]}".`;
  }
  if (to === 'sent_to_lab' && !order.labId) return 'Informe o laboratório antes de enviar a OS.';
  if (to === 'cancelled' && !notes.trim()) return 'Informe o motivo do cancelamento.';
  return null;
}

// Atrasada: prometida para antes de hoje e ainda não entregue/cancelada.
export function isServiceOrderLate(order: Pick<ServiceOrder, 'status' | 'promisedDate'>, today: string): boolean {
  return !!order.promisedDate && order.promisedDate < today && !isFinal(order.status);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
