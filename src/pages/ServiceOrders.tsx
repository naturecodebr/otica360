import React, { useMemo, useState } from 'react';
import { Plus, Wrench, AlertTriangle, FlaskConical, MessageCircle, Printer } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { useOptical } from '../services/optical/useOptical';
import { Lab, ServiceOrder, ServiceOrderEvent, ServiceOrderStatus } from '../types/optical';
import {
  SERVICE_ORDER_ACTION_LABELS, SERVICE_ORDER_STATUS_COLORS, SERVICE_ORDER_STATUS_LABELS, SERVICE_ORDER_TRANSITIONS,
  addDays, isFinal, isServiceOrderLate, transitionError,
} from '../utils/serviceOrder';
import { formatCurrency, formatDate, formatDateTime, getTodayStr } from '../utils/format';
import {
  DemoNotice, EmptyState, Field, Modal, inputClass, money, primaryButton, secondaryButton, smallButton,
} from '../components/optical/ui';
import { PrescriptionGrid } from './Prescriptions';
import { canNotify, labSlipHtml, readyMessage, whatsAppUrl } from '../utils/serviceOrderNotice';

type Filter = 'active' | 'late' | 'lab' | 'ready' | 'closed' | 'all';

interface OrderForm {
  id: string | null;
  customerId: string;
  prescriptionId: string;
  labId: string;
  frameDescription: string;
  lensDescription: string;
  notes: string;
  total: string;
  promisedDate: string;
}

const emptyOrder = (): OrderForm => ({
  id: null, customerId: '', prescriptionId: '', labId: '', frameDescription: '', lensDescription: '', notes: '', total: '', promisedDate: '',
});

