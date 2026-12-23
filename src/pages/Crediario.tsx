import React, { useMemo, useState } from 'react';
import { Plus, CreditCard, AlertTriangle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { useOptical } from '../services/optical/useOptical';
import { CashPaymentMethod, Installment, InstallmentPlan } from '../types/optical';
import {
  CASH_METHOD_LABELS, daysOverdue, installmentBalance, isInstallmentOverdue, splitInstallments, summarizePlan, validatePlan,
} from '../utils/installments';
import { formatCurrency, formatDate, getTodayStr } from '../utils/format';
import { addDays } from '../utils/serviceOrder';
import {
  DemoNotice, EmptyState, Field, Modal, inputClass, money, primaryButton, secondaryButton, smallButton,
} from '../components/optical/ui';

type Filter = 'active' | 'overdue' | 'paid' | 'cancelled' | 'all';

interface PlanForm {
  customerId: string;
  serviceOrderId: string;
  description: string;
  total: string;
  downPayment: string;
  downPaymentMethod: CashPaymentMethod;
  count: string;
  firstDueDate: string;
}

const PLAN_STATUS_LABELS: Record<InstallmentPlan['status'], string> = { active: 'Ativo', paid: 'Quitado', cancelled: 'Cancelado' };

export default function Crediario() {
  const { state } = useApp();
  const { can } = useAuth();
  const { data, loading, error, act, isDemo } = useOptical();
  const today = getTodayStr();
  const [filter, setFilter] = useState<Filter>('active');
  const [form, setForm] = useState<PlanForm | null>(null);
  const [paying, setPaying] = useState<{ plan: InstallmentPlan; inst: Installment; amount: string; method: CashPaymentMethod } | null>(null);
  const [cancelling, setCancelling] = useState<{ plan: InstallmentPlan; reason: string } | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const cashOpen = !!data.openSession;

  const overdueTotal = useMemo(
    () => data.installmentPlans.filter(p => p.status === 'active').reduce((sum, p) => sum + summarizePlan(p, today).overdueBalance, 0),
    [data.installmentPlans, today],
  );
  const openTotal = useMemo(
    () => data.installmentPlans.filter(p => p.status === 'active').reduce((sum, p) => sum + summarizePlan(p, today).openBalance, 0),
    [data.installmentPlans, today],
  );

  const list = useMemo(() => data.installmentPlans.filter(p => {
    if (filter === 'all') return true;
    if (filter === 'overdue') return p.status === 'active' && summarizePlan(p, today).overdueCount > 0;
    return p.status === filter;
  }), [data.installmentPlans, filter, today]);

  const preview = useMemo(() => {
    if (!form) return { errors: [] as string[], items: [] as ReturnType<typeof splitInstallments> };
    const total = money(form.total);
    const down = form.downPayment.trim() === '' ? 0 : money(form.downPayment);
    const count = Number(form.count);
    const errors = Number.isNaN(total) || Number.isNaN(down) ? ['Valores inválidos.'] : validatePlan(total, down, count, form.firstDueDate);
    return { errors, items: errors.length ? [] : splitInstallments(total, down, count, form.firstDueDate) };
  }, [form]);

  const savePlan = async () => {
    if (!form || preview.errors.length) return;
    if (!form.customerId) return void act(async () => ({ ok: false, error: 'Selecione o cliente.' }));
    const down = form.downPayment.trim() === '' ? 0 : money(form.downPayment);
    const res = await act(r => r.createInstallmentPlan({
      customerId: form.customerId, total: money(form.total), downPayment: down, downPaymentMethod: form.downPaymentMethod,
      installmentCount: Number(form.count), firstDueDate: form.firstDueDate, description: form.description.trim(),
      saleId: null, serviceOrderId: form.serviceOrderId || null,
    }), 'Crediário criado.');
    if (res.ok) setForm(null);
  };

  const pay = async () => {
    if (!paying) return;
    const amount = paying.amount.trim() === '' ? null : money(paying.amount);
    if (amount !== null && (Number.isNaN(amount) || amount <= 0)) return void act(async () => ({ ok: false, error: 'Valor inválido.' }));
    const res = await act(r => r.payInstallment(paying.inst.id, amount, paying.method), 'Pagamento registrado no caixa.');
    if (res.ok) setPaying(null);
  };

  const cancel = async () => {
    if (!cancelling) return;
    const res = await act(r => r.cancelInstallmentPlan(cancelling.plan.id, cancelling.reason), 'Crediário cancelado.');
    if (res.ok) setCancelling(null);
  };

  const customerOrders = form ? data.serviceOrders.filter(o => o.customerId === form.customerId && o.status !== 'cancelled') : [];
  const filters: { key: Filter; label: string }[] = [
    { key: 'active', label: 'Ativos' }, { key: 'overdue', label: 'Com atraso' }, { key: 'paid', label: 'Quitados' },
    { key: 'cancelled', label: 'Cancelados' }, { key: 'all', label: 'Todos' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <h2 className="page-title">Crediário</h2>
          <p className="page-subtitle">Carnê da loja, sem juros nesta versão.</p>
        </div>
        {can('create') && (
          <button
            onClick={() => setForm({ customerId: '', serviceOrderId: '', description: '', total: '', downPayment: '', downPaymentMethod: 'cash', count: '3', firstDueDate: addDays(today, 30) })}
            className="flex items-center gap-1 px-3 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
          >
            <Plus className="w-4 h-4" /> Novo crediário
          </button>
        )}
      </div>
      <DemoNotice show={isDemo} />
      {!cashOpen && (
        <p className="text-xs text-gray-600 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
          O caixa está fechado. Para receber entrada ou parcela, <Link to="/caixa" className="text-blue-600 hover:underline">abra o caixa</Link>.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div className="surface p-4"><p className="text-xs text-gray-500">A receber</p><p className="text-xl font-semibold">{formatCurrency(openTotal)}</p></div>
        <div className="surface p-4"><p className="text-xs text-gray-500">Em atraso</p><p className={`text-xl font-semibold ${overdueTotal > 0 ? 'text-red-600' : ''}`}>{formatCurrency(overdueTotal)}</p></div>
      </div>

      <div className="flex flex-wrap gap-2">
        {filters.map(f => (
          <button key={f.key} onClick={() => setFilter(f.key)} className={`px-3 py-1.5 rounded-lg text-sm font-medium ${filter === f.key ? 'bg-blue-600 text-white' : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'}`}>{f.label}</button>
        ))}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {loading ? <p className="text-sm text-gray-500">Carregando…</p> : list.length === 0 ? (
        <EmptyState icon={CreditCard} text="Nenhum crediário neste filtro." />
      ) : (
        <div className="space-y-2">
          {list.map(plan => {
            const s = summarizePlan(plan, today);
            const open = expanded === plan.id;
            return (
              <div key={plan.id} className={`bg-white rounded-xl border p-4 shadow-sm ${s.overdueCount > 0 && plan.status === 'active' ? 'border-red-200' : 'border-gray-100'}`}>
                <button onClick={() => setExpanded(open ? null : plan.id)} className="w-full text-left flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="font-medium text-gray-800">{plan.customerName}</span>
                  <span className="text-xs text-gray-500">{plan.description || `${plan.installmentCount}x`}</span>
                  <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-700">{PLAN_STATUS_LABELS[plan.status]}</span>
                  {s.overdueCount > 0 && plan.status === 'active' && (
                    <span className="text-xs text-red-600 flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> {s.overdueCount} em atraso</span>
                  )}
                  <span className="ml-auto text-sm tabular-nums">
                    {s.paidCount}/{plan.installmentCount} pagas · saldo {formatCurrency(s.openBalance)}
                  </span>
                </button>
                {open && (
                  <div className="mt-3 pt-3 border-t border-gray-100">
                    <p className="text-xs text-gray-500 mb-2">
                      Total {formatCurrency(plan.total)} · entrada {formatCurrency(plan.downPayment)}
                      {plan.cancelReason && ` · cancelado: ${plan.cancelReason}`}
                    </p>
                    <table className="w-full text-sm">
                      <tbody>
                        {plan.installments.map(inst => {
                          const late = isInstallmentOverdue(inst, today);
                          return (
                            <tr key={inst.id} className="border-t border-gray-50">
                              <td className="py-1.5 w-12 text-gray-500">{inst.number}/{plan.installmentCount}</td>
                              <td className={`py-1.5 ${late ? 'text-red-600 font-medium' : ''}`}>
                                {formatDate(inst.dueDate)}{late && ` (${daysOverdue(inst.dueDate, today)} dias)`}
                              </td>
                              <td className="py-1.5 text-right tabular-nums">{formatCurrency(inst.amount)}</td>
                              <td className="py-1.5 text-right text-xs text-gray-500">
                                {inst.status === 'paid' ? `Paga ${formatDate(inst.paidAt)}`
                                  : inst.status === 'cancelled' ? 'Cancelada'
                                  : inst.paidAmount > 0 ? `Falta ${formatCurrency(installmentBalance(inst))}` : 'Em aberto'}
                              </td>
                              <td className="py-1.5 text-right w-24">
                                {inst.status === 'open' && plan.status === 'active' && can('edit') && (
                                  <button disabled={!cashOpen} title={cashOpen ? '' : 'Abra o caixa'} onClick={() => setPaying({ plan, inst, amount: '', method: 'cash' })} className={`${smallButton} bg-green-50 text-green-700 hover:bg-green-100`}>Receber</button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {plan.status === 'active' && can('delete') && (
                      <button onClick={() => setCancelling({ plan, reason: '' })} className="mt-3 text-xs text-red-600 hover:underline">Cancelar crediário</button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {form && (
        <Modal
          wide
          title="Novo crediário"
          onClose={() => setForm(null)}
          footer={<>
            <button onClick={savePlan} disabled={preview.errors.length > 0 || !form.customerId} className={`flex-1 ${primaryButton}`}>Criar crediário</button>
            <button onClick={() => setForm(null)} className={secondaryButton}>Cancelar</button>
          </>}
        >
          <Field label="Cliente *">
            <select value={form.customerId} onChange={e => setForm({ ...form, customerId: e.target.value, serviceOrderId: '' })} className={inputClass}>
              <option value="">Selecionar cliente...</option>
              {state.customers.filter(c => !c.archived).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          {customerOrders.length > 0 && (
            <Field label="Ordem de serviço">
              <select value={form.serviceOrderId} onChange={e => {
                const o = data.serviceOrders.find(x => x.id === e.target.value);
                setForm({ ...form, serviceOrderId: e.target.value, total: o && !form.total ? String(o.total).replace('.', ',') : form.total });
              }} className={inputClass}>
                <option value="">Nenhuma</option>
                {customerOrders.map(o => <option key={o.id} value={o.id}>OS nº {o.number} · {formatCurrency(o.total)}</option>)}
              </select>
            </Field>
          )}
          <Field label="Descrição"><input value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} placeholder="Ex.: óculos multifocal" className={inputClass} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Total (R$) *"><input inputMode="decimal" value={form.total} onChange={e => setForm({ ...form, total: e.target.value })} className={inputClass} /></Field>
            <Field label="Entrada (R$)"><input inputMode="decimal" value={form.downPayment} onChange={e => setForm({ ...form, downPayment: e.target.value })} placeholder="0,00" className={inputClass} /></Field>
            <Field label="Forma da entrada">
              <select value={form.downPaymentMethod} onChange={e => setForm({ ...form, downPaymentMethod: e.target.value as CashPaymentMethod })} className={inputClass}>
                {Object.entries(CASH_METHOD_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            <Field label="Parcelas *">
              <select value={form.count} onChange={e => setForm({ ...form, count: e.target.value })} className={inputClass}>
                {Array.from({ length: 24 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}x</option>)}
              </select>
            </Field>
            <Field label="1º vencimento *"><input type="date" value={form.firstDueDate} onChange={e => setForm({ ...form, firstDueDate: e.target.value })} className={inputClass} /></Field>
          </div>
          {preview.errors.length > 0 && form.total.trim() !== '' && (
            <ul className="text-sm text-red-600 list-disc pl-5" role="alert">{preview.errors.map(e => <li key={e}>{e}</li>)}</ul>
          )}
          {preview.items.length > 0 && (
            <div className="bg-gray-50 rounded-lg p-3 text-xs text-gray-700 max-h-40 overflow-y-auto">
              {preview.items.map(i => <div key={i.number} className="flex justify-between"><span>{i.number}ª · {formatDate(i.dueDate)}</span><span className="tabular-nums">{formatCurrency(i.amount)}</span></div>)}
            </div>
          )}
          {!cashOpen && money(form.downPayment) > 0 && <p className="text-xs text-amber-700">A entrada vai para o caixa: abra o caixa antes de criar.</p>}
        </Modal>
      )}

      {paying && (
        <Modal
          title={`Receber parcela ${paying.inst.number}/${paying.plan.installmentCount}`}
          onClose={() => setPaying(null)}
          footer={<>
            <button onClick={pay} className={`flex-1 ${primaryButton}`}>Registrar pagamento</button>
            <button onClick={() => setPaying(null)} className={secondaryButton}>Cancelar</button>
          </>}
        >
          <p className="text-sm text-gray-700">{paying.plan.customerName} · saldo da parcela {formatCurrency(installmentBalance(paying.inst))}</p>
          <Field label="Valor (vazio = saldo todo)"><input inputMode="decimal" value={paying.amount} onChange={e => setPaying({ ...paying, amount: e.target.value })} className={inputClass} /></Field>
          <Field label="Forma de pagamento">
            <select value={paying.method} onChange={e => setPaying({ ...paying, method: e.target.value as CashPaymentMethod })} className={inputClass}>
              {Object.entries(CASH_METHOD_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
        </Modal>
      )}

      {cancelling && (
        <Modal
          title="Cancelar crediário"
          onClose={() => setCancelling(null)}
          footer={<>
            <button onClick={cancel} disabled={!cancelling.reason.trim()} className={`flex-1 ${primaryButton} bg-red-600 hover:bg-red-700`}>Cancelar crediário</button>
            <button onClick={() => setCancelling(null)} className={secondaryButton}>Voltar</button>
          </>}
        >
          <p className="text-sm text-gray-700">Parcelas pagas ficam registradas. As em aberto serão canceladas.</p>
          <Field label="Motivo *"><input value={cancelling.reason} onChange={e => setCancelling({ ...cancelling, reason: e.target.value })} className={inputClass} /></Field>
        </Modal>
      )}
    </div>
  );
}
