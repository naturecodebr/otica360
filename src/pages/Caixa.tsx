import React, { useState } from 'react';
import { Wallet, ArrowDownCircle, ArrowUpCircle } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useOptical } from '../services/optical/useOptical';
import { CashPaymentMethod, ManualCashMovementType } from '../types/optical';
import { CASH_METHOD_LABELS, CASH_MOVEMENT_LABELS, expectedCash, totalsByMethod } from '../utils/installments';
import { formatCurrency, formatDateTime } from '../utils/format';
import {
  DemoNotice, EmptyState, Field, Modal, inputClass, money, primaryButton, secondaryButton,
} from '../components/optical/ui';

interface MovementForm {
  type: ManualCashMovementType;
  amount: string;
  method: CashPaymentMethod;
  description: string;
}

export default function Caixa() {
  const { can } = useAuth();
  const { data, loading, error, act, isDemo } = useOptical();
  const [opening, setOpening] = useState<{ amount: string; notes: string } | null>(null);
  const [closing, setClosing] = useState<{ counted: string; notes: string } | null>(null);
  const [movement, setMovement] = useState<MovementForm | null>(null);

  const session = data.openSession;
  const movements = data.sessionMovements;
  const expected = session ? expectedCash(session, movements) : 0;
  const byMethod = totalsByMethod(movements);

  const invalid = (msg: string) => act(async () => ({ ok: false, error: msg }));

  const open = async () => {
    if (!opening) return;
    const amount = opening.amount.trim() === '' ? 0 : money(opening.amount);
    if (Number.isNaN(amount) || amount < 0) return void invalid('Valor de abertura inválido.');
    const res = await act(r => r.openCashSession(amount, opening.notes.trim()), 'Caixa aberto.');
    if (res.ok) setOpening(null);
  };

  const close = async () => {
    if (!closing) return;
    const counted = money(closing.counted);
    if (Number.isNaN(counted) || counted < 0) return void invalid('Informe o dinheiro contado na gaveta.');
    const res = await act(r => r.closeCashSession(counted, closing.notes.trim()), 'Caixa fechado.');
    if (res.ok) setClosing(null);
  };

  const addMovement = async () => {
    if (!movement) return;
    const amount = money(movement.amount);
    if (Number.isNaN(amount) || amount <= 0) return void invalid('Valor inválido.');
    const method = movement.type === 'sale_receipt' ? movement.method : 'cash';
    const res = await act(r => r.addCashMovement(movement.type, amount, method, movement.description.trim()), 'Movimento registrado.');
    if (res.ok) setMovement(null);
  };

  const countedPreview = closing ? money(closing.counted) : Number.NaN;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <h2 className="page-title">Caixa</h2>
          <p className="page-subtitle">Abertura, recebimentos, sangria e fechamento.</p>
        </div>
        {can('create') && !loading && (session ? (
          <div className="flex flex-wrap gap-2">
            <button onClick={() => setMovement({ type: 'sale_receipt', amount: '', method: 'cash', description: '' })} className="px-3 py-2 text-sm bg-white border border-gray-200 rounded-lg hover:bg-gray-50">Recebimento</button>
            <button onClick={() => setMovement({ type: 'withdrawal', amount: '', method: 'cash', description: '' })} className="px-3 py-2 text-sm bg-white border border-gray-200 rounded-lg hover:bg-gray-50">Sangria</button>
            <button onClick={() => setMovement({ type: 'deposit', amount: '', method: 'cash', description: '' })} className="px-3 py-2 text-sm bg-white border border-gray-200 rounded-lg hover:bg-gray-50">Suprimento</button>
            <button onClick={() => setClosing({ counted: '', notes: '' })} className="px-3 py-2 text-sm bg-gray-900 text-white rounded-lg hover:bg-gray-800">Fechar caixa</button>
          </div>
        ) : (
          <button onClick={() => setOpening({ amount: '', notes: '' })} className="px-3 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700">Abrir caixa</button>
        ))}
      </div>
      <DemoNotice show={isDemo} />
      {error && <p className="text-sm text-red-600">{error}</p>}

      {loading ? <p className="text-sm text-gray-500">Carregando…</p> : !session ? (
        <EmptyState icon={Wallet} text="Caixa fechado. Abra o caixa para receber entradas e parcelas." />
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="surface p-4"><p className="text-xs text-gray-500">Aberto em</p><p className="text-sm font-medium">{formatDateTime(session.openedAt)}</p></div>
            <div className="surface p-4"><p className="text-xs text-gray-500">Troco inicial</p><p className="text-lg font-semibold">{formatCurrency(session.openingAmount)}</p></div>
            <div className="surface p-4"><p className="text-xs text-gray-500">Dinheiro esperado na gaveta</p><p className="text-lg font-semibold">{formatCurrency(expected)}</p></div>
            <div className="surface p-4">
              <p className="text-xs text-gray-500">Recebido por forma</p>
              {Object.keys(byMethod).length === 0 ? <p className="text-sm text-gray-400">—</p> : Object.entries(byMethod).map(([k, v]) => (
                <p key={k} className="text-xs flex justify-between"><span>{CASH_METHOD_LABELS[k]}</span><span className="tabular-nums">{formatCurrency(v)}</span></p>
              ))}
            </div>
          </div>

          {movements.length === 0 ? (
            <p className="text-sm text-gray-500">Nenhum movimento ainda.</p>
          ) : (
            <div className="surface overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-gray-500 bg-gray-50">
                  <tr>
                    <th className="text-left px-4 py-2">Hora</th>
                    <th className="text-left px-4 py-2">Tipo</th>
                    <th className="text-left px-4 py-2">Descrição</th>
                    <th className="text-left px-4 py-2">Forma</th>
                    <th className="text-right px-4 py-2">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {[...movements].reverse().map(m => (
                    <tr key={m.id} className="border-t border-gray-100">
                      <td className="px-4 py-2 text-gray-500">{formatDateTime(m.createdAt)}</td>
                      <td className="px-4 py-2 flex items-center gap-1">
                        {m.type === 'withdrawal' ? <ArrowUpCircle className="w-4 h-4 text-red-500" /> : <ArrowDownCircle className="w-4 h-4 text-green-600" />}
                        {CASH_MOVEMENT_LABELS[m.type]}
                      </td>
                      <td className="px-4 py-2 text-gray-600">{m.description || '—'}</td>
                      <td className="px-4 py-2">{CASH_METHOD_LABELS[m.paymentMethod]}</td>
                      <td className={`px-4 py-2 text-right tabular-nums ${m.type === 'withdrawal' ? 'text-red-600' : ''}`}>
                        {m.type === 'withdrawal' ? '-' : ''}{formatCurrency(m.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {data.recentSessions.length > 0 && (
        <div>
          <p className="section-title text-sm mb-2">Últimos fechamentos</p>
          <div className="surface overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-gray-500 bg-gray-50">
                <tr>
                  <th className="text-left px-4 py-2">Fechado em</th>
                  <th className="text-right px-4 py-2">Esperado</th>
                  <th className="text-right px-4 py-2">Contado</th>
                  <th className="text-right px-4 py-2">Diferença</th>
                </tr>
              </thead>
              <tbody>
                {data.recentSessions.map(s => (
                  <tr key={s.id} className="border-t border-gray-100">
                    <td className="px-4 py-2">{formatDateTime(s.closedAt)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatCurrency(s.expectedCash ?? 0)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatCurrency(s.countedCash ?? 0)}</td>
                    <td className={`px-4 py-2 text-right tabular-nums ${(s.difference ?? 0) < 0 ? 'text-red-600' : (s.difference ?? 0) > 0 ? 'text-amber-700' : 'text-green-700'}`}>
                      {formatCurrency(s.difference ?? 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {opening && (
        <Modal title="Abrir caixa" onClose={() => setOpening(null)} footer={<>
          <button onClick={open} className={`flex-1 ${primaryButton}`}>Abrir caixa</button>
          <button onClick={() => setOpening(null)} className={secondaryButton}>Cancelar</button>
        </>}>
          <Field label="Troco inicial na gaveta (R$)"><input inputMode="decimal" value={opening.amount} onChange={e => setOpening({ ...opening, amount: e.target.value })} placeholder="0,00" className={inputClass} /></Field>
          <Field label="Observação"><input value={opening.notes} onChange={e => setOpening({ ...opening, notes: e.target.value })} className={inputClass} /></Field>
        </Modal>
      )}

      {closing && (
        <Modal title="Fechar caixa" onClose={() => setClosing(null)} footer={<>
          <button onClick={close} className={`flex-1 ${primaryButton}`}>Fechar caixa</button>
          <button onClick={() => setClosing(null)} className={secondaryButton}>Cancelar</button>
        </>}>
          <p className="text-sm text-gray-700">Dinheiro esperado na gaveta: <strong>{formatCurrency(expected)}</strong></p>
          <Field label="Dinheiro contado (R$) *"><input inputMode="decimal" value={closing.counted} onChange={e => setClosing({ ...closing, counted: e.target.value })} className={inputClass} /></Field>
          {!Number.isNaN(countedPreview) && (
            <p className={`text-sm ${countedPreview - expected < 0 ? 'text-red-600' : 'text-gray-700'}`}>
              Diferença: {formatCurrency(Math.round((countedPreview - expected) * 100) / 100)}
            </p>
          )}
          <Field label="Observação"><input value={closing.notes} onChange={e => setClosing({ ...closing, notes: e.target.value })} className={inputClass} /></Field>
        </Modal>
      )}

      {movement && (
        <Modal title={CASH_MOVEMENT_LABELS[movement.type]} onClose={() => setMovement(null)} footer={<>
          <button onClick={addMovement} className={`flex-1 ${primaryButton}`}>Registrar</button>
          <button onClick={() => setMovement(null)} className={secondaryButton}>Cancelar</button>
        </>}>
          <Field label="Valor (R$) *"><input inputMode="decimal" value={movement.amount} onChange={e => setMovement({ ...movement, amount: e.target.value })} className={inputClass} /></Field>
          {movement.type === 'sale_receipt' ? (
            <Field label="Forma de pagamento">
              <select value={movement.method} onChange={e => setMovement({ ...movement, method: e.target.value as CashPaymentMethod })} className={inputClass}>
                {Object.entries(CASH_METHOD_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
          ) : <p className="text-xs text-gray-500">Sangria e suprimento são sempre em dinheiro.</p>}
          <Field label="Descrição"><input value={movement.description} onChange={e => setMovement({ ...movement, description: e.target.value })} className={inputClass} /></Field>
        </Modal>
      )}
    </div>
  );
}
