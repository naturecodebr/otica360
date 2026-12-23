-- ============================================================
-- Ótica360 — Migration 008: núcleo de ótica
-- PROPOSTA — não aplicar na nuvem sem revisão e aprovação.
--
-- Adiciona:
--  1. prescriptions       receita do cliente (OD/OE). DADO DE SAÚDE (LGPD art. 11).
--  2. labs                laboratórios parceiros.
--  3. service_orders      ordem de serviço (OS) com status de laboratório,
--     service_order_events histórico de cada mudança de status.
--  4. cash_sessions       caixa (abertura/fechamento por organização),
--     cash_movements      entradas e saídas do caixa.
--  5. installment_plans   crediário (carnê da loja),
--     installments        parcelas.
--  6. fiscal_documents    ESTRUTURA para nota fiscal futura. Nenhum emissor
--                         está integrado; o app só lê esta tabela.
--
-- Regras:
--  - Isolamento por organização em toda tabela (RLS + current_org_id()).
--  - Papéis: viewer lê; operator cria/edita; admin+ exclui/cancela crediário.
--  - Dinheiro (caixa, crediário) e status de OS só mudam por RPC
--    SECURITY DEFINER; escrita direta fechada por grants.
--  - Todo recebimento (entrada do crediário, parcela) exige caixa aberto.
--  - Sem juros/multa no crediário nesta versão.
--
-- Depende de 002 (current_org_id, current_user_role, is_org_admin,
-- update_updated_at) e 001 (customers, sales, audit_logs).
-- Desfazer: supabase/rollback/008_optical_core_down.sql
-- ============================================================

-- ------------------------------------------------------------
-- 0. Auxiliar: garante que uma referência pertence à organização
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.assert_same_org(p_table TEXT, p_id UUID, p_org UUID)
RETURNS VOID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ok BOOLEAN;
BEGIN
  IF p_id IS NULL THEN
    RETURN;
  END IF;
  IF p_table NOT IN ('customers', 'prescriptions', 'labs', 'sales', 'service_orders') THEN
    RAISE EXCEPTION 'tabela não permitida: %', p_table;
  END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE id = $1 AND organization_id = $2)', p_table)
    INTO v_ok USING p_id, p_org;
  IF NOT v_ok THEN
    RAISE EXCEPTION 'referência fora da organização (%)', p_table USING ERRCODE = '42501';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.assert_same_org(TEXT, UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.assert_same_org(TEXT, UUID, UUID) FROM anon;
REVOKE ALL ON FUNCTION public.assert_same_org(TEXT, UUID, UUID) FROM authenticated;

-- ------------------------------------------------------------
-- 1. RECEITAS
-- Graus em passos de 0,25. Eixo exigido quando há cilindro.
-- ------------------------------------------------------------

CREATE TABLE public.prescriptions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  prescriber_name TEXT NOT NULL DEFAULT '',
  prescriber_registry TEXT NOT NULL DEFAULT '',
  exam_date DATE NOT NULL,
  valid_until DATE,
  lens_type TEXT CHECK (lens_type IN ('single_vision', 'bifocal', 'progressive', 'occupational', 'other')),
  od_sphere NUMERIC(5, 2),
  od_cylinder NUMERIC(5, 2),
  od_axis SMALLINT,
  od_addition NUMERIC(4, 2),
  od_dnp NUMERIC(4, 1),
  od_height NUMERIC(4, 1),
  oe_sphere NUMERIC(5, 2),
  oe_cylinder NUMERIC(5, 2),
  oe_axis SMALLINT,
  oe_addition NUMERIC(4, 2),
  oe_dnp NUMERIC(4, 1),
  oe_height NUMERIC(4, 1),
  notes TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT prescriptions_valid_after_exam CHECK (valid_until IS NULL OR valid_until >= exam_date),
  CONSTRAINT prescriptions_sphere_range CHECK (
    (od_sphere IS NULL OR (od_sphere BETWEEN -30 AND 30 AND od_sphere * 4 = TRUNC(od_sphere * 4)))
    AND (oe_sphere IS NULL OR (oe_sphere BETWEEN -30 AND 30 AND oe_sphere * 4 = TRUNC(oe_sphere * 4)))
  ),
  CONSTRAINT prescriptions_cylinder_range CHECK (
    (od_cylinder IS NULL OR (od_cylinder BETWEEN -10 AND 10 AND od_cylinder * 4 = TRUNC(od_cylinder * 4)))
    AND (oe_cylinder IS NULL OR (oe_cylinder BETWEEN -10 AND 10 AND oe_cylinder * 4 = TRUNC(oe_cylinder * 4)))
  ),
  CONSTRAINT prescriptions_axis_range CHECK (
    (od_axis IS NULL OR od_axis BETWEEN 0 AND 180)
    AND (oe_axis IS NULL OR oe_axis BETWEEN 0 AND 180)
  ),
  CONSTRAINT prescriptions_axis_with_cylinder CHECK (
    (od_cylinder IS NULL OR od_cylinder = 0 OR od_axis IS NOT NULL)
    AND (oe_cylinder IS NULL OR oe_cylinder = 0 OR oe_axis IS NOT NULL)
  ),
  CONSTRAINT prescriptions_addition_range CHECK (
    (od_addition IS NULL OR (od_addition BETWEEN 0.25 AND 4 AND od_addition * 4 = TRUNC(od_addition * 4)))
    AND (oe_addition IS NULL OR (oe_addition BETWEEN 0.25 AND 4 AND oe_addition * 4 = TRUNC(oe_addition * 4)))
  ),
  CONSTRAINT prescriptions_dnp_range CHECK (
    (od_dnp IS NULL OR od_dnp BETWEEN 20 AND 45)
    AND (oe_dnp IS NULL OR oe_dnp BETWEEN 20 AND 45)
  ),
  CONSTRAINT prescriptions_height_range CHECK (
    (od_height IS NULL OR od_height BETWEEN 8 AND 40)
    AND (oe_height IS NULL OR oe_height BETWEEN 8 AND 40)
  )
);

