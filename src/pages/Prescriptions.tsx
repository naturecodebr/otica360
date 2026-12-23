import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, FileText, AlertTriangle } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { useOptical } from '../services/optical/useOptical';
import { EyeValues, LensType, Prescription, PrescriptionInput } from '../types/optical';
import {
  LENS_TYPE_LABELS, emptyEye, formatDiopter, isPrescriptionExpired, parseDecimal, validatePrescription,
} from '../utils/prescription';
import { formatDate, getTodayStr } from '../utils/format';
import { DemoNotice, EmptyState, Field, Modal, inputClass, primaryButton, secondaryButton } from '../components/optical/ui';

type EyeText = Record<keyof EyeValues, string>;

const EYE_FIELDS: { key: keyof EyeValues; label: string }[] = [
  { key: 'sphere', label: 'Esférico' },
  { key: 'cylinder', label: 'Cilíndrico' },
  { key: 'axis', label: 'Eixo' },
  { key: 'addition', label: 'Adição' },
  { key: 'dnp', label: 'DNP' },
  { key: 'height', label: 'Altura' },
];

function eyeToText(e: EyeValues): EyeText {
  const f = (v: number | null) => (v === null ? '' : String(v).replace('.', ','));
  return { sphere: f(e.sphere), cylinder: f(e.cylinder), axis: f(e.axis), addition: f(e.addition), dnp: f(e.dnp), height: f(e.height) };
}

function textToEye(t: EyeText): EyeValues {
  return {
    sphere: parseDecimal(t.sphere), cylinder: parseDecimal(t.cylinder), axis: parseDecimal(t.axis),
    addition: parseDecimal(t.addition), dnp: parseDecimal(t.dnp), height: parseDecimal(t.height),
  };
}

interface FormState {
  id: string | null;
  customerId: string;
  prescriberName: string;
  prescriberRegistry: string;
  examDate: string;
  validUntil: string;
  lensType: LensType | '';
  od: EyeText;
  oe: EyeText;
  notes: string;
}

function emptyForm(customerId = ''): FormState {
  return {
    id: null, customerId, prescriberName: '', prescriberRegistry: '', examDate: getTodayStr(), validUntil: '',
    lensType: '', od: eyeToText(emptyEye()), oe: eyeToText(emptyEye()), notes: '',
  };
}

