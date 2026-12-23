-- Desfaz a migration 008 (núcleo de ótica).
-- ATENÇÃO: apaga receitas, OS, caixa e crediário. Faça backup antes.
BEGIN;
DROP FUNCTION IF EXISTS public.cancel_installment_plan(UUID, TEXT);
DROP FUNCTION IF EXISTS public.pay_installment(UUID, NUMERIC, TEXT);
DROP FUNCTION IF EXISTS public.create_installment_plan(JSONB);
DROP FUNCTION IF EXISTS public.close_cash_session(NUMERIC, TEXT);
DROP FUNCTION IF EXISTS public.add_cash_movement(TEXT, NUMERIC, TEXT, TEXT, TEXT, UUID);
DROP FUNCTION IF EXISTS public.record_cash_movement(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, UUID);
DROP FUNCTION IF EXISTS public.open_cash_session(NUMERIC, TEXT);
DROP FUNCTION IF EXISTS public.cash_session_expected_cash(UUID);
DROP FUNCTION IF EXISTS public.set_service_order_status(UUID, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.service_order_transition_allowed(TEXT, TEXT);
DROP FUNCTION IF EXISTS public.create_service_order(JSONB);
DROP TABLE IF EXISTS public.fiscal_documents;
DROP TABLE IF EXISTS public.installments;
DROP TABLE IF EXISTS public.installment_plans;
DROP TABLE IF EXISTS public.cash_movements;
DROP TABLE IF EXISTS public.cash_sessions;
DROP TABLE IF EXISTS public.service_order_events;
DROP TABLE IF EXISTS public.service_orders;
DROP TABLE IF EXISTS public.labs;
DROP TABLE IF EXISTS public.prescriptions;
DROP FUNCTION IF EXISTS public.enforce_service_order_refs();
DROP FUNCTION IF EXISTS public.enforce_prescription_refs();
DROP FUNCTION IF EXISTS public.assert_same_org(TEXT, UUID, UUID);
COMMIT;
