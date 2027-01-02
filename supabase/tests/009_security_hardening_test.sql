-- ============================================================
-- Ótica360 — Testes da migration 009 (correções de segurança)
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

CREATE FUNCTION pg_temp.ok(p_cond BOOLEAN, p_label TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN
    RAISE EXCEPTION 'FALHA: %', p_label;
  END IF;
  RAISE NOTICE 'OK: %', p_label;
END;
$$;

CREATE FUNCTION pg_temp.act_as(p_user UUID) RETURNS VOID LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

-- ------------------------------------------------------------
-- Cenário
-- ------------------------------------------------------------
INSERT INTO public.organizations (id, name) VALUES
  ('91111111-1111-1111-1111-111111111111', 'Ótica 009');

INSERT INTO auth.users (id, aud, role, email) VALUES
  ('9a000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'owner-9@test.local'),
  ('9a000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'op-9@test.local'),
  ('9a000000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'viewer-9@test.local'),
  ('9a000000-0000-0000-0000-000000000004', 'authenticated', 'authenticated', 'off-9@test.local');

INSERT INTO public.profiles (id, organization_id, name, email, role, active) VALUES
  ('9a000000-0000-0000-0000-000000000001', '91111111-1111-1111-1111-111111111111', 'Dona', 'owner-9@test.local', 'owner', true),
  ('9a000000-0000-0000-0000-000000000002', '91111111-1111-1111-1111-111111111111', 'Operador', 'op-9@test.local', 'operator', true),
  ('9a000000-0000-0000-0000-000000000003', '91111111-1111-1111-1111-111111111111', 'Leitor', 'viewer-9@test.local', 'viewer', true),
  ('9a000000-0000-0000-0000-000000000004', '91111111-1111-1111-1111-111111111111', 'Desligado', 'off-9@test.local', 'admin', false);

INSERT INTO public.customers (id, organization_id, name, phone) VALUES
  ('9c000000-0000-0000-0000-000000000001', '91111111-1111-1111-1111-111111111111', 'Paciente Sigiloso', '81000000009');

SET LOCAL ROLE authenticated;

-- ------------------------------------------------------------
-- d) Escrita de receita gera audit_logs sem dado de saúde
-- ------------------------------------------------------------
SELECT pg_temp.act_as('9a000000-0000-0000-0000-000000000002');

INSERT INTO public.prescriptions (id, organization_id, customer_id, prescriber_name, exam_date, od_sphere, notes)
VALUES ('9e000000-0000-0000-0000-000000000001', '91111111-1111-1111-1111-111111111111',
  '9c000000-0000-0000-0000-000000000001', 'Dr. Reservado', '2026-12-01', -2.25, 'ceratocone');

UPDATE public.prescriptions SET od_sphere = -2.50, notes = 'estrabismo'
 WHERE id = '9e000000-0000-0000-0000-000000000001';

-- c) operador lê
SELECT pg_temp.ok((SELECT count(*) FROM public.prescriptions) = 1, 'operador lê a receita');
SELECT pg_temp.ok((SELECT count(*) FROM public.customers) = 1, 'usuário ativo lê clientes');

-- c) viewer não lê, mas segue lendo o restante
SELECT pg_temp.act_as('9a000000-0000-0000-0000-000000000003');
SELECT pg_temp.ok((SELECT count(*) FROM public.prescriptions) = 0, 'viewer não lê receitas');
SELECT pg_temp.ok((SELECT count(*) FROM public.customers) = 1, 'viewer continua lendo clientes');

-- ------------------------------------------------------------
-- a) Usuário inativo (era admin) não lê nem grava
-- ------------------------------------------------------------
SELECT pg_temp.act_as('9a000000-0000-0000-0000-000000000004');
SELECT pg_temp.ok(public.current_org_id() IS NULL, 'inativo: current_org_id() é NULL');
SELECT pg_temp.ok(public.current_user_role() IS NULL, 'inativo: current_user_role() é NULL');
SELECT pg_temp.ok(NOT public.is_org_admin(), 'inativo: não é admin');
SELECT pg_temp.ok((SELECT count(*) FROM public.customers) = 0, 'inativo não lê clientes');
SELECT pg_temp.ok((SELECT count(*) FROM public.prescriptions) = 0, 'inativo não lê receitas');
SELECT pg_temp.ok((SELECT count(*) FROM public.profiles) = 0, 'inativo não vê perfis');
SELECT pg_temp.ok((SELECT count(*) FROM public.audit_logs) = 0, 'inativo não vê auditoria');

