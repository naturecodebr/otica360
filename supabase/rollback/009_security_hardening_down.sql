-- Desfaz a migration 009 (correções de segurança pré-piloto).
-- ATENÇÃO: ESTE ROLLBACK REABRE AS BRECHAS:
--   * usuário desativado volta a ler e gravar pela API;
--   * quem se cadastra volta a escolher organização e papel pelo
--     user_metadata (mantenha o cadastro público DESLIGADO);
--   * qualquer membro, inclusive viewer, volta a ler receitas, e a
--     escrita deixa de ser auditada.
-- Os registros já gravados em audit_logs são mantidos.
-- Rode antes do rollback da 008, se for desfazer as duas.
BEGIN;

DROP TRIGGER IF EXISTS trigger_prescriptions_audit ON public.prescriptions;
DROP FUNCTION IF EXISTS public.audit_prescription_change();

DROP POLICY IF EXISTS prescriptions_select ON public.prescriptions;
CREATE POLICY prescriptions_select ON public.prescriptions FOR SELECT TO authenticated
  USING (organization_id = public.current_org_id());

-- 002
CREATE OR REPLACE FUNCTION public.current_org_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT organization_id FROM public.profiles WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid();
$$;

-- 006
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org UUID := NULLIF(current_setting('request.jwt.claim.organization_id', true), '')::UUID;
  v_meta_org UUID := NULLIF((NEW.raw_user_meta_data->>'organization_id'), '')::UUID;
  v_role TEXT := COALESCE(NEW.raw_user_meta_data->>'role', 'operator');
BEGIN
  IF v_meta_org IS NULL THEN
    v_meta_org := v_org;
  END IF;
  IF v_meta_org IS NULL THEN
    RETURN NEW;
  END IF;
  IF v_role NOT IN ('owner', 'admin', 'operator', 'viewer') THEN
    v_role := 'operator';
  END IF;
  IF v_role = 'owner' THEN
    v_role := 'admin';
  END IF;
  INSERT INTO public.profiles (id, organization_id, name, email, role)
  VALUES (
    NEW.id,
    v_meta_org,
    COALESCE(NEW.raw_user_meta_data->>'name', split_part(NEW.email, '@', 1)),
    NEW.email,
    v_role
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_on_auth_user_created ON auth.users;
CREATE TRIGGER trigger_on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

COMMIT;
