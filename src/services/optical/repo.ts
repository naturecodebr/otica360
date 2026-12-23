import {
  CashMovement, CashPaymentMethod, CashSession, InstallmentPlan, InstallmentPlanInput, Lab, LabInput,
  ManualCashMovementType, Prescription, PrescriptionInput, ServiceOrder, ServiceOrderEvent,
  ServiceOrderInput, ServiceOrderPatch, ServiceOrderStatus,
} from '../../types/optical';

export interface OpticalResult<T = undefined> {
  ok: boolean;
  error: string | null;
  data?: T;
}

export interface OpticalData {
  prescriptions: Prescription[];
  labs: Lab[];
  serviceOrders: ServiceOrder[];
  installmentPlans: InstallmentPlan[];
  openSession: CashSession | null;
  sessionMovements: CashMovement[];
  recentSessions: CashSession[];
}

// Mesma interface para o banco (Supabase) e para o modo demonstração.
export interface OpticalRepo {
  load(): Promise<OpticalResult<OpticalData>>;
  loadServiceOrderEvents(serviceOrderId: string): Promise<OpticalResult<ServiceOrderEvent[]>>;

  createPrescription(input: PrescriptionInput): Promise<OpticalResult<Prescription>>;
  updatePrescription(id: string, input: PrescriptionInput): Promise<OpticalResult<Prescription>>;

  createLab(input: LabInput): Promise<OpticalResult<Lab>>;
  updateLab(id: string, patch: Partial<LabInput>): Promise<OpticalResult<Lab>>;

  createServiceOrder(input: ServiceOrderInput): Promise<OpticalResult<ServiceOrder>>;
  updateServiceOrder(id: string, patch: ServiceOrderPatch): Promise<OpticalResult<ServiceOrder>>;
  setServiceOrderStatus(id: string, status: ServiceOrderStatus, notes: string): Promise<OpticalResult<ServiceOrder>>;

  openCashSession(openingAmount: number, notes: string): Promise<OpticalResult<CashSession>>;
  addCashMovement(type: ManualCashMovementType, amount: number, method: CashPaymentMethod, description: string): Promise<OpticalResult<CashMovement>>;
  closeCashSession(countedCash: number, notes: string): Promise<OpticalResult<CashSession>>;

  createInstallmentPlan(input: InstallmentPlanInput): Promise<OpticalResult<InstallmentPlan>>;
  payInstallment(installmentId: string, amount: number | null, method: CashPaymentMethod): Promise<OpticalResult>;
  cancelInstallmentPlan(planId: string, reason: string): Promise<OpticalResult>;
}
