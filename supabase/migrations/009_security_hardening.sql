-- ============================================================
-- Ótica360 — Migration 009: correções de segurança pré-piloto
-- PROPOSTA — não aplicar na nuvem sem revisão e aprovação.
--
--  1. Usuário com profiles.active = false perde acesso também pela API.
--  2. Onboarding lê organização e papel só de raw_app_meta_data
--     (definido por admin/service_role), nunca de raw_user_meta_data.
--  3. Receita: viewer deixa de ler; escrita gera audit_logs sem
--     valores de saúde.
--
-- Depende de 001–008.
-- Desfazer: supabase/rollback/009_security_hardening_down.sql
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 1. Inativo não tem organização nem papel
-- Toda policy e RPC decide acesso por estas duas funções
-- (is_org_admin/is_org_owner derivam de current_user_role).
-- CREATE OR REPLACE preserva os grants da 002.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.current_org_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT organization_id FROM public.profiles WHERE id = auth.uid() AND active = true;
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() AND active = true;
$$;

-- ------------------------------------------------------------
-- 2. Onboarding só por app_metadata
--
-- A Admin API do Supabase Auth insere o usuário e só DEPOIS grava o
-- app_metadata do chamador (UPDATE na mesma transação). Por isso o
-- trigger também dispara no UPDATE de raw_app_meta_data.
--
-- Nunca altera um profile existente. No UPDATE só age quando
-- organization_id ou role mudam, para que outra escrita no
-- app_metadata (ex.: vínculo de provedor) não recrie um profile
-- removido de propósito.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_text TEXT := NEW.raw_app_meta_data->>'organization_id';
  v_org UUID;
  v_role TEXT := COALESCE(NEW.raw_app_meta_data->>'role', 'operator');
BEGIN
  IF TG_OP = 'UPDATE'
     AND (OLD.raw_app_meta_data->>'organization_id') IS NOT DISTINCT FROM v_org_text
     AND (OLD.raw_app_meta_data->>'role') IS NOT DISTINCT FROM (NEW.raw_app_meta_data->>'role') THEN
    RETURN NEW;
  END IF;

  -- Sem organização válida: sem profile (acesso negado), sem abortar o Auth.
  IF v_org_text IS NULL
     OR v_org_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR NEW.email IS NULL THEN
    RETURN NEW;
  END IF;
  v_org := v_org_text::UUID;
  IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = v_org) THEN
    RETURN NEW;
  END IF;

  IF v_role NOT IN ('owner', 'admin', 'operator', 'viewer') THEN
    v_role := 'operator';
  END IF;
  -- Nunca criar owner a partir de metadados: o máximo é admin.
  IF v_role = 'owner' THEN
    v_role := 'admin';
  END IF;

  INSERT INTO public.profiles (id, organization_id, name, email, role)
  VALUES (
    NEW.id,
    v_org,
    COALESCE(NULLIF(NEW.raw_user_meta_data->>'name', ''), split_part(NEW.email, '@', 1)),
    NEW.email,
    v_role
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_on_auth_user_created ON auth.users;
CREATE TRIGGER trigger_on_auth_user_created
  AFTER INSERT OR UPDATE OF raw_app_meta_data ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ------------------------------------------------------------
-- 3. Receitas: leitura restrita e trilha de escrita
-- ------------------------------------------------------------

DROP POLICY IF EXISTS prescriptions_select ON public.prescriptions;
CREATE POLICY prescriptions_select ON public.prescriptions FOR SELECT TO authenticated
  USING (organization_id = public.current_org_id() AND public.current_user_role() IN ('owner', 'admin', 'operator'));

-- details nunca recebe valores: no máximo os NOMES dos campos alterados.
CREATE OR REPLACE FUNCTION public.audit_prescription_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.prescriptions;
  v_details JSONB := '{}'::jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_row := OLD;
  ELSE
    v_row := NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    SELECT jsonb_build_object('fields', COALESCE(jsonb_agg(n.key ORDER BY n.key), '[]'::jsonb))
      INTO v_details
      FROM jsonb_each(to_jsonb(NEW)) AS n
     WHERE n.key <> 'updated_at'
       AND n.value IS DISTINCT FROM (to_jsonb(OLD) -> n.key);
  END IF;

  -- Na exclusão em cascata da própria organização não há onde registrar.
  IF EXISTS (SELECT 1 FROM public.organizations WHERE id = v_row.organization_id) THEN
    INSERT INTO public.audit_logs (organization_id, user_id, action, entity, entity_id, details)
    VALUES (
      v_row.organization_id,
      (SELECT id FROM public.profiles WHERE id = auth.uid()),
      CASE TG_OP WHEN 'INSERT' THEN 'CREATE' ELSE TG_OP END,
      'prescription',
      v_row.id,
      v_details
    );
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.audit_prescription_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trigger_prescriptions_audit ON public.prescriptions;
CREATE TRIGGER trigger_prescriptions_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.prescriptions
  FOR EACH ROW EXECUTE FUNCTION public.audit_prescription_change();

COMMIT;
