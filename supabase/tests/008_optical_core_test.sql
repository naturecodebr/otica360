-- ============================================================
-- Ótica360 — Testes da migration 008 (núcleo de ótica)
-- Roda em Postgres local com supabase_shim.sql (run_local.sh) ou em
-- HOMOLOGAÇÃO. NUNCA em produção. Tudo termina em ROLLBACK.
-- Sucesso = NOTICEs "OK:" e nenhuma exceção.
-- ============================================================

BEGIN;

CREATE FUNCTION pg_temp.expect_error(p_sql TEXT, p_pattern TEXT, p_label TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM !~* p_pattern THEN
      RAISE EXCEPTION 'FALHA (%): erro inesperado: %', p_label, SQLERRM;
    END IF;
    RAISE NOTICE 'OK: %', p_label;
    RETURN;
  END;
  RAISE EXCEPTION 'FALHA (%): comando deveria ter sido recusado', p_label;
END;
$$;

CREATE FUNCTION pg_temp.act_as(p_user UUID) RETURNS VOID LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

-- ------------------------------------------------------------
-- Cenário
-- ------------------------------------------------------------
INSERT INTO public.organizations (id, name) VALUES
  ('11111111-1111-1111-1111-111111111111', 'Ótica A'),
  ('22222222-2222-2222-2222-222222222222', 'Ótica B');

INSERT INTO auth.users (id, aud, role, email) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'owner-a@test.local'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'op-a@test.local'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'viewer-a@test.local'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'owner-b@test.local');

