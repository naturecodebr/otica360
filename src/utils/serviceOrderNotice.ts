import type { Prescription, ServiceOrder } from '../types/optical';
import type { CommunicationStatus } from '../types';
import { formatDiopter, LENS_TYPE_LABELS } from './prescription';

// Aviso de óculos pronto por link do WhatsApp (wa.me): abre o app no
// aparelho do atendente com a mensagem pronta. Sem API paga; nada é
// enviado sem o atendente tocar em Enviar.

// Celular/fixo brasileiro com DDD (10 ou 11 dígitos), com ou sem 55.
export function toWhatsAppNumber(phone: string): string | null {
  let digits = phone.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) return digits;
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return null;
}

// Cliente que recusou ou pediu para sair não recebe aviso.
export function canNotify(status: CommunicationStatus): boolean {
  return status !== 'declined' && status !== 'unsubscribed';
}

export function readyMessage(customerName: string, orderNumber: number, storeName: string): string {
  const first = customerName.trim().split(/\s+/)[0] || 'tudo bem';
  return `Olá, ${first}! Seus óculos da OS nº ${orderNumber} estão prontos para retirada na ${storeName}. Qualquer dúvida, é só responder esta mensagem.`;
}

export function whatsAppUrl(phone: string, text: string): string | null {
  const number = toWhatsAppNumber(phone);
  if (!number) return null;
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cell(v: number | null, kind: 'diopter' | 'axis' | 'mm'): string {
  if (v === null) return '—';
  if (kind === 'axis') return `${v}°`;
  if (kind === 'mm') return String(v).replace('.', ',');
  return formatDiopter(v);
}

// Via do laboratório: HTML para imprimir, SEM valores (preço/total) e sem
// telefone ou e-mail do cliente. Leva só o que o laboratório precisa.
export function labSlipHtml(input: {
  storeName: string;
  order: Pick<ServiceOrder, 'number' | 'customerName' | 'frameDescription' | 'lensDescription' | 'notes' | 'promisedDate' | 'createdAt'>;
  labName: string;
  prescription?: Pick<Prescription, 'examDate' | 'lensType' | 'od' | 'oe' | 'prescriberName'> | null;
}): string {
  const { storeName, order, labName, prescription } = input;
  const date = (iso: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
  const rows = prescription
    ? (['od', 'oe'] as const).map(side => {
        const e = prescription[side];
        return `<tr><th>${side.toUpperCase()}</th><td>${cell(e.sphere, 'diopter')}</td><td>${cell(e.cylinder, 'diopter')}</td><td>${cell(e.axis, 'axis')}</td><td>${cell(e.addition, 'diopter')}</td><td>${cell(e.dnp, 'mm')}</td><td>${cell(e.height, 'mm')}</td></tr>`;
      }).join('')
    : '';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Via do laboratório · OS ${order.number}</title>
<style>body{font-family:system-ui,sans-serif;margin:24px;color:#111}h1{font-size:18px;margin:0}p{margin:4px 0}table{border-collapse:collapse;margin-top:12px;width:100%}th,td{border:1px solid #999;padding:6px;text-align:center;font-size:13px}.muted{color:#555;font-size:12px}@media print{button{display:none}}</style>
</head><body>
<h1>Via do laboratório · OS nº ${order.number}</h1>
<p class="muted">${esc(storeName)} · aberta em ${date(order.createdAt)} · prometida para ${date(order.promisedDate)}</p>
<p><strong>Laboratório:</strong> ${esc(labName || '—')}</p>
<p><strong>Cliente:</strong> ${esc(order.customerName)}</p>
<p><strong>Armação:</strong> ${esc(order.frameDescription || '—')}</p>
<p><strong>Lentes:</strong> ${esc(order.lensDescription || '—')}${prescription?.lensType ? ` (${esc(LENS_TYPE_LABELS[prescription.lensType])})` : ''}</p>
${prescription ? `<table><thead><tr><th></th><th>Esférico</th><th>Cilíndrico</th><th>Eixo</th><th>Adição</th><th>DNP</th><th>Altura</th></tr></thead><tbody>${rows}</tbody></table>
<p class="muted">Receita de ${date(prescription.examDate)}${prescription.prescriberName ? ` · ${esc(prescription.prescriberName)}` : ''}</p>` : '<p class="muted">OS sem receita vinculada.</p>'}
${order.notes ? `<p><strong>Observações:</strong> ${esc(order.notes)}</p>` : ''}
<button onclick="window.print()">Imprimir</button>
</body></html>`;
}