CREATE INDEX idx_prescriptions_org ON public.prescriptions(organization_id);
CREATE INDEX idx_prescriptions_customer ON public.prescriptions(customer_id, exam_date DESC);

-- ------------------------------------------------------------
-- 2. LABORATÓRIOS
-- ------------------------------------------------------------

CREATE TABLE public.labs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (BTRIM(name) <> ''),
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  default_lead_days INTEGER NOT NULL DEFAULT 7 CHECK (default_lead_days BETWEEN 0 AND 90),
  notes TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_labs_org ON public.labs(organization_id);

-- ------------------------------------------------------------
-- 3. ORDENS DE SERVIÇO
-- ------------------------------------------------------------

CREATE TABLE public.service_orders (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  number INTEGER NOT NULL CHECK (number > 0),
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  customer_name TEXT NOT NULL,
  prescription_id UUID REFERENCES public.prescriptions(id) ON DELETE SET NULL,
  lab_id UUID REFERENCES public.labs(id) ON DELETE SET NULL,
  sale_id UUID REFERENCES public.sales(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'sent_to_lab', 'in_production', 'received', 'ready', 'delivered', 'cancelled')),
  frame_description TEXT NOT NULL DEFAULT '',
  lens_description TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  total NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  promised_date DATE,
  sent_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ,
  ready_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  cancel_reason TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, number)
);

CREATE INDEX idx_service_orders_org_status ON public.service_orders(organization_id, status);
CREATE INDEX idx_service_orders_customer ON public.service_orders(customer_id);
CREATE INDEX idx_service_orders_promised ON public.service_orders(organization_id, promised_date);

CREATE TABLE public.service_order_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  service_order_id UUID NOT NULL REFERENCES public.service_orders(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_service_order_events_order ON public.service_order_events(service_order_id, created_at);

-- ------------------------------------------------------------
-- 4. CAIXA
-- Uma sessão aberta por organização.
-- ------------------------------------------------------------

CREATE TABLE public.cash_sessions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  opening_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (opening_amount >= 0),
  opened_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expected_cash NUMERIC(12, 2),
  counted_cash NUMERIC(12, 2) CHECK (counted_cash IS NULL OR counted_cash >= 0),
  difference NUMERIC(12, 2),
  closed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  closed_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT '',
  CONSTRAINT cash_sessions_closed_fields CHECK (
    status = 'open' OR (closed_at IS NOT NULL AND counted_cash IS NOT NULL AND expected_cash IS NOT NULL)
  )
);

CREATE UNIQUE INDEX uq_cash_sessions_one_open ON public.cash_sessions(organization_id) WHERE status = 'open';
CREATE INDEX idx_cash_sessions_org ON public.cash_sessions(organization_id, opened_at DESC);

CREATE TABLE public.cash_movements (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  session_id UUID NOT NULL REFERENCES public.cash_sessions(id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK (type IN ('sale_receipt', 'down_payment', 'installment_payment', 'deposit', 'withdrawal')),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'pix', 'credit', 'debit', 'other')),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  description TEXT NOT NULL DEFAULT '',
  reference_type TEXT,
  reference_id UUID,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT cash_movements_drawer_only_cash CHECK (type NOT IN ('deposit', 'withdrawal') OR payment_method = 'cash')
);

CREATE INDEX idx_cash_movements_session ON public.cash_movements(session_id, created_at);
CREATE INDEX idx_cash_movements_org ON public.cash_movements(organization_id, created_at);

-- ------------------------------------------------------------
-- 5. CREDIÁRIO
-- ------------------------------------------------------------

CREATE TABLE public.installment_plans (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  customer_name TEXT NOT NULL,
  sale_id UUID REFERENCES public.sales(id) ON DELETE SET NULL,
  service_order_id UUID REFERENCES public.service_orders(id) ON DELETE SET NULL,
  description TEXT NOT NULL DEFAULT '',
  total NUMERIC(12, 2) NOT NULL CHECK (total > 0),
  down_payment NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (down_payment >= 0),
  installment_count INTEGER NOT NULL CHECK (installment_count BETWEEN 1 AND 24),
  first_due_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paid', 'cancelled')),
  cancel_reason TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT installment_plans_down_below_total CHECK (down_payment < total)
);