INSERT INTO public.profiles (id, organization_id, name, email, role) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'Dona A', 'owner-a@test.local', 'owner'),
  ('aaaaaaaa-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'Operador A', 'op-a@test.local', 'operator'),
  ('aaaaaaaa-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'Leitor A', 'viewer-a@test.local', 'viewer'),
  ('bbbbbbbb-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'Dona B', 'owner-b@test.local', 'owner');

INSERT INTO public.customers (id, organization_id, name, phone) VALUES
  ('cccccccc-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111', 'Maria (A)', '81000000001'),
  ('cccccccc-0000-0000-0000-00000000000c', '11111111-1111-1111-1111-111111111111', 'João (A)', '81000000003'),
  ('cccccccc-0000-0000-0000-00000000000b', '22222222-2222-2222-2222-222222222222', 'Ana (B)', '81000000002');

SET LOCAL ROLE authenticated;

-- ------------------------------------------------------------
-- 1. Receitas (operador A)
-- ------------------------------------------------------------
SELECT pg_temp.act_as('aaaaaaaa-0000-0000-0000-000000000002');

INSERT INTO public.prescriptions (id, organization_id, customer_id, prescriber_name, exam_date, valid_until,
  lens_type, od_sphere, od_cylinder, od_axis, oe_sphere, oe_cylinder, oe_axis, od_addition, oe_addition, od_dnp, oe_dnp)
VALUES ('e0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111',
  'cccccccc-0000-0000-0000-00000000000a', 'Dra. Teste', '2026-12-01', '2027-12-01',
  'progressive', -2.25, -0.75, 180, -2.00, -0.50, 10, 2.00, 2.00, 31.5, 32.0);

DO $$ BEGIN
  IF (SELECT count(*) FROM public.prescriptions) <> 1 THEN RAISE EXCEPTION 'FALHA: receita não gravada'; END IF;
  RAISE NOTICE 'OK: operador grava receita válida';
END $$;

SELECT pg_temp.expect_error($q$
  INSERT INTO public.prescriptions (organization_id, customer_id, exam_date, od_sphere)
  VALUES ('11111111-1111-1111-1111-111111111111', 'cccccccc-0000-0000-0000-00000000000a', '2026-12-01', -1.13)
$q$, 'prescriptions_sphere_range', 'grau fora do passo de 0,25 recusado');

SELECT pg_temp.expect_error($q$
  INSERT INTO public.prescriptions (organization_id, customer_id, exam_date, od_cylinder)
  VALUES ('11111111-1111-1111-1111-111111111111', 'cccccccc-0000-0000-0000-00000000000a', '2026-12-01', -1.00)
$q$, 'prescriptions_axis_with_cylinder', 'cilindro sem eixo recusado');

SELECT pg_temp.expect_error($q$
  INSERT INTO public.prescriptions (organization_id, customer_id, exam_date, od_axis, od_cylinder)
  VALUES ('11111111-1111-1111-1111-111111111111', 'cccccccc-0000-0000-0000-00000000000a', '2026-12-01', 200, -1)
$q$, 'prescriptions_axis_range', 'eixo acima de 180 recusado');

SELECT pg_temp.expect_error($q$
  INSERT INTO public.prescriptions (organization_id, customer_id, exam_date)
  VALUES ('11111111-1111-1111-1111-111111111111', 'cccccccc-0000-0000-0000-00000000000b', '2026-12-01')
$q$, 'fora da organização', 'receita para cliente de outra ótica recusada');

SELECT pg_temp.expect_error($q$
  INSERT INTO public.prescriptions (organization_id, customer_id, exam_date)
  VALUES ('22222222-2222-2222-2222-222222222222', 'cccccccc-0000-0000-0000-00000000000b', '2026-12-01')
$q$, 'row-level security', 'receita gravada em outra organização recusada (RLS)');

SELECT pg_temp.expect_error($q$
  UPDATE public.prescriptions SET customer_id = 'cccccccc-0000-0000-0000-00000000000c'
   WHERE id = 'e0000000-0000-0000-0000-000000000001'
$q$, 'imutável', 'cliente da receita é imutável');

-- ------------------------------------------------------------
-- 2. Laboratório + OS
-- ------------------------------------------------------------
INSERT INTO public.labs (id, organization_id, name, default_lead_days)
VALUES ('1ab00000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'Lab Recife', 5);

DO $$
DECLARE o1 public.service_orders; o2 public.service_orders; n INT;
BEGIN
  o1 := public.create_service_order(jsonb_build_object(
    'customer_id', 'cccccccc-0000-0000-0000-00000000000a',
    'prescription_id', 'e0000000-0000-0000-0000-000000000001',
    'frame_description', 'Armação acetato preta', 'lens_description', 'Multifocal 1.67',
    'total', 1200, 'promised_date', '2027-01-05'));
  o2 := public.create_service_order(jsonb_build_object('customer_id', 'cccccccc-0000-0000-0000-00000000000c', 'total', 300));
  IF o1.number <> 1 OR o2.number <> 2 THEN RAISE EXCEPTION 'FALHA: numeração % %', o1.number, o2.number; END IF;
  IF o1.status <> 'open' OR o1.customer_name <> 'Maria (A)' THEN RAISE EXCEPTION 'FALHA: OS criada errada'; END IF;
  SELECT count(*) INTO n FROM public.service_order_events WHERE service_order_id = o1.id;
  IF n <> 1 THEN RAISE EXCEPTION 'FALHA: evento de criação ausente'; END IF;
  RAISE NOTICE 'OK: OS criada com número sequencial e histórico';
END $$;

SELECT pg_temp.expect_error($q$
  SELECT public.create_service_order(jsonb_build_object('customer_id', 'cccccccc-0000-0000-0000-00000000000c',
    'prescription_id', 'e0000000-0000-0000-0000-000000000001'))
$q$, 'não pertence a este cliente', 'OS com receita de outro cliente recusada');

SELECT pg_temp.expect_error($q$
  SELECT public.create_service_order(jsonb_build_object('customer_id', 'cccccccc-0000-0000-0000-00000000000b'))
$q$, 'cliente fora da organização', 'OS para cliente de outra ótica recusada');

SELECT pg_temp.expect_error($q$
  INSERT INTO public.service_orders (organization_id, number, customer_id, customer_name)
  VALUES ('11111111-1111-1111-1111-111111111111', 99, 'cccccccc-0000-0000-0000-00000000000a', 'x')
$q$, 'permission denied', 'INSERT direto em OS fechado');

SELECT pg_temp.expect_error($q$
  UPDATE public.service_orders SET status = 'delivered' WHERE number = 1
$q$, 'permission denied', 'status da OS não muda por UPDATE direto');

SELECT pg_temp.expect_error($q$
  SELECT public.set_service_order_status((SELECT id FROM public.service_orders WHERE number = 1), 'sent_to_lab', '')
$q$, 'informe o laboratório', 'envio ao laboratório exige laboratório');

UPDATE public.service_orders SET lab_id = '1ab00000-0000-0000-0000-000000000001', notes = 'urgente' WHERE number = 1;

SELECT pg_temp.expect_error($q$
  SELECT public.set_service_order_status((SELECT id FROM public.service_orders WHERE number = 1), 'delivered', '')
$q$, 'mudança de status inválida', 'pular etapas (aberta -> entregue) recusado');

DO $$
DECLARE v_id UUID := (SELECT id FROM public.service_orders WHERE number = 1); o public.service_orders; n INT;
BEGIN
  o := public.set_service_order_status(v_id, 'sent_to_lab', 'enviado por motoboy');
  IF o.sent_at IS NULL THEN RAISE EXCEPTION 'FALHA: sent_at vazio'; END IF;
  o := public.set_service_order_status(v_id, 'sent_to_lab', ''); -- idempotente
  o := public.set_service_order_status(v_id, 'in_production', '');
  o := public.set_service_order_status(v_id, 'received', '');
  o := public.set_service_order_status(v_id, 'sent_to_lab', 'retrabalho: eixo errado');
  o := public.set_service_order_status(v_id, 'received', '');
  o := public.set_service_order_status(v_id, 'ready', '');
  o := public.set_service_order_status(v_id, 'delivered', '');
  IF o.delivered_at IS NULL OR o.ready_at IS NULL OR o.received_at IS NULL THEN RAISE EXCEPTION 'FALHA: datas da OS'; END IF;
  SELECT count(*) INTO n FROM public.service_order_events WHERE service_order_id = v_id;
  IF n <> 8 THEN RAISE EXCEPTION 'FALHA: histórico com % eventos', n; END IF;
  RAISE NOTICE 'OK: fluxo completo da OS com retrabalho e histórico';
END $$;

SELECT pg_temp.expect_error($q$
  UPDATE public.service_orders SET notes = 'mudou' WHERE number = 1
$q$, 'não pode ser alterada', 'OS entregue não pode ser editada');

SELECT pg_temp.expect_error($q$
  SELECT public.set_service_order_status((SELECT id FROM public.service_orders WHERE number = 2), 'cancelled', '  ')
$q$, 'motivo do cancelamento', 'cancelar OS exige motivo');

DO $$
DECLARE o public.service_orders;
BEGIN
  o := public.set_service_order_status((SELECT id FROM public.service_orders WHERE number = 2), 'cancelled', 'cliente desistiu');
  IF o.cancel_reason <> 'cliente desistiu' THEN RAISE EXCEPTION 'FALHA: motivo não gravado'; END IF;
  RAISE NOTICE 'OK: OS cancelada com motivo';
END $$;

-- ------------------------------------------------------------
-- 3. Caixa e crediário
-- ------------------------------------------------------------
SELECT pg_temp.expect_error($q$
  SELECT public.create_installment_plan(jsonb_build_object('customer_id', 'cccccccc-0000-0000-0000-00000000000a',
    'total', 1000, 'down_payment', 100, 'installment_count', 3, 'first_due_date', '2027-01-31'))
$q$, 'abra o caixa', 'entrada do crediário exige caixa aberto');

DO $$
DECLARE s public.cash_sessions;
BEGIN
  s := public.open_cash_session(100, 'troco');
  IF s.status <> 'open' OR s.opening_amount <> 100 THEN RAISE EXCEPTION 'FALHA: abertura'; END IF;
  RAISE NOTICE 'OK: caixa aberto';
END $$;

SELECT pg_temp.expect_error($q$ SELECT public.open_cash_session(10) $q$,
  'já existe um caixa aberto', 'só um caixa aberto por ótica');

DO $$
DECLARE p public.installment_plans; a NUMERIC[]; d DATE[]; m INT;
BEGIN
  p := public.create_installment_plan(jsonb_build_object('customer_id', 'cccccccc-0000-0000-0000-00000000000a',
    'total', 1000, 'down_payment', 100, 'installment_count', 3, 'first_due_date', '2027-01-31',
    'down_payment_method', 'cash', 'description', 'Óculos multifocal'));
  SELECT array_agg(amount ORDER BY number), array_agg(due_date ORDER BY number) INTO a, d
    FROM public.installments WHERE plan_id = p.id;
  IF a <> ARRAY[300, 300, 300]::NUMERIC[] THEN RAISE EXCEPTION 'FALHA: parcelas %', a; END IF;
  IF d <> ARRAY['2027-01-31', '2027-02-28', '2027-03-31']::DATE[] THEN RAISE EXCEPTION 'FALHA: vencimentos %', d; END IF;
  SELECT count(*) INTO m FROM public.cash_movements WHERE type = 'down_payment' AND amount = 100;
  IF m <> 1 THEN RAISE EXCEPTION 'FALHA: entrada não foi ao caixa'; END IF;

  p := public.create_installment_plan(jsonb_build_object('customer_id', 'cccccccc-0000-0000-0000-00000000000c',
    'total', 1000, 'installment_count', 3, 'first_due_date', '2027-02-10'));
  SELECT array_agg(amount ORDER BY number) INTO a FROM public.installments WHERE plan_id = p.id;
  IF a <> ARRAY[333.33, 333.33, 333.34]::NUMERIC[] THEN RAISE EXCEPTION 'FALHA: centavos %', a; END IF;
  RAISE NOTICE 'OK: crediário gera parcelas, vencimentos mensais e centavos certos';
END $$;

SELECT pg_temp.expect_error($q$
  SELECT public.create_installment_plan(jsonb_build_object('customer_id', 'cccccccc-0000-0000-0000-00000000000a',
    'total', 500, 'down_payment', 500, 'installment_count', 2, 'first_due_date', '2027-01-10'))
$q$, 'entrada deve ser menor', 'entrada igual ao total recusada');

SELECT pg_temp.expect_error($q$
  SELECT public.create_installment_plan(jsonb_build_object('customer_id', 'cccccccc-0000-0000-0000-00000000000a',
    'total', 500, 'installment_count', 30, 'first_due_date', '2027-01-10'))
$q$, '1 a 24', 'mais de 24 parcelas recusado');

DO $$
DECLARE v_inst UUID; i public.installments;
BEGIN
  SELECT i2.id INTO v_inst FROM public.installments i2
   JOIN public.installment_plans p ON p.id = i2.plan_id
   WHERE p.customer_name = 'Maria (A)' AND i2.number = 1;
  i := public.pay_installment(v_inst, 100, 'pix');
  IF i.status <> 'open' OR i.paid_amount <> 100 THEN RAISE EXCEPTION 'FALHA: pagamento parcial'; END IF;
  i := public.pay_installment(v_inst, NULL, 'cash');
  IF i.status <> 'paid' OR i.paid_amount <> 300 OR i.paid_at IS NULL THEN RAISE EXCEPTION 'FALHA: quitação'; END IF;
  RAISE NOTICE 'OK: parcela paga em duas vezes (pix + dinheiro)';
END $$;

SELECT pg_temp.expect_error($q$
  SELECT public.pay_installment((SELECT i.id FROM public.installments i JOIN public.installment_plans p ON p.id = i.plan_id
    WHERE p.customer_name = 'Maria (A)' AND i.number = 2), 300.01, 'cash')
$q$, 'maior que o saldo', 'pagamento acima do saldo recusado');

SELECT pg_temp.expect_error($q$
  SELECT public.pay_installment((SELECT i.id FROM public.installments i JOIN public.installment_plans p ON p.id = i.plan_id
    WHERE p.customer_name = 'Maria (A)' AND i.number = 1), 1, 'cash')
$q$, 'não está em aberto', 'parcela quitada não recebe de novo');

SELECT pg_temp.expect_error($q$ SELECT public.add_cash_movement('withdrawal', 1000, 'cash', 'sangria') $q$,
  'maior que o dinheiro', 'sangria maior que a gaveta recusada');
SELECT pg_temp.expect_error($q$ SELECT public.add_cash_movement('withdrawal', 10, 'pix', 'x') $q$,
  'cash_movements_drawer_only_cash', 'sangria só em dinheiro');
SELECT pg_temp.expect_error($q$ SELECT public.add_cash_movement('installment_payment', 10, 'cash', 'x') $q$,
  'tipo de movimento manual inválido', 'recebimento de parcela só pela RPC própria');

SELECT public.add_cash_movement('withdrawal', 50, 'cash', 'sangria para banco');
SELECT public.add_cash_movement('deposit', 20, 'cash', 'suprimento');

SELECT pg_temp.expect_error($q$
  INSERT INTO public.cash_movements (organization_id, session_id, type, payment_method, amount)
  SELECT organization_id, id, 'deposit', 'cash', 1 FROM public.cash_sessions LIMIT 1
$q$, 'permission denied', 'INSERT direto no caixa fechado');

SELECT pg_temp.expect_error($q$
  UPDATE public.installments SET status = 'paid'
$q$, 'permission denied', 'UPDATE direto em parcela fechado');

-- Gaveta: 100 abertura + 100 entrada + 200 parcela em dinheiro + 20 suprimento - 50 sangria = 370
DO $$
DECLARE s public.cash_sessions;
BEGIN
  s := public.close_cash_session(365, 'faltou troco');
  IF s.expected_cash <> 370 OR s.counted_cash <> 365 OR s.difference <> -5 THEN
    RAISE EXCEPTION 'FALHA: fechamento esperado=% contado=% dif=%', s.expected_cash, s.counted_cash, s.difference;
  END IF;
  RAISE NOTICE 'OK: fechamento calcula esperado (370) e diferença (-5)';
END $$;

SELECT pg_temp.expect_error($q$
  SELECT public.pay_installment((SELECT i.id FROM public.installments i JOIN public.installment_plans p ON p.id = i.plan_id
    WHERE p.customer_name = 'Maria (A)' AND i.number = 2), NULL, 'cash')
$q$, 'abra o caixa', 'parcela não é recebida com caixa fechado');

SELECT pg_temp.expect_error($q$
  SELECT public.cancel_installment_plan((SELECT id FROM public.installment_plans WHERE customer_name = 'Maria (A)'), 'teste')
$q$, 'apenas owner ou admin', 'operador não cancela crediário');

-- ------------------------------------------------------------
-- 4. Leitor (viewer) só lê
-- ------------------------------------------------------------
SELECT pg_temp.act_as('aaaaaaaa-0000-0000-0000-000000000003');

DO $$ BEGIN
  IF (SELECT count(*) FROM public.service_orders) <> 2 THEN RAISE EXCEPTION 'FALHA: leitor não vê OS'; END IF;
  RAISE NOTICE 'OK: leitor vê as OS da própria ótica';
END $$;

SELECT pg_temp.expect_error($q$
  INSERT INTO public.prescriptions (organization_id, customer_id, exam_date)
  VALUES ('11111111-1111-1111-1111-111111111111', 'cccccccc-0000-0000-0000-00000000000a', '2026-12-01')
$q$, 'row-level security', 'leitor não grava receita');
SELECT pg_temp.expect_error($q$ SELECT public.open_cash_session(0) $q$, 'sem permissão', 'leitor não abre caixa');
SELECT pg_temp.expect_error($q$
  SELECT public.create_service_order(jsonb_build_object('customer_id', 'cccccccc-0000-0000-0000-00000000000a'))
$q$, 'sem permissão', 'leitor não cria OS');

-- ------------------------------------------------------------
-- 5. Dona A cancela crediário
-- ------------------------------------------------------------
SELECT pg_temp.act_as('aaaaaaaa-0000-0000-0000-000000000001');

DO $$
DECLARE p public.installment_plans; n_open INT; n_paid INT; n_cancel INT;
BEGIN
  p := public.cancel_installment_plan((SELECT id FROM public.installment_plans WHERE customer_name = 'Maria (A)'), 'devolução');
  SELECT count(*) FILTER (WHERE status = 'open'), count(*) FILTER (WHERE status = 'paid'), count(*) FILTER (WHERE status = 'cancelled')
    INTO n_open, n_paid, n_cancel FROM public.installments WHERE plan_id = p.id;
  IF p.status <> 'cancelled' OR n_open <> 0 OR n_paid <> 1 OR n_cancel <> 2 THEN
    RAISE EXCEPTION 'FALHA: cancelamento (open=% paid=% cancel=%)', n_open, n_paid, n_cancel;
  END IF;
  RAISE NOTICE 'OK: cancelamento mantém parcela paga e cancela as abertas';
END $$;

SELECT pg_temp.expect_error($q$
  INSERT INTO public.fiscal_documents (organization_id, kind) VALUES ('11111111-1111-1111-1111-111111111111', 'nfce')
$q$, 'permission denied', 'app não grava nota fiscal (estrutura só leitura)');

-- ------------------------------------------------------------
-- 6. Ótica B não vê nem mexe em nada da A
-- ------------------------------------------------------------
SELECT pg_temp.act_as('bbbbbbbb-0000-0000-0000-000000000001');

DO $$
DECLARE n INT;
BEGIN
  SELECT (SELECT count(*) FROM public.prescriptions) + (SELECT count(*) FROM public.service_orders)
       + (SELECT count(*) FROM public.service_order_events) + (SELECT count(*) FROM public.labs)
       + (SELECT count(*) FROM public.cash_sessions) + (SELECT count(*) FROM public.cash_movements)
       + (SELECT count(*) FROM public.installment_plans) + (SELECT count(*) FROM public.installments)
    INTO n;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHA: ótica B enxerga % linhas da A', n; END IF;
  RAISE NOTICE 'OK: ótica B não enxerga dados da A';
END $$;

-- B não alcança a OS da A nem pelo id
SET LOCAL ROLE postgres;
CREATE TEMP TABLE a_ids AS
  SELECT (SELECT id FROM public.service_orders WHERE organization_id = '11111111-1111-1111-1111-111111111111' AND number = 2) AS os_id,
         (SELECT id FROM public.installments WHERE organization_id = '11111111-1111-1111-1111-111111111111' LIMIT 1) AS inst_id;
GRANT SELECT ON a_ids TO authenticated;
SET LOCAL ROLE authenticated;

SELECT pg_temp.expect_error($q$ SELECT public.set_service_order_status((SELECT os_id FROM a_ids), 'ready', '') $q$,
  'fora da organização', 'ótica B não muda OS da A');
SELECT pg_temp.expect_error($q$ SELECT public.pay_installment((SELECT inst_id FROM a_ids), 1, 'cash') $q$,
  'fora da organização', 'ótica B não recebe parcela da A');

DO $$
DECLARE o public.service_orders;
BEGIN
  o := public.create_service_order(jsonb_build_object('customer_id', 'cccccccc-0000-0000-0000-00000000000b'));
  IF o.number <> 1 THEN RAISE EXCEPTION 'FALHA: numeração da B deveria começar em 1 (veio %)', o.number; END IF;
  RAISE NOTICE 'OK: numeração de OS é separada por ótica';
END $$;

RESET ROLE;
ROLLBACK;