export function PrescriptionGrid({ p }: { p: Pick<Prescription, 'od' | 'oe'> }) {
  return (
    <table className="text-xs w-full mt-2">
      <thead>
        <tr className="text-gray-500">
          <th className="text-left font-medium py-1"></th>
          {EYE_FIELDS.map(f => <th key={f.key} className="text-right font-medium py-1 px-1">{f.label}</th>)}
        </tr>
      </thead>
      <tbody>
        {(['od', 'oe'] as const).map(side => (
          <tr key={side} className="border-t border-gray-100">
            <td className="py-1 font-semibold text-gray-700">{side.toUpperCase()}</td>
            {EYE_FIELDS.map(f => {
              const v = p[side][f.key];
              const text = f.key === 'axis' ? (v === null ? '—' : `${v}°`)
                : f.key === 'dnp' || f.key === 'height' ? (v === null ? '—' : String(v).replace('.', ','))
                : formatDiopter(v);
              return <td key={f.key} className="py-1 px-1 text-right tabular-nums">{text}</td>;
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function Prescriptions() {
  const { state } = useApp();
  const { can } = useAuth();
  const { data, loading, error, act, isDemo } = useOptical();
  const [params] = useSearchParams();
  const [customerFilter, setCustomerFilter] = useState(params.get('cliente') ?? '');
  const [form, setForm] = useState<FormState | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const today = getTodayStr();

  const customerName = (id: string) => state.customers.find(c => c.id === id)?.name ?? 'Cliente removido';

  const list = useMemo(
    () => data.prescriptions.filter(p => !customerFilter || p.customerId === customerFilter),
    [data.prescriptions, customerFilter],
  );

  const openEdit = (p: Prescription) => {
    setErrors([]);
    setForm({
      id: p.id, customerId: p.customerId, prescriberName: p.prescriberName, prescriberRegistry: p.prescriberRegistry,
      examDate: p.examDate, validUntil: p.validUntil ?? '', lensType: p.lensType ?? '',
      od: eyeToText(p.od), oe: eyeToText(p.oe), notes: p.notes,
    });
  };

  const save = async () => {
    if (!form) return;
    const od = textToEye(form.od);
    const oe = textToEye(form.oe);
    const hasNaN = [...Object.values(od), ...Object.values(oe)].some(v => v !== null && Number.isNaN(v));
    const input: PrescriptionInput = {
      customerId: form.customerId, prescriberName: form.prescriberName.trim(), prescriberRegistry: form.prescriberRegistry.trim(),
      examDate: form.examDate, validUntil: form.validUntil || null, lensType: form.lensType || null, od, oe, notes: form.notes,
    };
    const errs = [...(hasNaN ? ['Use só números nos graus (ex.: -1,25).'] : []), ...validatePrescription(input)];
    setErrors(errs);
    if (errs.length) return;
    const res = form.id
      ? await act(r => r.updatePrescription(form.id as string, input), 'Receita atualizada.')
      : await act(r => r.createPrescription(input), 'Receita salva.');
    if (res.ok) setForm(null);
  };

  const setEye = (side: 'od' | 'oe', key: keyof EyeValues, value: string) =>
    form && setForm({ ...form, [side]: { ...form[side], [key]: value } });

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <h2 className="page-title">Receitas</h2>
          <p className="page-subtitle">Graus de cada cliente. Dado de saúde: mostre só a quem atende.</p>
        </div>
        {can('create') && (
          <button onClick={() => { setErrors([]); setForm(emptyForm(customerFilter)); }} className="flex items-center gap-1 px-3 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700">
            <Plus className="w-4 h-4" /> Nova receita
          </button>
        )}
      </div>
      <DemoNotice show={isDemo} />

      <select value={customerFilter} onChange={e => setCustomerFilter(e.target.value)} className="px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white" aria-label="Filtrar por cliente">
        <option value="">Todos os clientes</option>
        {state.customers.filter(c => !c.archived).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {loading ? <p className="text-sm text-gray-500">Carregando…</p> : list.length === 0 ? (
        <EmptyState icon={FileText} text="Nenhuma receita cadastrada." />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {list.map(p => (
            <div key={p.id} className="bg-white rounded-xl border border-gray-100 p-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="font-medium text-gray-800">{customerName(p.customerId)}</h4>
                  <p className="text-xs text-gray-500">
                    Exame {formatDate(p.examDate)}
                    {p.prescriberName && ` · ${p.prescriberName}`}
                    {p.prescriberRegistry && ` (${p.prescriberRegistry})`}
                    {p.lensType && ` · ${LENS_TYPE_LABELS[p.lensType]}`}
                  </p>
                </div>
                {isPrescriptionExpired(p.validUntil, today) ? (
                  <span className="px-2 py-0.5 rounded-full text-xs bg-red-100 text-red-700 flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> Vencida</span>
                ) : p.validUntil ? (
                  <span className="px-2 py-0.5 rounded-full text-xs bg-green-100 text-green-700">Válida até {formatDate(p.validUntil)}</span>
                ) : null}
              </div>
              <PrescriptionGrid p={p} />
              {p.notes && <p className="text-xs text-gray-600 mt-2">{p.notes}</p>}
              {can('edit') && <button onClick={() => openEdit(p)} className="mt-3 text-xs text-blue-600 hover:underline">Editar</button>}
            </div>
          ))}
        </div>
      )}

      {form && (
        <Modal
          wide
          title={form.id ? 'Editar receita' : 'Nova receita'}
          onClose={() => setForm(null)}
          footer={<>
            <button onClick={save} className={`flex-1 ${primaryButton}`}>Salvar receita</button>
            <button onClick={() => setForm(null)} className={secondaryButton}>Cancelar</button>
          </>}
        >
          <Field label="Cliente *">
            <select value={form.customerId} disabled={!!form.id} onChange={e => setForm({ ...form, customerId: e.target.value })} className={inputClass}>
              <option value="">Selecionar cliente...</option>
              {state.customers.filter(c => !c.archived).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Profissional"><input value={form.prescriberName} onChange={e => setForm({ ...form, prescriberName: e.target.value })} className={inputClass} /></Field>
            <Field label="Registro (CRM)"><input value={form.prescriberRegistry} onChange={e => setForm({ ...form, prescriberRegistry: e.target.value })} className={inputClass} /></Field>
            <Field label="Data do exame *"><input type="date" value={form.examDate} onChange={e => setForm({ ...form, examDate: e.target.value })} className={inputClass} /></Field>
            <Field label="Válida até"><input type="date" value={form.validUntil} onChange={e => setForm({ ...form, validUntil: e.target.value })} className={inputClass} /></Field>
          </div>
          <Field label="Tipo de lente">
            <select value={form.lensType} onChange={e => setForm({ ...form, lensType: e.target.value as LensType | '' })} className={inputClass}>
              <option value="">Não informado</option>
              {Object.entries(LENS_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <div className="overflow-x-auto">
            <table className="text-sm w-full">
              <thead>
                <tr className="text-gray-500 text-xs">
                  <th></th>
                  {EYE_FIELDS.map(f => <th key={f.key} className="font-medium px-1">{f.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {(['od', 'oe'] as const).map(side => (
                  <tr key={side}>
                    <td className="pr-2 font-semibold text-gray-700">{side.toUpperCase()}</td>
                    {EYE_FIELDS.map(f => (
                      <td key={f.key} className="px-1 py-1">
                        <input
                          aria-label={`${side.toUpperCase()} ${f.label}`}
                          inputMode="decimal"
                          value={form[side][f.key]}
                          onChange={e => setEye(side, f.key, e.target.value)}
                          className="w-16 px-2 py-1.5 border border-gray-200 rounded text-sm text-right"
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Field label="Observações"><textarea rows={2} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} className={inputClass} /></Field>
          {errors.length > 0 && (
            <ul className="text-sm text-red-600 list-disc pl-5" role="alert">
              {errors.map(e => <li key={e}>{e}</li>)}
            </ul>
          )}
        </Modal>
      )}
    </div>
  );
}