CREATE INDEX idx_installment_plans_org ON public.installment_plans(organization_id, status);
CREATE INDEX idx_installment_plans_customer ON public.installment_plans(customer_id);

CREATE TABLE public.installments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  plan_id UUID NOT NULL REFERENCES public.installment_plans(id) ON DELETE CASCADE,
  number INTEGER NOT NULL CHECK (number > 0),
  due_date DATE NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'cancelled')),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (plan_id, number),
  CONSTRAINT installments_paid_not_above_amount CHECK (paid_amount <= amount)
);

CREATE INDEX idx_installments_org_due ON public.installments(organization_id, status, due_date);

-- ------------------------------------------------------------
-- 6. NOTA FISCAL (estrutura; sem emissor integrado)
-- Escrita reservada ao service_role (futura função de emissão).
-- ------------------------------------------------------------

CREATE TABLE public.fiscal_documents (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('nfce', 'nfe', 'nfse')),
  sale_id UUID REFERENCES public.sales(id) ON DELETE SET NULL,
  service_order_id UUID REFERENCES public.service_orders(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'authorized', 'rejected', 'cancelled')),
  provider TEXT NOT NULL DEFAULT '',
  access_key TEXT,
  number TEXT,
  series TEXT,
  error_message TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_fiscal_documents_org ON public.fiscal_documents(organization_id, status);

-- ------------------------------------------------------------
-- 7. updated_at
-- ------------------------------------------------------------

CREATE TRIGGER trigger_prescriptions_updated_at BEFORE UPDATE ON public.prescriptions FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trigger_labs_updated_at BEFORE UPDATE ON public.labs FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trigger_service_orders_updated_at BEFORE UPDATE ON public.service_orders FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trigger_installment_plans_updated_at BEFORE UPDATE ON public.installment_plans FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trigger_installments_updated_at BEFORE UPDATE ON public.installments FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trigger_fiscal_documents_updated_at BEFORE UPDATE ON public.fiscal_documents FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ------------------------------------------------------------
-- 8. Triggers de integridade entre organizações
-- (FK não impede apontar para registro de outra organização.)
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_prescription_refs()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    RAISE EXCEPTION 'organization_id da receita é imutável';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
    RAISE EXCEPTION 'cliente da receita é imutável';
  END IF;
  PERFORM public.assert_same_org('customers', NEW.customer_id, NEW.organization_id);
  RETURN NEW;
END;
$$;

CREATE TRIGGER trigger_prescriptions_refs
  BEFORE INSERT OR UPDATE ON public.prescriptions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_prescription_refs();

CREATE OR REPLACE FUNCTION public.enforce_service_order_refs()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR NEW.number IS DISTINCT FROM OLD.number
       OR NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
      RAISE EXCEPTION 'organização, número e cliente da OS são imutáveis';
    END IF;
    IF OLD.status IN ('delivered', 'cancelled') THEN
      RAISE EXCEPTION 'OS entregue ou cancelada não pode ser alterada';
    END IF;
  END IF;
  PERFORM public.assert_same_org('customers', NEW.customer_id, NEW.organization_id);
  PERFORM public.assert_same_org('labs', NEW.lab_id, NEW.organization_id);
  PERFORM public.assert_same_org('sales', NEW.sale_id, NEW.organization_id);
  IF NEW.prescription_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.prescriptions
       WHERE id = NEW.prescription_id
         AND organization_id = NEW.organization_id
         AND customer_id = NEW.customer_id
    ) THEN
      RAISE EXCEPTION 'receita não pertence a este cliente' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trigger_service_orders_refs
  BEFORE INSERT OR UPDATE ON public.service_orders
  FOR EACH ROW EXECUTE FUNCTION public.enforce_service_order_refs();

-- ------------------------------------------------------------
-- 9. RLS
-- ------------------------------------------------------------

ALTER TABLE public.prescriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.labs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_order_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installment_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_documents ENABLE ROW LEVEL SECURITY;

-- Receitas: CRUD por papel.
CREATE POLICY prescriptions_select ON public.prescriptions FOR SELECT TO authenticated
  USING (organization_id = public.current_org_id());
CREATE POLICY prescriptions_insert ON public.prescriptions FOR INSERT TO authenticated
  WITH CHECK (organization_id = public.current_org_id() AND public.current_user_role() IN ('owner', 'admin', 'operator'));
CREATE POLICY prescriptions_update ON public.prescriptions FOR UPDATE TO authenticated
  USING (organization_id = public.current_org_id() AND public.current_user_role() IN ('owner', 'admin', 'operator'))
  WITH CHECK (organization_id = public.current_org_id());
CREATE POLICY prescriptions_delete ON public.prescriptions FOR DELETE TO authenticated
  USING (organization_id = public.current_org_id() AND public.is_org_admin());

