import React from 'react';
import { AppState } from '../types';
import { Modal, primaryButton, secondaryButton } from './optical/ui';

// Tudo o que uploadLegacyWorkspace envia, na ordem em que aparece na tela.
export function legacyImportCounts(s: AppState): [string, number][] {
  const rows: [string, number][] = [
    ['Clientes', s.customers.length],
    ['Produtos', s.products.length],
    ['Movimentações de estoque', (s.stockMovements ?? []).length],
    ['Vendas', s.sales.length],
    ['Itens de venda', s.sales.reduce((n, sale) => n + sale.items.length, 0)],
    ['Leads', s.leads.length],
    ['Orçamentos', s.quotes.length],
    ['Itens de orçamento', s.quotes.reduce((n, q) => n + q.items.length, 0)],
    ['Pós-vendas', s.followUps.length],
    ['Modelos de mensagem', s.messageTemplates.length],
    ['Mensagens registradas', s.messageEvents.length],
    ['Campanhas', s.campaigns.length],
  ];
  return rows.filter(([, n]) => n > 0);
}

interface Props {
  legacy: AppState;
  orgName: string;
  importing: boolean;
  error: string;
  onConfirm: () => void;
  onDismiss: () => void;
}

export default function LegacyImportDialog({ legacy, orgName, importing, error, onConfirm, onDismiss }: Props) {
  return (
    <Modal
      title="Importar dados deste navegador?"
      onClose={() => { if (!importing) onDismiss(); }}
      footer={<>
        <button onClick={onConfirm} disabled={importing} className={`flex-1 ${primaryButton}`}>
          {importing ? 'Importando…' : 'Importar'}
        </button>
        <button onClick={onDismiss} disabled={importing} className={secondaryButton}>Não importar</button>
      </>}
    >
      <p className="text-sm text-gray-700">
        Há dados salvos neste navegador e a organização <strong>{orgName}</strong> está vazia.
        Confirme só se eles forem desta loja (não são dados de demonstração nem de outra ótica).
      </p>
      <ul className="text-sm text-gray-700 bg-gray-50 rounded-lg p-3">
        {legacyImportCounts(legacy).map(([label, n]) => (
          <li key={label} className="flex justify-between"><span>{label}</span><span className="font-medium">{n}</span></li>
        ))}
      </ul>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
    </Modal>
  );
}
