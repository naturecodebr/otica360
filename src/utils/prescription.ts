import { EyeValues, PrescriptionInput, LensType } from '../types/optical';

// Mesmas regras dos CHECKs de prescriptions (migration 008).
export const LENS_TYPE_LABELS: Record<LensType, string> = {
  single_vision: 'Visão simples',
  bifocal: 'Bifocal',
  progressive: 'Multifocal',
  occupational: 'Ocupacional',
  other: 'Outro',
};

export function emptyEye(): EyeValues {
  return { sphere: null, cylinder: null, axis: null, addition: null, dnp: null, height: null };
}

function isQuarterStep(n: number): boolean {
  return Math.abs(n * 4 - Math.round(n * 4)) < 1e-9;
}

function validateEye(eye: EyeValues, label: 'OD' | 'OE'): string[] {
  const errors: string[] = [];
  if (eye.sphere !== null && (eye.sphere < -30 || eye.sphere > 30 || !isQuarterStep(eye.sphere))) {
    errors.push(`${label}: esférico deve ir de -30 a +30, em passos de 0,25.`);
  }
  if (eye.cylinder !== null && (eye.cylinder < -10 || eye.cylinder > 10 || !isQuarterStep(eye.cylinder))) {
    errors.push(`${label}: cilíndrico deve ir de -10 a +10, em passos de 0,25.`);
  }
  if (eye.axis !== null && (!Number.isInteger(eye.axis) || eye.axis < 0 || eye.axis > 180)) {
    errors.push(`${label}: eixo deve ser inteiro de 0 a 180.`);
  }
  if (eye.cylinder !== null && eye.cylinder !== 0 && eye.axis === null) {
    errors.push(`${label}: informe o eixo quando houver cilíndrico.`);
  }
  if (eye.addition !== null && (eye.addition < 0.25 || eye.addition > 4 || !isQuarterStep(eye.addition))) {
    errors.push(`${label}: adição deve ir de +0,25 a +4,00, em passos de 0,25.`);
  }
  if (eye.dnp !== null && (eye.dnp < 20 || eye.dnp > 45)) {
    errors.push(`${label}: DNP deve ir de 20 a 45 mm.`);
  }
  if (eye.height !== null && (eye.height < 8 || eye.height > 40)) {
    errors.push(`${label}: altura deve ir de 8 a 40 mm.`);
  }
  return errors;
}

export function validatePrescription(p: PrescriptionInput): string[] {
  const errors: string[] = [];
  if (!p.customerId) errors.push('Selecione o cliente.');
  if (!p.examDate) errors.push('Informe a data do exame.');
  if (p.validUntil && p.examDate && p.validUntil < p.examDate) {
    errors.push('A validade não pode ser antes da data do exame.');
  }
  errors.push(...validateEye(p.od, 'OD'), ...validateEye(p.oe, 'OE'));
  return errors;
}

// "+1,25" / "-2,00" / "0,00" / "—"
export function formatDiopter(value: number | null): string {
  if (value === null || Number.isNaN(value)) return '—';
  const abs = Math.abs(value).toFixed(2).replace('.', ',');
  if (value > 0) return `+${abs}`;
  if (value < 0) return `-${abs}`;
  return abs;
}

// Aceita "-1,25", "+2.5", "" (vazio = null). Retorna NaN para texto inválido.
export function parseDecimal(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (t === '') return null;
  if (!/^[+-]?\d+(\.\d+)?$/.test(t)) return Number.NaN;
  return Number(t);
}

export function isPrescriptionExpired(validUntil: string | null, today: string): boolean {
  return validUntil !== null && validUntil < today;
}