export default function ServiceOrders() {
  const { state } = useApp();
  const { can } = useAuth();
  const { data, loading, error, act, repo, isDemo } = useOptical();
  const [filter, setFilter] = useState<Filter>('active');
  const [form, setForm] = useState<OrderForm | null>(null);
  const [labForm, setLabForm] = useState<{ name: string; phone: string; leadDays: string } | null>(null);
  const [detail, setDetail] = useState<ServiceOrder | null>(null);
  const [events, setEvents] = useState<ServiceOrderEvent[]>([]);
  const [statusNote, setStatusNote] = useState('');
  const today = getTodayStr();

  const labName = (id: string | null) => data.labs.find(l => l.id === id)?.name ?? '';
  const activeLabs = data.labs.filter(l => l.active);

  const counts = useMemo(() => {
    const o = data.serviceOrders;
    return {
      active: o.filter(x => !isFinal(x.status)).length,
      late: o.filter(x => isServiceOrderLate(x, today)).length,
      lab: o.filter(x => x.status === 'sent_to_lab' || x.status === 'in_production').length,
      ready: o.filter(x => x.status === 'ready').length,
      closed: o.filter(x => isFinal(x.status)).length,
      all: o.length,
    };
  }, [data.serviceOrders, today]);

  const list = useMemo(() => data.serviceOrders.filter(o => {
    switch (filter) {
      case 'active': return !isFinal(o.status);
      case 'late': return isServiceOrderLate(o, today);
      case 'lab': return o.status === 'sent_to_lab' || o.status === 'in_production';
      case 'ready': return o.status === 'ready';
      case 'closed': return isFinal(o.status);
      default: return true;
    }
  }), [data.serviceOrders, filter, today]);

  const customerPrescriptions = form ? data.prescriptions.filter(p => p.customerId === form.customerId) : [];

  const pickLab = (labId: string) => {
    if (!form) return;
    const lab = data.labs.find(l => l.id === labId);
    const promised = form.promisedDate || (lab ? addDays(today, lab.defaultLeadDays) : '');
    setForm({ ...form, labId, promisedDate: promised });
  };

  const saveOrder = async () => {
    if (!form) return;
    if (!form.customerId) return void act(async () => ({ ok: false, error: 'Selecione o cliente.' }));
    const total = form.total.trim() === '' ? 0 : money(form.total);
    if (Number.isNaN(total) || total < 0) return void act(async () => ({ ok: false, error: 'Total inválido.' }));
    const payload = {
      prescriptionId: form.prescriptionId || null, labId: form.labId || null, saleId: null,
      frameDescription: form.frameDescription.trim(), lensDescription: form.lensDescription.trim(),
      notes: form.notes.trim(), total, promisedDate: form.promisedDate || null,
    };
    const res = form.id
      ? await act(r => r.updateServiceOrder(form.id as string, payload), 'OS atualizada.')
      : await act(r => r.createServiceOrder({ ...payload, customerId: form.customerId }), 'OS criada.');
    if (res.ok) {
      setForm(null);
      if (form.id && res.data) setDetail(res.data as ServiceOrder);
    }
  };

  const saveLab = async () => {
    if (!labForm) return;
    const lead = Number(labForm.leadDays || '7');
    const res = await act(r => r.createLab({
      name: labForm.name.trim(), phone: labForm.phone.trim(), email: '', notes: '', active: true,
      defaultLeadDays: Number.isInteger(lead) && lead >= 0 && lead <= 90 ? lead : 7,
    }), 'Laboratório cadastrado.');
    if (res.ok) {
      setLabForm(null);
      if (form && res.data) setForm({ ...form, labId: (res.data as Lab).id });
    }
  };

  const openDetail = async (o: ServiceOrder) => {
    setDetail(o);
    setStatusNote('');
    setEvents([]);
    const res = await repo.loadServiceOrderEvents(o.id);
    if (res.ok && res.data) setEvents(res.data);
  };

  const changeStatus = async (o: ServiceOrder, to: ServiceOrderStatus) => {
    const problem = transitionError(o, to, statusNote);
    if (problem) return void act(async () => ({ ok: false, error: problem }));
    const res = await act(r => r.setServiceOrderStatus(o.id, to, statusNote.trim()), `OS nº ${o.number}: ${SERVICE_ORDER_STATUS_LABELS[to]}.`);
    if (res.ok && res.data) await openDetail(res.data as ServiceOrder);
  };

  const filters: { key: Filter; label: string }[] = [
    { key: 'active', label: 'Em andamento' },
    { key: 'late', label: 'Atrasadas' },
    { key: 'lab', label: 'No laboratório' },
    { key: 'ready', label: 'Prontas' },
    { key: 'closed', label: 'Encerradas' },
    { key: 'all', label: 'Todas' },
  ];

  const detailPrescription = detail?.prescriptionId ? data.prescriptions.find(p => p.id === detail.prescriptionId) : undefined;
  // Sem permissão a receita não vem do servidor; a via sairia como "sem receita".
  const restrictedPrescription = !!detail?.prescriptionId && !can('prescriptions');
  const detailCustomer = detail ? state.customers.find(c => c.id === detail.customerId) : undefined;
  const storeName = state.organization?.name || 'ótica';
  const noticeUrl = detail && detailCustomer && canNotify(detailCustomer.communicationStatus)
    ? whatsAppUrl(detailCustomer.phone, readyMessage(detail.customerName, detail.number, storeName))
    : null;
  const noticeBlocked = detail?.status === 'ready' && !noticeUrl
    ? (detailCustomer && !canNotify(detailCustomer.communicationStatus)
      ? 'O cliente não autorizou mensagens.'
      : 'Telefone do cliente inválido para WhatsApp.')
    : null;

  const printLabSlip = (o: ServiceOrder) => {
    const html = labSlipHtml({ storeName, order: o, labName: labName(o.labId), prescription: detailPrescription ?? null });
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <h2 className="page-title">Ordens de serviço</h2>
          <p className="page-subtitle">Do pedido ao laboratório e à entrega.</p>
        </div>
        {can('create') && (
          <button onClick={() => setForm(emptyOrder())} className="flex items-center gap-1 px-3 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700">
            <Plus className="w-4 h-4" /> Nova OS
          </button>
        )}
      </div>
      <DemoNotice show={isDemo} />

      <div className="flex flex-wrap gap-2">
        {filters.map(f => (
          <button key={f.key} onClick={() => setFilter(f.key)} className={`px-3 py-1.5 rounded-lg text-sm font-medium ${filter === f.key ? 'bg-blue-600 text-white' : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
            {f.label} <span className="ml-1 text-xs opacity-70">({counts[f.key]})</span>
          </button>
        ))}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {loading ? <p className="text-sm text-gray-500">Carregando…</p> : list.length === 0 ? (
        <EmptyState icon={Wrench} text="Nenhuma OS neste filtro." />
      ) : (
        <div className="surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-gray-500 bg-gray-50">
              <tr>
                <th className="text-left px-4 py-2">Nº</th>
                <th className="text-left px-4 py-2">Cliente</th>
                <th className="text-left px-4 py-2">Status</th>
                <th className="text-left px-4 py-2">Laboratório</th>
                <th className="text-left px-4 py-2">Prometida</th>
                <th className="text-right px-4 py-2">Total</th>
              </tr>
            </thead>
            <tbody>
              {list.map(o => (
                <tr key={o.id} onClick={() => openDetail(o)} className="border-t border-gray-100 hover:bg-gray-50 cursor-pointer">
                  <td className="px-4 py-2 font-medium">{o.number}</td>
                  <td className="px-4 py-2">{o.customerName}</td>
                  <td className="px-4 py-2"><span className={`px-2 py-0.5 rounded-full text-xs ${SERVICE_ORDER_STATUS_COLORS[o.status]}`}>{SERVICE_ORDER_STATUS_LABELS[o.status]}</span></td>
                  <td className="px-4 py-2 text-gray-600">{labName(o.labId) || '—'}</td>
                  <td className="px-4 py-2">
                    <span className={`flex items-center gap-1 ${isServiceOrderLate(o, today) ? 'text-red-600 font-medium' : 'text-gray-600'}`}>
                      {isServiceOrderLate(o, today) && <AlertTriangle className="w-3 h-3" />}
                      {formatDate(o.promisedDate)}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatCurrency(o.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {detail && (
        <Modal wide title={`OS nº ${detail.number} · ${detail.customerName}`} onClose={() => setDetail(null)}>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className={`px-2 py-0.5 rounded-full text-xs ${SERVICE_ORDER_STATUS_COLORS[detail.status]}`}>{SERVICE_ORDER_STATUS_LABELS[detail.status]}</span>
            {detail.labId && <span className="text-gray-600 flex items-center gap-1"><FlaskConical className="w-3 h-3" /> {labName(detail.labId)}</span>}
            {detail.promisedDate && <span className="text-gray-600">Prometida para {formatDate(detail.promisedDate)}</span>}
            <span className="ml-auto font-semibold">{formatCurrency(detail.total)}</span>
          </div>
          {(detail.frameDescription || detail.lensDescription) && (
            <div className="text-sm text-gray-700">
              {detail.frameDescription && <p><span className="text-gray-500">Armação:</span> {detail.frameDescription}</p>}
              {detail.lensDescription && <p><span className="text-gray-500">Lentes:</span> {detail.lensDescription}</p>}
            </div>
          )}
          {detail.notes && <p className="text-sm text-gray-600">{detail.notes}</p>}
          {detailPrescription && (
            <div className="bg-gray-50 rounded-lg p-3">
              <p className="text-xs text-gray-500">Receita de {formatDate(detailPrescription.examDate)}</p>
              <PrescriptionGrid p={detailPrescription} />
            </div>
          )}
          {restrictedPrescription && <p className="text-xs text-gray-500">Receita restrita para o seu perfil.</p>}
          {detail.status === 'cancelled' && detail.cancelReason && <p className="text-sm text-red-700">Motivo do cancelamento: {detail.cancelReason}</p>}

          <div className="flex flex-wrap gap-2">
            {!restrictedPrescription && (
              <button onClick={() => printLabSlip(detail)} className={`${smallButton} flex items-center gap-1`}>
                <Printer className="w-3 h-3" /> Via do laboratório (sem valores)
              </button>
            )}
            {detail.status === 'ready' && noticeUrl && can('edit') && (
              <a href={noticeUrl} target="_blank" rel="noopener noreferrer" className={`${smallButton} bg-green-50 text-green-700 hover:bg-green-100 flex items-center gap-1`}>
                <MessageCircle className="w-3 h-3" /> Avisar no WhatsApp que está pronto
              </a>
            )}
            {noticeBlocked && <span className="text-xs text-gray-500">{noticeBlocked}</span>}
          </div>

          {can('edit') && !isFinal(detail.status) && (
            <div className="border-t border-gray-100 pt-3 space-y-2">
              <input value={statusNote} onChange={e => setStatusNote(e.target.value)} placeholder="Observação (obrigatória para cancelar)" className={inputClass} aria-label="Observação da mudança de status" />
              <div className="flex flex-wrap gap-2">
                {SERVICE_ORDER_TRANSITIONS[detail.status].map(to => (
                  <button key={to} onClick={() => changeStatus(detail, to)} className={to === 'cancelled' ? `${smallButton} bg-red-50 text-red-700 hover:bg-red-100` : `${smallButton} bg-blue-50 text-blue-700 hover:bg-blue-100`}>
                    {to === 'sent_to_lab' && detail.status !== 'open' ? 'Devolver ao laboratório (retrabalho)' : SERVICE_ORDER_ACTION_LABELS[to]}
                  </button>
                ))}
                <button
                  onClick={() => {
                    setForm({
                      id: detail.id, customerId: detail.customerId, prescriptionId: detail.prescriptionId ?? '', labId: detail.labId ?? '',
                      frameDescription: detail.frameDescription, lensDescription: detail.lensDescription, notes: detail.notes,
                      total: String(detail.total).replace('.', ','), promisedDate: detail.promisedDate ?? '',
                    });
                    setDetail(null);
                  }}
                  className={smallButton}
                >
                  Editar dados
                </button>
              </div>
            </div>
          )}

          {events.length > 0 && (
            <div className="border-t border-gray-100 pt-3">
              <p className="section-title text-sm mb-2">Histórico</p>
              <ol className="space-y-1 text-xs text-gray-600">
                {events.map(e => (
                  <li key={e.id}>
                    <span className="text-gray-400">{formatDateTime(e.createdAt)}</span> · {SERVICE_ORDER_STATUS_LABELS[e.toStatus]}
                    {e.notes && ` — ${e.notes}`}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </Modal>
      )}

      {form && (
        <Modal
          wide
          title={form.id ? 'Editar OS' : 'Nova OS'}
          onClose={() => setForm(null)}
          footer={<>
            <button onClick={saveOrder} className={`flex-1 ${primaryButton}`}>{form.id ? 'Salvar' : 'Criar OS'}</button>
            <button onClick={() => setForm(null)} className={secondaryButton}>Cancelar</button>
          </>}
        >
          <Field label="Cliente *">
            <select value={form.customerId} disabled={!!form.id} onChange={e => setForm({ ...form, customerId: e.target.value, prescriptionId: '' })} className={inputClass}>
              <option value="">Selecionar cliente...</option>
              {state.customers.filter(c => !c.archived).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Receita">
            <select value={form.prescriptionId} onChange={e => setForm({ ...form, prescriptionId: e.target.value })} className={inputClass} disabled={!form.customerId}>
              <option value="">{customerPrescriptions.length ? 'Sem receita' : 'Cliente sem receita cadastrada'}</option>
              {customerPrescriptions.map(p => <option key={p.id} value={p.id}>Exame de {formatDate(p.examDate)}{p.prescriberName ? ` · ${p.prescriberName}` : ''}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Armação"><input value={form.frameDescription} onChange={e => setForm({ ...form, frameDescription: e.target.value })} className={inputClass} /></Field>
            <Field label="Lentes"><input value={form.lensDescription} onChange={e => setForm({ ...form, lensDescription: e.target.value })} className={inputClass} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Laboratório">
              <select value={form.labId} onChange={e => pickLab(e.target.value)} className={inputClass}>
                <option value="">Sem laboratório (montagem na loja)</option>
                {activeLabs.map(l => <option key={l.id} value={l.id}>{l.name} ({l.defaultLeadDays} dias)</option>)}
              </select>
              {can('create') && <button type="button" onClick={() => setLabForm({ name: '', phone: '', leadDays: '7' })} className="mt-1 text-xs text-blue-600 hover:underline">+ Cadastrar laboratório</button>}
            </Field>
            <Field label="Prometida para"><input type="date" value={form.promisedDate} onChange={e => setForm({ ...form, promisedDate: e.target.value })} className={inputClass} /></Field>
          </div>
          <Field label="Total (R$)"><input inputMode="decimal" value={form.total} onChange={e => setForm({ ...form, total: e.target.value })} placeholder="0,00" className={inputClass} /></Field>
          <Field label="Observações"><textarea rows={2} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} className={inputClass} /></Field>
        </Modal>
      )}

      {labForm && (
        <Modal
          title="Novo laboratório"
          onClose={() => setLabForm(null)}
          footer={<>
            <button onClick={saveLab} disabled={!labForm.name.trim()} className={`flex-1 ${primaryButton}`}>Cadastrar</button>
            <button onClick={() => setLabForm(null)} className={secondaryButton}>Cancelar</button>
          </>}
        >
          <Field label="Nome *"><input value={labForm.name} onChange={e => setLabForm({ ...labForm, name: e.target.value })} className={inputClass} /></Field>
          <Field label="Telefone"><input value={labForm.phone} onChange={e => setLabForm({ ...labForm, phone: e.target.value })} className={inputClass} /></Field>
          <Field label="Prazo padrão (dias)"><input inputMode="numeric" value={labForm.leadDays} onChange={e => setLabForm({ ...labForm, leadDays: e.target.value })} className={inputClass} /></Field>
        </Modal>
      )}
    </div>
  );
}