-- Laboratórios: CRUD por papel.
CREATE POLICY labs_select ON public.labs FOR SELECT TO authenticated
  USING (organization_id = public.current_org_id());
CREATE POLICY labs_insert ON public.labs FOR INSERT TO authenticated
  WITH CHECK (organization_id = public.current_org_id() AND public.current_user_role() IN ('owner', 'admin', 'operator'));
CREATE POLICY labs_update ON public.labs FOR UPDATE TO authenticated
  USING (organization_id = public.current_org_id() AND public.current_user_role() IN ('owner', 'admin', 'operator'))
  WITH CHECK (organization_id = public.current_org_id());
CREATE POLICY labs_delete ON public.labs FOR DELETE TO authenticated
  USING (organization_id = public.current_org_id() AND public.is_org_admin());

-- OS: leitura e edição de campos descritivos; criação e status por RPC.
CREATE POLICY service_orders_select ON public.service_orders FOR SELECT TO authenticated
  USING (organization_id = public.current_org_id());
CREATE POLICY service_orders_update ON public.service_orders FOR UPDATE TO authenticated
  USING (organization_id = public.current_org_id() AND public.current_user_role() IN ('owner', 'admin', 'operator'))
  WITH CHECK (organization_id = public.current_org_id());

-- Demais: somente leitura pelo app; escrita pelas RPCs.
CREATE POLICY service_order_events_select ON public.service_order_events FOR SELECT TO authenticated
  USING (organization_id = public.current_org_id());
CREATE POLICY cash_sessions_select ON public.cash_sessions FOR SELECT TO authenticated
  USING (organization_id = public.current_org_id());
CREATE POLICY cash_movements_select ON public.cash_movements FOR SELECT TO authenticated
  USING (organization_id = public.current_org_id());
CREATE POLICY installment_plans_select ON public.installment_plans FOR SELECT TO authenticated
  USING (organization_id = public.current_org_id());
CREATE POLICY installments_select ON public.installments FOR SELECT TO authenticated
  USING (organization_id = public.current_org_id());
CREATE POLICY fiscal_documents_select ON public.fiscal_documents FOR SELECT TO authenticated
  USING (organization_id = public.current_org_id());

-- ------------------------------------------------------------
-- 10. Grants
-- ------------------------------------------------------------

REVOKE ALL ON public.prescriptions, public.labs, public.service_orders, public.service_order_events,
  public.cash_sessions, public.cash_movements, public.installment_plans, public.installments,
  public.fiscal_documents FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.prescriptions, public.labs TO authenticated;

REVOKE ALL ON public.service_orders FROM authenticated;
GRANT SELECT ON public.service_orders TO authenticated;
GRANT UPDATE (prescription_id, lab_id, sale_id, frame_description, lens_description, notes, total, promised_date)
  ON public.service_orders TO authenticated;

REVOKE ALL ON public.service_order_events, public.cash_sessions, public.cash_movements,
  public.installment_plans, public.installments, public.fiscal_documents FROM authenticated;
GRANT SELECT ON public.service_order_events, public.cash_sessions, public.cash_movements,
  public.installment_plans, public.installments, public.fiscal_documents TO authenticated;

-- ------------------------------------------------------------
-- 11. RPC: criar OS (numeração sequencial por organização)
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_service_order(p_data JSONB)
RETURNS public.service_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org UUID := public.current_org_id();
  v_role TEXT := public.current_user_role();
  v_customer public.customers;
  v_number INTEGER;
  v_order public.service_orders;
  v_customer_id UUID := NULLIF(p_data->>'customer_id', '')::UUID;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'sem organização na sessão';
  END IF;
  IF v_role NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'papel sem permissão para criar OS';
  END IF;
  SELECT * INTO v_customer FROM public.customers WHERE id = v_customer_id AND organization_id = v_org;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cliente fora da organização' USING ERRCODE = '42501';
  END IF;
  IF COALESCE((p_data->>'total')::NUMERIC, 0) < 0 THEN
    RAISE EXCEPTION 'total da OS não pode ser negativo';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('service-order-number:' || v_org::TEXT, 0));
  SELECT COALESCE(MAX(number), 0) + 1 INTO v_number FROM public.service_orders WHERE organization_id = v_org;

  INSERT INTO public.service_orders (
    organization_id, number, customer_id, customer_name, prescription_id, lab_id, sale_id,
    frame_description, lens_description, notes, total, promised_date, created_by
  )
  VALUES (
    v_org, v_number, v_customer.id, v_customer.name,
    NULLIF(p_data->>'prescription_id', '')::UUID,
    NULLIF(p_data->>'lab_id', '')::UUID,
    NULLIF(p_data->>'sale_id', '')::UUID,
    COALESCE(p_data->>'frame_description', ''),
    COALESCE(p_data->>'lens_description', ''),
    COALESCE(p_data->>'notes', ''),
    COALESCE((p_data->>'total')::NUMERIC, 0),
    NULLIF(p_data->>'promised_date', '')::DATE,
    auth.uid()
  )
  RETURNING * INTO v_order;

  INSERT INTO public.service_order_events (organization_id, service_order_id, from_status, to_status, notes, created_by)
  VALUES (v_org, v_order.id, NULL, 'open', 'OS criada', auth.uid());

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity, entity_id, details)
  VALUES (v_org, auth.uid(), 'CREATE', 'service_order', v_order.id,
          jsonb_build_object('number', v_order.number, 'total', v_order.total));

  RETURN v_order;