SELECT pg_temp.expect_error($q$
  INSERT INTO public.customers (organization_id, name, phone)
  VALUES ('91111111-1111-1111-1111-111111111111', 'X', '81')
$q$, 'row-level security', 'inativo não grava cliente');

SELECT pg_temp.expect_error(q, 'sem organização', 'inativo negado na RPC: ' || split_part(q, '(', 1))
  FROM unnest(ARRAY[
    $q$SELECT public.create_sale_with_items(NULL, '', CURRENT_DATE, 0, '', '', '', '', '[]'::jsonb)$q$,
    $q$SELECT public.create_quote_with_items(NULL, NULL, '', 0, '', CURRENT_DATE, '', '[]'::jsonb)$q$,
    $q$SELECT public.create_product_with_stock('{}'::jsonb, 0)$q$,
    $q$SELECT public.apply_stock_movement(NULL, 'in', 1, '', CURRENT_DATE)$q$,
    $q$SELECT public.cancel_sale_with_stock(NULL)$q$,
    $q$SELECT public.set_sale_status(NULL, 'completed')$q$,
    $q$SELECT public.import_legacy_chunk('customers', '[]'::jsonb)$q$,
    $q$SELECT public.create_service_order('{}'::jsonb)$q$,
    $q$SELECT public.set_service_order_status(NULL, 'ready', '')$q$,
    $q$SELECT public.open_cash_session(0, '')$q$,
    $q$SELECT public.add_cash_movement('deposit', 1, 'cash')$q$,
    $q$SELECT public.close_cash_session(0, '')$q$,
    $q$SELECT public.create_installment_plan('{}'::jsonb)$q$,
    $q$SELECT public.pay_installment(NULL)$q$,
    $q$SELECT public.cancel_installment_plan(NULL, 'x')$q$
  ]) AS q;

SELECT pg_temp.expect_error($q$
  SELECT public.log_audit('91111111-1111-1111-1111-111111111111', 'X', 'x', NULL)
$q$, 'divergente', 'inativo não grava em log_audit');

-- admin+ ativo continua vendo o membro inativo
SELECT pg_temp.act_as('9a000000-0000-0000-0000-000000000001');
SELECT pg_temp.ok(
  EXISTS (SELECT 1 FROM public.profiles WHERE id = '9a000000-0000-0000-0000-000000000004' AND NOT active),
  'owner ativo vê o membro inativo');

DELETE FROM public.prescriptions WHERE id = '9e000000-0000-0000-0000-000000000001';

SELECT pg_temp.ok(
  (SELECT array_agg(action ORDER BY action) FROM public.audit_logs WHERE entity = 'prescription')
    = ARRAY['CREATE', 'DELETE', 'UPDATE'],
  'inserir, editar e excluir receita geram audit_logs');
SELECT pg_temp.ok(
  (SELECT bool_and(entity_id = '9e000000-0000-0000-0000-000000000001' AND user_id IS NOT NULL)
     FROM public.audit_logs WHERE entity = 'prescription'),
  'auditoria guarda usuário e id da receita');
SELECT pg_temp.ok(
  (SELECT details FROM public.audit_logs WHERE entity = 'prescription' AND action = 'UPDATE')
    = '{"fields": ["notes", "od_sphere"]}'::jsonb,
  'edição registra só os nomes dos campos');
