-- ============================================================
-- Ótica360 — Testes da migration 010 (proteção do owner)
-- Local (run_local.sh) ou HOMOLOGAÇÃO. NUNCA em produção.
-- Tudo termina em ROLLBACK.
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

INSERT INTO public.organizations (id, name) VALUES
  ('a1111111-1111-1111-1111-111111111111', 'Ótica 010');

INSERT INTO auth.users (id, aud, role, email) VALUES
  ('a1000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'owner-10@test.local'),
  ('a1000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'socio-10@test.local'),
  ('a1000000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'admin-10@test.local'),
  ('a1000000-0000-0000-0000-000000000004', 'authenticated', 'authenticated', 'op-10@test.local'),
  ('a1000000-0000-0000-0000-000000000005', 'authenticated', 'authenticated', 'livre-10@test.local'),
  ('a1000000-0000-0000-0000-000000000006', 'authenticated', 'authenticated', 'novo-10@test.local');

INSERT INTO public.profiles (id, organization_id, name, email, role) VALUES
  ('a1000000-0000-0000-0000-000000000001', 'a1111111-1111-1111-1111-111111111111', 'Dona', 'owner-10@test.local', 'owner'),
  ('a1000000-0000-0000-0000-000000000003', 'a1111111-1111-1111-1111-111111111111', 'Admin', 'admin-10@test.local', 'admin'),
  ('a1000000-0000-0000-0000-000000000004', 'a1111111-1111-1111-1111-111111111111', 'Operador', 'op-10@test.local', 'operator');

SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('a1000000-0000-0000-0000-000000000003');

SELECT pg_temp.expect_error($q$
  UPDATE public.profiles SET active = false WHERE id = 'a1000000-0000-0000-0000-000000000001'
$q$, 'apenas um owner', 'admin não desativa o owner');

SELECT pg_temp.expect_error($q$
  UPDATE public.profiles SET id = 'a1000000-0000-0000-0000-000000000005'
   WHERE id = 'a1000000-0000-0000-0000-000000000001'
$q$, 'imutável', 'admin não troca o id do owner');

UPDATE public.profiles SET active = false WHERE id = 'a1000000-0000-0000-0000-000000000004';
SELECT pg_temp.ok(
  (SELECT NOT active FROM public.profiles WHERE id = 'a1000000-0000-0000-0000-000000000004'),
  'admin continua desativando operador');

SELECT pg_temp.expect_error($q$
  INSERT INTO public.profiles (id, organization_id, name, email, role) VALUES
    ('a1000000-0000-0000-0000-000000000005', 'a1111111-1111-1111-1111-111111111111', 'X', 'livre-10@test.local', 'owner')
$q$, 'apenas um owner pode criar', 'admin não cria perfil owner');

INSERT INTO public.profiles (id, organization_id, name, email, role) VALUES
  ('a1000000-0000-0000-0000-000000000005', 'a1111111-1111-1111-1111-111111111111', 'Novo op', 'livre-10@test.local', 'operator');
SELECT pg_temp.ok(
  (SELECT role = 'operator' FROM public.profiles WHERE id = 'a1000000-0000-0000-0000-000000000005'),
  'admin cria operator normalmente');

SELECT pg_temp.act_as('a1000000-0000-0000-0000-000000000001');
SELECT pg_temp.expect_error($q$
  UPDATE public.profiles SET active = false WHERE id = 'a1000000-0000-0000-0000-000000000001'
$q$, 'sem owner ativo', 'único owner não se desativa');

INSERT INTO public.profiles (id, organization_id, name, email, role) VALUES
  ('a1000000-0000-0000-0000-000000000006', 'a1111111-1111-1111-1111-111111111111', 'Novo dono', 'novo-10@test.local', 'owner');
SELECT pg_temp.ok(
  (SELECT role = 'owner' FROM public.profiles WHERE id = 'a1000000-0000-0000-0000-000000000006'),
  'owner cria outro owner');
-- volta a um único owner para os casos seguintes
UPDATE public.profiles SET active = false WHERE id = 'a1000000-0000-0000-0000-000000000006';

RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);

SELECT pg_temp.expect_error($q$
  UPDATE public.profiles SET active = false WHERE id = 'a1000000-0000-0000-0000-000000000001'
$q$, 'sem owner ativo', 'SQL Editor não desativa o último owner');
SELECT pg_temp.expect_error($q$
  DELETE FROM public.profiles WHERE id = 'a1000000-0000-0000-0000-000000000001'
$q$, 'sem owner ativo', 'perfil do último owner não é excluído');
SELECT pg_temp.expect_error($q$
  DELETE FROM auth.users WHERE id = 'a1000000-0000-0000-0000-000000000001'
$q$, 'sem owner ativo|foreign key', 'excluir o usuário do último owner é recusado');

INSERT INTO public.profiles (id, organization_id, name, email, role) VALUES
  ('a1000000-0000-0000-0000-000000000002', 'a1111111-1111-1111-1111-111111111111', 'Sócio', 'socio-10@test.local', 'owner');

SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('a1000000-0000-0000-0000-000000000001');
UPDATE public.profiles SET active = false WHERE id = 'a1000000-0000-0000-0000-000000000002';
SELECT pg_temp.ok(
  (SELECT NOT active FROM public.profiles WHERE id = 'a1000000-0000-0000-0000-000000000002'),
  'owner desativa outro owner quando sobra um ativo');

SELECT pg_temp.act_as('a1000000-0000-0000-0000-000000000003');
SELECT pg_temp.expect_error($q$
  UPDATE public.profiles SET active = true WHERE id = 'a1000000-0000-0000-0000-000000000002'
$q$, 'apenas um owner', 'admin não reativa owner');

RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
DELETE FROM public.organizations WHERE id = 'a1111111-1111-1111-1111-111111111111';
SELECT pg_temp.ok(
  NOT EXISTS (SELECT 1 FROM public.profiles WHERE organization_id = 'a1111111-1111-1111-1111-111111111111'),
  'excluir a organização continua funcionando');

ROLLBACK;