END;
$$;

-- ------------------------------------------------------------
-- 12. RPC: mudar status da OS (com regras de transição)
--   open          -> sent_to_lab | ready | cancelled
--   sent_to_lab   -> in_production | received | cancelled
--   in_production -> received | cancelled
--   received      -> ready | sent_to_lab (retrabalho) | cancelled
--   ready         -> delivered | sent_to_lab (retrabalho) | cancelled
--   delivered, cancelled: finais
-- Espelhado em src/utils/serviceOrder.ts (manter iguais).
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.service_order_transition_allowed(p_from TEXT, p_to TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_from
    WHEN 'open' THEN p_to IN ('sent_to_lab', 'ready', 'cancelled')
    WHEN 'sent_to_lab' THEN p_to IN ('in_production', 'received', 'cancelled')
    WHEN 'in_production' THEN p_to IN ('received', 'cancelled')
    WHEN 'received' THEN p_to IN ('ready', 'sent_to_lab', 'cancelled')
    WHEN 'ready' THEN p_to IN ('delivered', 'sent_to_lab', 'cancelled')
    ELSE FALSE
  END;
$$;

CREATE OR REPLACE FUNCTION public.set_service_order_status(p_id UUID, p_status TEXT, p_notes TEXT DEFAULT '')
RETURNS public.service_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org UUID := public.current_org_id();
  v_role TEXT := public.current_user_role();
  v_order public.service_orders;
  v_from TEXT;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'sem organização na sessão';
  END IF;
  IF v_role NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'papel sem permissão para alterar OS';
  END IF;

  SELECT * INTO v_order FROM public.service_orders WHERE id = p_id AND organization_id = v_org FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'OS fora da organização' USING ERRCODE = '42501';
  END IF;
  v_from := v_order.status;
  IF v_from = p_status THEN
    RETURN v_order; -- idempotente
  END IF;
  IF NOT public.service_order_transition_allowed(v_from, p_status) THEN
    RAISE EXCEPTION 'mudança de status inválida: % -> %', v_from, p_status;
  END IF;
  IF p_status = 'sent_to_lab' AND v_order.lab_id IS NULL THEN
    RAISE EXCEPTION 'informe o laboratório antes de enviar a OS';
  END IF;
  IF p_status = 'cancelled' AND NULLIF(BTRIM(COALESCE(p_notes, '')), '') IS NULL THEN
    RAISE EXCEPTION 'informe o motivo do cancelamento';
  END IF;

  UPDATE public.service_orders
     SET status = p_status,
         sent_at = CASE WHEN p_status = 'sent_to_lab' THEN NOW() ELSE sent_at END,
         received_at = CASE WHEN p_status = 'received' THEN NOW() ELSE received_at END,
         ready_at = CASE WHEN p_status = 'ready' THEN NOW() ELSE ready_at END,
         delivered_at = CASE WHEN p_status = 'delivered' THEN NOW() ELSE delivered_at END,
         cancelled_at = CASE WHEN p_status = 'cancelled' THEN NOW() ELSE cancelled_at END,
         cancel_reason = CASE WHEN p_status = 'cancelled' THEN BTRIM(p_notes) ELSE cancel_reason END
   WHERE id = v_order.id
   RETURNING * INTO v_order;

  INSERT INTO public.service_order_events (organization_id, service_order_id, from_status, to_status, notes, created_by)
  VALUES (v_org, v_order.id, v_from, p_status, COALESCE(p_notes, ''), auth.uid());

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity, entity_id, details)
  VALUES (v_org, auth.uid(), 'UPDATE', 'service_order', v_order.id,
          jsonb_build_object('from', v_from, 'to', p_status));

  RETURN v_order;
END;
$$;

-- ------------------------------------------------------------
-- 13. RPCs do caixa
-- Dinheiro esperado na gaveta = abertura + entradas em dinheiro
--   (recebimentos e suprimentos) - sangrias.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.cash_session_expected_cash(p_session_id UUID)
RETURNS NUMERIC
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.opening_amount
       + COALESCE(SUM(m.amount) FILTER (WHERE m.payment_method = 'cash' AND m.type <> 'withdrawal'), 0)
       - COALESCE(SUM(m.amount) FILTER (WHERE m.type = 'withdrawal'), 0)
    FROM public.cash_sessions s
    LEFT JOIN public.cash_movements m ON m.session_id = s.id
   WHERE s.id = p_session_id
     AND s.organization_id = public.current_org_id()
   GROUP BY s.opening_amount;
$$;