SELECT pg_temp.ok(
  NOT EXISTS (SELECT 1 FROM public.audit_logs WHERE entity = 'prescription'
     AND details::text ~* '2\.25|2\.50|ceratocone|estrabismo|Reservado|Sigiloso|2026-12-01'),
  'nenhum valor de saúde nem nome nos detalhes');

-- ------------------------------------------------------------
-- b) Onboarding só por app_metadata (como service_role/dono)
-- ------------------------------------------------------------
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);

INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data) VALUES
  ('9b000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'intruso@test.local',
   '{"organization_id": "91111111-1111-1111-1111-111111111111", "role": "admin"}');
SELECT pg_temp.ok(
  NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = '9b000000-0000-0000-0000-000000000001'),
  'organização/papel só em user_metadata NÃO criam profile');

INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data, raw_app_meta_data) VALUES
  ('9b000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'convite@test.local',
   '{"name": "Convidada", "role": "viewer"}',
   '{"organization_id": "91111111-1111-1111-1111-111111111111", "role": "owner"}');
SELECT pg_temp.ok(
  (SELECT role = 'admin' AND name = 'Convidada' FROM public.profiles WHERE id = '9b000000-0000-0000-0000-000000000002'),
  'app_metadata cria profile; owner vira admin; nome vem do user_metadata');

-- Fluxo real da Admin API: INSERT e depois UPDATE do app_metadata.
INSERT INTO auth.users (id, aud, role, email, raw_app_meta_data) VALUES
  ('9b000000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'api@test.local', '{"provider": "email"}');
UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data
    || '{"organization_id": "91111111-1111-1111-1111-111111111111", "role": "chefe"}'
 WHERE id = '9b000000-0000-0000-0000-000000000003';
SELECT pg_temp.ok(
  (SELECT role = 'operator' AND name = 'api' FROM public.profiles WHERE id = '9b000000-0000-0000-0000-000000000003'),
  'app_metadata gravado após o insert cria profile; papel inválido vira operator');

UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data || '{"role": "admin"}'
 WHERE id = '9b000000-0000-0000-0000-000000000003';
SELECT pg_temp.ok(
  (SELECT role = 'operator' FROM public.profiles WHERE id = '9b000000-0000-0000-0000-000000000003'),
  'mudar app_metadata não altera profile existente');

DELETE FROM public.profiles WHERE id = '9b000000-0000-0000-0000-000000000003';
UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data || '{"providers": ["email", "google"]}'
 WHERE id = '9b000000-0000-0000-0000-000000000003';
SELECT pg_temp.ok(
  NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = '9b000000-0000-0000-0000-000000000003'),
  'outra escrita no app_metadata não recria profile removido');

INSERT INTO auth.users (id, aud, role, email, raw_app_meta_data) VALUES
  ('9b000000-0000-0000-0000-000000000004', 'authenticated', 'authenticated', 'lixo@test.local',
   '{"organization_id": "nao-e-uuid"}'),
  ('9b000000-0000-0000-0000-000000000005', 'authenticated', 'authenticated', 'fantasma@test.local',
   '{"organization_id": "99999999-9999-9999-9999-999999999999"}');
SELECT pg_temp.ok(
  (SELECT count(*) FROM auth.users WHERE id IN ('9b000000-0000-0000-0000-000000000004', '9b000000-0000-0000-0000-000000000005')) = 2
  AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id IN ('9b000000-0000-0000-0000-000000000004', '9b000000-0000-0000-0000-000000000005')),
  'organização inválida ou inexistente: usuário criado, sem profile');

-- A auditoria não pode impedir a exclusão em cascata da organização.
INSERT INTO public.prescriptions (organization_id, customer_id, exam_date)
VALUES ('91111111-1111-1111-1111-111111111111', '9c000000-0000-0000-0000-000000000001', '2026-12-01');
DELETE FROM public.organizations WHERE id = '91111111-1111-1111-1111-111111111111';
SELECT pg_temp.ok((SELECT count(*) FROM public.prescriptions WHERE organization_id = '91111111-1111-1111-1111-111111111111') = 0,
  'excluir a organização com receitas continua funcionando');

ROLLBACK;
