-- ============================================================
-- Ótica360 — Migration 010: proteger o perfil do owner
-- PROPOSTA — não aplicar na nuvem sem revisão e aprovação.
--
--  1. Só um owner altera profiles.active de um owner.
--  2. A organização nunca fica sem owner ativo (vale também para o
--     SQL Editor e o service_role).
--  3. profiles.id é imutável: trocá-lo tiraria o acesso do dono.
--  4. Só um owner cria perfil com papel owner. O primeiro owner de uma
--     ótica continua sendo criado pelo SQL Editor ou service_role.
--
-- Depende de 002 (is_org_owner) e 009.
-- Desfazer: supabase/rollback/010_protect_owner_down.sql
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.protect_owner_profile()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.role = 'owner' AND auth.uid() IS NOT NULL AND NOT public.is_org_owner() THEN
      RAISE EXCEPTION 'apenas um owner pode criar outro owner';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id THEN
      RAISE EXCEPTION 'id de profile é imutável';
    END IF;
    -- auth.uid() nulo = SQL Editor ou service_role.
    IF NEW.active IS DISTINCT FROM OLD.active AND OLD.role = 'owner'
       AND auth.uid() IS NOT NULL AND NOT public.is_org_owner() THEN
      RAISE EXCEPTION 'apenas um owner pode ativar ou desativar um owner';
    END IF;
  END IF;

  -- Daqui em diante: só interessa quando um owner ativo deixa de ser.
  IF OLD.role = 'owner' AND OLD.active
     AND (TG_OP = 'DELETE' OR NEW.role <> 'owner' OR NOT NEW.active) THEN
    -- Serializa por organização: dois owners não se desativam ao mesmo tempo.
    PERFORM pg_advisory_xact_lock(hashtextextended('org-owner:' || OLD.organization_id::TEXT, 0));
    -- Na exclusão da própria organização (cascata) não há o que proteger.
    IF EXISTS (SELECT 1 FROM public.organizations WHERE id = OLD.organization_id)
       AND NOT EXISTS (
         SELECT 1 FROM public.profiles
          WHERE organization_id = OLD.organization_id
            AND id <> OLD.id AND role = 'owner' AND active
       ) THEN
      RAISE EXCEPTION 'a organização não pode ficar sem owner ativo';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_owner_profile() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trigger_profiles_protect_owner ON public.profiles;
CREATE TRIGGER trigger_profiles_protect_owner
  BEFORE INSERT OR UPDATE OR DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_owner_profile();

COMMIT;
