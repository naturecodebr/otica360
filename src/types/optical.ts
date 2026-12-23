// Ótica360 — núcleo de ótica: receita, OS/laboratório, caixa e crediário.
// Espelha supabase/migrations/008_optical_core.sql.

export type LensType = 'single_vision' | 'bifocal' | 'progressive' | 'occupational' | 'other';

export interface EyeValues {
  sphere: number | null;
  cylinder: number | null;
  axis: number | null;
  addition: number | null;
  dnp: number | null;
  height: number | null;
}

// Dado de saúde (LGPD art. 11): exibir só a quem atende o cliente.
export interface Prescription {
  id: string;
  organizationId: string;
  customerId: string;
  prescriberName: string;
  prescriberRegistry: string;
  examDate: string;
  validUntil: string | null;
  lensType: LensType | null;
  od: EyeValues;
  oe: EyeValues;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type PrescriptionInput = Omit<Prescription, 'id' | 'organizationId' | 'createdAt' | 'updatedAt'>;

export interface Lab {
  id: string;
  organizationId: string;
  name: string;
  phone: string;
  email: string;
  defaultLeadDays: number;
  notes: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export type LabInput = Pick<Lab, 'name' | 'phone' | 'email' | 'defaultLeadDays' | 'notes' | 'active'>;

export type ServiceOrderStatus =
  | 'open'
  | 'sent_to_lab'
  | 'in_production'
  | 'received'
  | 'ready'
  | 'delivered'
  | 'cancelled';

export interface ServiceOrder {
  id: string;
  organizationId: string;
  number: number;
  customerId: string;
  customerName: string;
  prescriptionId: string | null;
  labId: string | null;
  saleId: string | null;
  status: ServiceOrderStatus;
  frameDescription: string;
  lensDescription: string;
  notes: string;
  total: number;
  promisedDate: string | null;
  sentAt: string | null;
  receivedAt: string | null;
  readyAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  cancelReason: string;
  createdAt: string;
  updatedAt: string;
}

export interface ServiceOrderInput {
  customerId: string;
  prescriptionId: string | null;
  labId: string | null;
  saleId: string | null;
  frameDescription: string;
  lensDescription: string;
  notes: string;
  total: number;
  promisedDate: string | null;
}

export type ServiceOrderPatch = Partial<Omit<ServiceOrderInput, 'customerId'>>;

export interface ServiceOrderEvent {
  id: string;
  serviceOrderId: string;
  fromStatus: ServiceOrderStatus | null;
  toStatus: ServiceOrderStatus;
  notes: string;
  createdAt: string;
}

export type CashPaymentMethod = 'cash' | 'pix' | 'credit' | 'debit' | 'other';
export type CashMovementType = 'sale_receipt' | 'down_payment' | 'installment_payment' | 'deposit' | 'withdrawal';
export type ManualCashMovementType = 'sale_receipt' | 'deposit' | 'withdrawal';

export interface CashSession {
  id: string;
  organizationId: string;
  status: 'open' | 'closed';
  openingAmount: number;
  openedAt: string;
  expectedCash: number | null;
  countedCash: number | null;
  difference: number | null;
  closedAt: string | null;
  notes: string;
}

export interface CashMovement {
  id: string;
  organizationId: string;
  sessionId: string;
  type: CashMovementType;
  paymentMethod: CashPaymentMethod;
  amount: number;
  description: string;
  referenceType: string | null;
  referenceId: string | null;
  createdAt: string;
}

export type InstallmentPlanStatus = 'active' | 'paid' | 'cancelled';
export type InstallmentStatus = 'open' | 'paid' | 'cancelled';

export interface Installment {
  id: string;
  planId: string;
  number: number;
  dueDate: string;
  amount: number;
  paidAmount: number;
  status: InstallmentStatus;
  paidAt: string | null;
}

export interface InstallmentPlan {
  id: string;
  organizationId: string;
  customerId: string;
  customerName: string;
  saleId: string | null;
  serviceOrderId: string | null;
  description: string;
  total: number;
  downPayment: number;
  installmentCount: number;
  firstDueDate: string;
  status: InstallmentPlanStatus;
  cancelReason: string;
  installments: Installment[];
  createdAt: string;
}

export interface InstallmentPlanInput {
  customerId: string;
  total: number;
  downPayment: number;
  downPaymentMethod: CashPaymentMethod;
  installmentCount: number;
  firstDueDate: string;
  description: string;
  saleId: string | null;
  serviceOrderId: string | null;
}

// Estrutura para nota fiscal futura. Nenhum emissor integrado.
export interface FiscalDocument {
  id: string;
  kind: 'nfce' | 'nfe' | 'nfse';
  saleId: string | null;
  serviceOrderId: string | null;
  status: 'pending' | 'authorized' | 'rejected' | 'cancelled';
  provider: string;
  accessKey: string | null;
  number: string | null;
  errorMessage: string;
}