CREATE OR REPLACE FUNCTION public.open_cash_session(p_opening_amount NUMERIC, p_notes TEXT DEFAULT '')
RETURNS public.cash_sessions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org UUID := public.current_org_id();
  v_role TEXT := public.current_user_role();
  v_session public.cash_sessions;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'sem organização na sessão';
  END IF;
  IF v_role NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'papel sem permissão para abrir o caixa';
  END IF;
  IF p_opening_amount IS NULL OR p_opening_amount < 0 THEN
    RAISE EXCEPTION 'valor de abertura inválido';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('cash-session:' || v_org::TEXT, 0));
  IF EXISTS (SELECT 1 FROM public.cash_sessions WHERE organization_id = v_org AND status = 'open') THEN
    RAISE EXCEPTION 'já existe um caixa aberto';
  END IF;

  INSERT INTO public.cash_sessions (organization_id, opening_amount, opened_by, notes)
  VALUES (v_org, ROUND(p_opening_amount, 2), auth.uid(), COALESCE(p_notes, ''))
  RETURNING * INTO v_session;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity, entity_id, details)
  VALUES (v_org, auth.uid(), 'CREATE', 'cash_session', v_session.id,
          jsonb_build_object('opening_amount', v_session.opening_amount));

  RETURN v_session;
END;
$$;

-- Uso interno: grava um movimento no caixa aberto (trava a sessão).
CREATE OR REPLACE FUNCTION public.record_cash_movement(
  p_org UUID, p_type TEXT, p_method TEXT, p_amount NUMERIC, p_description TEXT,
  p_reference_type TEXT, p_reference_id UUID
)
RETURNS public.cash_movements
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.cash_sessions;
  v_movement public.cash_movements;
BEGIN
  SELECT * INTO v_session FROM public.cash_sessions
   WHERE organization_id = p_org AND status = 'open' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'abra o caixa antes de registrar recebimentos';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'valor deve ser maior que zero';
  END IF;
  IF p_method NOT IN ('cash', 'pix', 'credit', 'debit', 'other') THEN
    RAISE EXCEPTION 'forma de pagamento inválida';
  END IF;
  IF p_type = 'withdrawal' AND public.cash_session_expected_cash(v_session.id) < p_amount THEN
    RAISE EXCEPTION 'sangria maior que o dinheiro em caixa';
  END IF;

  INSERT INTO public.cash_movements (
    organization_id, session_id, type, payment_method, amount, description,
    reference_type, reference_id, created_by
  )
  VALUES (p_org, v_session.id, p_type, p_method, ROUND(p_amount, 2), COALESCE(p_description, ''),
          p_reference_type, p_reference_id, auth.uid())
  RETURNING * INTO v_movement;
  RETURN v_movement;
END;
$$;

REVOKE ALL ON FUNCTION public.record_cash_movement(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_cash_movement(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, UUID) FROM anon;
REVOKE ALL ON FUNCTION public.record_cash_movement(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, UUID) FROM authenticated;

-- Movimento manual: recebimento avulso de venda, suprimento ou sangria.
CREATE OR REPLACE FUNCTION public.add_cash_movement(
  p_type TEXT, p_amount NUMERIC, p_method TEXT, p_description TEXT DEFAULT '',
  p_reference_type TEXT DEFAULT NULL, p_reference_id UUID DEFAULT NULL
)
RETURNS public.cash_movements
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org UUID := public.current_org_id();
  v_role TEXT := public.current_user_role();
  v_movement public.cash_movements;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'sem organização na sessão';
  END IF;
  IF v_role NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'papel sem permissão para movimentar o caixa';
  END IF;
  IF p_type NOT IN ('sale_receipt', 'deposit', 'withdrawal') THEN
    RAISE EXCEPTION 'tipo de movimento manual inválido';
  END IF;
  IF p_reference_type IS NOT NULL AND p_reference_type NOT IN ('sale', 'service_order') THEN
    RAISE EXCEPTION 'referência inválida';
  END IF;
  IF p_reference_type = 'sale' THEN
    PERFORM public.assert_same_org('sales', p_reference_id, v_org);
  ELSIF p_reference_type = 'service_order' THEN
    PERFORM public.assert_same_org('service_orders', p_reference_id, v_org);
  END IF;

  v_movement := public.record_cash_movement(v_org, p_type, p_method, p_amount, p_description,
                                            p_reference_type, p_reference_id);

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity, entity_id, details)
  VALUES (v_org, auth.uid(), 'CREATE', 'cash_movement', v_movement.id,
          jsonb_build_object('type', p_type, 'amount', v_movement.amount, 'method', p_method));

  RETURN v_movement;
END;
$$;

