import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { AppProvider, useApp } from '../src/contexts/AppContext';

const auth = {
  user: { id: 'u1', organizationId: 'org-real', name: 'Dona', email: 'd@x.com', role: 'owner', createdAt: '' },
  mode: 'supabase',
  can: () => true,
};
vi.mock('../src/contexts/AuthContext', () => ({ useAuth: () => auth }));

const upload = vi.fn();
vi.mock('../src/services/db/workspace', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/services/db/workspace')>()),
  uploadLegacyWorkspace: (...args: unknown[]) => upload(...args),
  loadWorkspace: async () => ({
    ok: true, error: null,
    data: {
      organizationName: 'Ótica do Cliente', customers: [], products: [], stockMovements: [], sales: [],
      leads: [], quotes: [], followUps: [], messageEvents: [], messageTemplates: [], campaigns: [],
    },
  }),
}));

function Status() {
  return <p>status:{useApp().dataStatus}</p>;
}

function seedLegacy() {
  localStorage.setItem('atelie_da_otica_data', JSON.stringify({
    organization: { id: 'org-default', name: 'Demo' }, user: null,
    customers: [{ id: 'c1' }, { id: 'c2' }], products: [], stockMovements: [], sales: [], leads: [],
    quotes: [], followUps: [], messageEvents: [], messageTemplates: [], campaigns: [], auditLogs: [],
  }));
}

const marker = () => localStorage.getItem('atelie_da_otica_migrated_orgs');

async function openDialog() {
  render(<AppProvider><Status /></AppProvider>);
  return screen.findByRole('dialog');
}

describe('importação do acervo local', () => {
  beforeEach(() => {
    localStorage.clear();
    upload.mockReset();
    upload.mockResolvedValue({ ok: true, error: null, data: 2 });
    seedLegacy();
  });
  afterEach(cleanup);

  it('não envia nada sem confirmação e mostra contagem e organização', async () => {
    const dialog = await openDialog();
    expect(dialog.textContent).toContain('Ótica do Cliente');
    expect(dialog.textContent).toContain('Clientes2');
    expect(screen.getByText('status:ready')).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();
  });

  it('recusar não envia, não marca como migrado e segue sem erro', async () => {
    await openDialog();
    fireEvent.click(screen.getByText('Não importar'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('status:ready')).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();
    expect(marker()).toBeNull();
  });

  it('confirmar envia uma única vez, mesmo com clique duplo', async () => {
    await openDialog();
    const button = screen.getByText('Importar');
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0][1]).toBe('org-real');
    expect(marker()).toBe('["org-real"]');
  });

  it('falha no envio mantém o aviso aberto e não marca como migrado', async () => {
    upload.mockResolvedValue({ ok: false, error: 'x' });
    await openDialog();
    fireEvent.click(screen.getByText('Importar'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(marker()).toBeNull();
  });
});
