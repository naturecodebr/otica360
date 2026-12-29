import { describe, it, expect } from 'vitest';
import { canNotify, labSlipHtml, readyMessage, toWhatsAppNumber, whatsAppUrl } from '../src/utils/serviceOrderNotice';
import { emptyEye } from '../src/utils/prescription';

describe('aviso de óculos pronto', () => {
  it('normaliza telefone brasileiro para o WhatsApp', () => {
    expect(toWhatsAppNumber('(81) 98865-0000')).toBe('5581988650000');
    expect(toWhatsAppNumber('81 3333-4444')).toBe('558133334444');
    expect(toWhatsAppNumber('+55 81 98865-0000')).toBe('5581988650000');
    expect(toWhatsAppNumber('0055 81 98865-0000')).toBe('5581988650000');
    expect(toWhatsAppNumber('9886-5000')).toBeNull();
    expect(toWhatsAppNumber('')).toBeNull();
  });

  it('monta o link wa.me com a mensagem codificada', () => {
    const url = whatsAppUrl('81988650000', readyMessage('Maria da Silva', 12, 'Ótica Boa Vista'));
    expect(url).toMatch(/^https:\/\/wa\.me\/5581988650000\?text=/);
    const text = decodeURIComponent(url!.split('text=')[1]);
    expect(text).toContain('Olá, Maria!');
    expect(text).toContain('OS nº 12');
    expect(text).toContain('Ótica Boa Vista');
    expect(whatsAppUrl('123', 'x')).toBeNull();
  });

  it('respeita quem recusou mensagens', () => {
    expect(canNotify('authorized')).toBe(true);
    expect(canNotify('pending')).toBe(true);
    expect(canNotify('declined')).toBe(false);
    expect(canNotify('unsubscribed')).toBe(false);
  });
});

describe('via do laboratório', () => {
  const order = {
    number: 7, customerName: 'João <script>', frameDescription: 'Acetato preto', lensDescription: 'Multifocal 1.67',
    notes: '', promisedDate: '2027-01-05', createdAt: '2026-12-23T10:00:00Z',
  };

  it('leva receita e dados da OS, sem valores', () => {
    const html = labSlipHtml({
      storeName: 'Ótica Boa Vista', order, labName: 'Lab Recife',
      prescription: { examDate: '2026-12-01', lensType: 'progressive', prescriberName: 'Dra. Ana',
        od: { ...emptyEye(), sphere: -2.25, cylinder: -0.75, axis: 180, addition: 2, dnp: 31.5 }, oe: emptyEye() },
    });
    expect(html).toContain('OS nº 7');
    expect(html).toContain('Lab Recife');
    expect(html).toContain('-2,25');
    expect(html).toContain('180°');
    expect(html).toContain('31,5');
    expect(html).toContain('Multifocal');
    expect(html).toContain('05/01/2027');
    expect(html).not.toMatch(/R\$|total/i);
  });

  it('escapa texto digitado', () => {
    const html = labSlipHtml({ storeName: 'X', order, labName: '', prescription: null });
    expect(html).toContain('João &lt;script&gt;');
    expect(html).not.toContain('João <script>');
    expect(html).toContain('OS sem receita vinculada.');
  });
});