CREATE OR REPLACE FUNCTION public.close_cash_session(p_counted_cash NUMERIC, p_notes TEXT DEFAULT '')
RETURNS public.cash_sessions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org UUID := public.current_org_id();
  v_role TEXT := public.current_user_role();
  v_session public.cash_sessions;
  v_expected NUMERIC;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'sem organização na sessão';
  END IF;
  IF v_role NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'papel sem permissão para fechar o caixa';
  END IF;
  IF p_counted_cash IS NULL OR p_counted_cash < 0 THEN
    RAISE EXCEPTION 'valor contado inválido';
  END IF;

  SELECT * INTO v_session FROM public.cash_sessions
   WHERE organization_id = v_org AND status = 'open' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'não há caixa aberto';
  END IF;

  v_expected := public.cash_session_expected_cash(v_session.id);

  UPDATE public.cash_sessions
     SET status = 'closed',
         expected_cash = v_expected,
         counted_cash = ROUND(p_counted_cash, 2),
         difference = ROUND(p_counted_cash, 2) - v_expected,
         closed_by = auth.uid(),
         closed_at = NOW(),
         notes = CASE WHEN COALESCE(p_notes, '') = '' THEN notes ELSE p_notes END
   WHERE id = v_session.id
   RETURNING * INTO v_session;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity, entity_id, details)
  VALUES (v_org, auth.uid(), 'UPDATE', 'cash_session', v_session.id,
          jsonb_build_object('expected_cash', v_session.expected_cash,
                             'counted_cash', v_session.counted_cash,
                             'difference', v_session.difference));

  RETURN v_session;
END;
$$;

-- ------------------------------------------------------------
-- 14. RPCs do crediário
-- Parcelas iguais em centavos; a última leva o resto.
-- Vencimentos mensais a partir do primeiro (31/01 -> 28/02 -> 31/03).
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_installment_plan(p_data JSONB)
RETURNS public.installment_plans
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org UUID := public.current_org_id();
  v_role TEXT := public.current_user_role();
  v_customer public.customers;
  v_plan public.installment_plans;
  v_total NUMERIC := ROUND(COALESCE((p_data->>'total')::NUMERIC, 0), 2);
  v_down NUMERIC := ROUND(COALESCE((p_data->>'down_payment')::NUMERIC, 0), 2);
  v_count INTEGER := COALESCE((p_data->>'installment_count')::INTEGER, 0);
  v_first DATE := NULLIF(p_data->>'first_due_date', '')::DATE;
  v_down_method TEXT := COALESCE(NULLIF(p_data->>'down_payment_method', ''), 'cash');
  v_sale_id UUID := NULLIF(p_data->>'sale_id', '')::UUID;
  v_order_id UUID := NULLIF(p_data->>'service_order_id', '')::UUID;
  v_financed NUMERIC;
  v_base NUMERIC;
  i INTEGER;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'sem organização na sessão';
  END IF;
  IF v_role NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'papel sem permissão para criar crediário';
  END IF;
  SELECT * INTO v_customer FROM public.customers
   WHERE id = NULLIF(p_data->>'customer_id', '')::UUID AND organization_id = v_org;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cliente fora da organização' USING ERRCODE = '42501';
  END IF;
  IF v_total <= 0 THEN
    RAISE EXCEPTION 'total do crediário deve ser maior que zero';
  END IF;
  IF v_down < 0 OR v_down >= v_total THEN
    RAISE EXCEPTION 'entrada deve ser menor que o total';
  END IF;
  IF v_count < 1 OR v_count > 24 THEN
    RAISE EXCEPTION 'número de parcelas deve ser de 1 a 24';
  END IF;
  IF v_first IS NULL THEN
    RAISE EXCEPTION 'informe o primeiro vencimento';
  END IF;
  PERFORM public.assert_same_org('sales', v_sale_id, v_org);
  PERFORM public.assert_same_org('service_orders', v_order_id, v_org);

  v_financed := v_total - v_down;
  IF v_financed < v_count * 0.01 THEN
    RAISE EXCEPTION 'valor financiado pequeno demais para % parcelas', v_count;
  END IF;
  v_base := FLOOR(v_financed * 100 / v_count) / 100;

  INSERT INTO public.installment_plans (
    organization_id, customer_id, customer_name, sale_id, service_order_id, description,
    total, down_payment, installment_count, first_due_date, created_by
  )
  VALUES (
    v_org, v_customer.id, v_customer.name, v_sale_id, v_order_id, COALESCE(p_data->>'description', ''),
    v_total, v_down, v_count, v_first, auth.uid()
  )
  RETURNING * INTO v_plan;

  FOR i IN 1..v_count LOOP
    INSERT INTO public.installments (organization_id, plan_id, number, due_date, amount)
    VALUES (
      v_org, v_plan.id, i,
      (v_first + make_interval(months => i - 1))::DATE,
      CASE WHEN i = v_count THEN v_financed - v_base * (v_count - 1) ELSE v_base END
    );
  END LOOP;

  IF v_down > 0 THEN
    PERFORM public.record_cash_movement(v_org, 'down_payment', v_down_method, v_down,
      'Entrada do crediário de ' || v_customer.name, 'installment_plan', v_plan.id);
  END IF;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity, entity_id, details)
  VALUES (v_org, auth.uid(), 'CREATE', 'installment_plan', v_plan.id,
          jsonb_build_object('total', v_total, 'down_payment', v_down, 'installments', v_count));

  RETURN v_plan;
