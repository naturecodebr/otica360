-- Desfaz a migration 010 (proteção do owner).
-- ATENÇÃO: ESTE ROLLBACK REABRE AS BRECHAS: um admin volta a poder
-- criar perfis owner, desativar o owner ou trocar o id do perfil dele,
-- e a organização pode ficar sem nenhum owner ativo.
BEGIN;
DROP TRIGGER IF EXISTS trigger_profiles_protect_owner ON public.profiles;
DROP FUNCTION IF EXISTS public.protect_owner_profile();
COMMIT;