END;
$$;

CREATE OR REPLACE FUNCTION public.pay_installment(p_installment_id UUID, p_amount NUMERIC DEFAULT NULL, p_method TEXT DEFAULT 'cash')
RETURNS public.installments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org UUID := public.current_org_id();
  v_role TEXT := public.current_user_role();
  v_inst public.installments;
  v_plan public.installment_plans;
  v_remaining NUMERIC;
  v_pay NUMERIC;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'sem organização na sessão';
  END IF;
  IF v_role NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'papel sem permissão para receber parcelas';
  END IF;

  SELECT * INTO v_inst FROM public.installments
   WHERE id = p_installment_id AND organization_id = v_org FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'parcela fora da organização' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_plan FROM public.installment_plans WHERE id = v_inst.plan_id FOR UPDATE;
  IF v_plan.status <> 'active' OR v_inst.status <> 'open' THEN
    RAISE EXCEPTION 'parcela não está em aberto';
  END IF;

  v_remaining := v_inst.amount - v_inst.paid_amount;
  v_pay := ROUND(COALESCE(p_amount, v_remaining), 2);
  IF v_pay <= 0 THEN
    RAISE EXCEPTION 'valor deve ser maior que zero';
  END IF;
  IF v_pay > v_remaining THEN
    RAISE EXCEPTION 'valor maior que o saldo da parcela (%)', v_remaining;
  END IF;

  PERFORM public.record_cash_movement(v_org, 'installment_payment', p_method, v_pay,
    format('Parcela %s/%s de %s', v_inst.number, v_plan.installment_count, v_plan.customer_name),
    'installment', v_inst.id);

  UPDATE public.installments
     SET paid_amount = paid_amount + v_pay,
         status = CASE WHEN paid_amount + v_pay >= amount THEN 'paid' ELSE status END,
         paid_at = CASE WHEN paid_amount + v_pay >= amount THEN NOW() ELSE paid_at END
   WHERE id = v_inst.id
   RETURNING * INTO v_inst;

  IF NOT EXISTS (SELECT 1 FROM public.installments WHERE plan_id = v_plan.id AND status = 'open') THEN
    UPDATE public.installment_plans SET status = 'paid' WHERE id = v_plan.id;
  END IF;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity, entity_id, details)
  VALUES (v_org, auth.uid(), 'UPDATE', 'installment', v_inst.id,
          jsonb_build_object('paid', v_pay, 'method', p_method, 'status', v_inst.status));

  RETURN v_inst;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_installment_plan(p_plan_id UUID, p_reason TEXT)
RETURNS public.installment_plans
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org UUID := public.current_org_id();
  v_plan public.installment_plans;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'sem organização na sessão';
  END IF;
  IF NOT public.is_org_admin() THEN
    RAISE EXCEPTION 'apenas owner ou admin podem cancelar crediário';
  END IF;
  IF NULLIF(BTRIM(COALESCE(p_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'informe o motivo do cancelamento';
  END IF;

  SELECT * INTO v_plan FROM public.installment_plans
   WHERE id = p_plan_id AND organization_id = v_org FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'crediário fora da organização' USING ERRCODE = '42501';
  END IF;
  IF v_plan.status <> 'active' THEN
    RAISE EXCEPTION 'crediário não está ativo';
  END IF;

  -- Parcelas pagas ficam como estão; abertas são canceladas.
  -- Pagamento parcial de parcela aberta continua registrado no caixa.
  UPDATE public.installments SET status = 'cancelled' WHERE plan_id = v_plan.id AND status = 'open';
  UPDATE public.installment_plans
     SET status = 'cancelled', cancel_reason = BTRIM(p_reason)
   WHERE id = v_plan.id
   RETURNING * INTO v_plan;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity, entity_id, details)
  VALUES (v_org, auth.uid(), 'UPDATE', 'installment_plan', v_plan.id,
          jsonb_build_object('status', 'cancelled', 'reason', v_plan.cancel_reason));

  RETURN v_plan;
END;
$$;

-- ------------------------------------------------------------
-- 15. Permissões das RPCs
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.create_service_order(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_service_order(JSONB) TO authenticated;

REVOKE ALL ON FUNCTION public.service_order_transition_allowed(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_order_transition_allowed(TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.set_service_order_status(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_service_order_status(UUID, TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.cash_session_expected_cash(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cash_session_expected_cash(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.open_cash_session(NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.open_cash_session(NUMERIC, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.add_cash_movement(TEXT, NUMERIC, TEXT, TEXT, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_cash_movement(TEXT, NUMERIC, TEXT, TEXT, TEXT, UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.close_cash_session(NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_cash_session(NUMERIC, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.create_installment_plan(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_installment_plan(JSONB) TO authenticated;

REVOKE ALL ON FUNCTION public.pay_installment(UUID, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pay_installment(UUID, NUMERIC, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.cancel_installment_plan(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_installment_plan(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.enforce_prescription_refs(), public.enforce_service_order_refs() FROM PUBLIC, anon, authenticated;
