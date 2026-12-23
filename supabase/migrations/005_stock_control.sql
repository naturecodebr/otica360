-- ============================================================
-- Ótica360 — Migration 005: controle de estoque e movimentações
-- PROPOSTA — não aplicar na nuvem sem revisão e aprovação.
--
-- Justificativa para alterar a RPC 003:
--   create_sale_with_items passava a venda sem baixar estoque. Mantê-la
--   como está permitiria vender sem saldo e deixaria o histórico de
--   movimentações incompleto. A assinatura e o retorno (public.sales)
--   são preservados; o corpo passa a validar e baixar o saldo dentro da
--   mesma transação da venda, com lock por produto.
--
-- Estratégia de compatibilidade:
--   stock_quantity aceita NULL para produtos legados (sem controle).
--   Produtos novos passam a ser controlados a partir do cadastro/ajuste.
-- ============================================================

-- ------------------------------------------------------------
-- PRODUTOS
-- ------------------------------------------------------------

ALTER TABLE public.products
  ADD COLUMN stock_quantity INTEGER,
  ADD COLUMN min_stock INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.products
  ADD CONSTRAINT products_stock_quantity_nonnegative
    CHECK (stock_quantity IS NULL OR stock_quantity >= 0),
  ADD CONSTRAINT products_min_stock_nonnegative
    CHECK (min_stock >= 0);

CREATE INDEX idx_products_stock ON public.products(organization_id, stock_quantity);

-- ------------------------------------------------------------
-- MOVIMENTAÇÕES DE ESTOQUE
-- quantity é o delta assinado aplicado ao saldo.
-- ------------------------------------------------------------

CREATE TABLE public.stock_movements (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('entry', 'sale', 'adjustment', 'cancellation')),
  quantity INTEGER NOT NULL CHECK (quantity <> 0 OR type = 'adjustment'),
  balance_after INTEGER CHECK (balance_after IS NULL OR balance_after >= 0),
  reference_id UUID,
  reference_type TEXT,
  movement_date DATE NOT NULL DEFAULT CURRENT_DATE,
  notes TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_stock_movements_org_date
  ON public.stock_movements(organization_id, movement_date DESC, created_at DESC);
CREATE INDEX idx_stock_movements_product
  ON public.stock_movements(organization_id, product_id, movement_date DESC);
CREATE INDEX idx_stock_movements_reference
  ON public.stock_movements(organization_id, reference_id);

CREATE UNIQUE INDEX uq_stock_movements_sale_product
  ON public.stock_movements(organization_id, reference_id, product_id)
  WHERE type = 'sale';
CREATE UNIQUE INDEX uq_stock_movements_cancellation_product
  ON public.stock_movements(organization_id, reference_id, product_id)
  WHERE type = 'cancellation';

ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;

CREATE POLICY stock_movements_select ON public.stock_movements
  FOR SELECT TO authenticated
  USING (organization_id = public.current_org_id());

CREATE POLICY stock_movements_insert ON public.stock_movements
  FOR INSERT TO authenticated
  WITH CHECK (
    organization_id = public.current_org_id()
    AND public.current_user_role() IN ('owner', 'admin', 'operator')
  );

REVOKE ALL ON public.stock_movements FROM anon;
GRANT SELECT, INSERT ON public.stock_movements TO authenticated;

-- ------------------------------------------------------------
-- RPC: venda com baixa de estoque (substitui a versão da 003)
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_sale_with_items(
  p_customer_id UUID,
  p_customer_name TEXT,
  p_sale_date DATE,
  p_discount NUMERIC,
  p_payment_method TEXT,
  p_origin TEXT,
  p_responsible TEXT,
  p_notes TEXT,
  p_items JSONB
)
RETURNS public.sales
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org UUID := public.current_org_id();
  v_role TEXT := public.current_user_role();
  v_number TEXT;
  v_subtotal NUMERIC := 0;
  v_total NUMERIC;
  v_sale public.sales;
  v_item JSONB;
  v_stock RECORD;
  v_product public.products;
  v_balance INTEGER;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'sem organização na sessão';
  END IF;
  IF v_role NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'papel sem permissão para registrar vendas';
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'a venda precisa de pelo menos um item';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    IF (v_item->>'quantity')::INT <= 0
       OR (v_item->>'unit_price')::NUMERIC < 0
       OR COALESCE((v_item->>'discount')::NUMERIC, 0) < 0
       OR abs(((v_item->>'quantity')::INT * (v_item->>'unit_price')::NUMERIC
               - COALESCE((v_item->>'discount')::NUMERIC, 0))
              - (v_item->>'total')::NUMERIC) > 0.01
       OR (v_item->>'total')::NUMERIC < 0 THEN
      RAISE EXCEPTION 'item de venda inválido';
    END IF;
    IF (v_item->>'product_id') IS NOT NULL THEN
      PERFORM 1 FROM public.products
        WHERE id = (v_item->>'product_id')::UUID AND organization_id = v_org;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'produto fora da organização';
      END IF;
    END IF;
    v_subtotal := v_subtotal + (v_item->>'total')::NUMERIC;
  END LOOP;

  IF p_discount < 0 OR p_discount > v_subtotal THEN
    RAISE EXCEPTION 'desconto inválido';
  END IF;
  v_total := GREATEST(v_subtotal - p_discount, 0);

  -- Lock e validação de saldo por produto, antes de gravar a venda.
  FOR v_stock IN
    SELECT (elem->>'product_id')::UUID AS product_id,
           SUM((elem->>'quantity')::INT)::INTEGER AS requested
      FROM jsonb_array_elements(p_items) AS elem
     WHERE NULLIF(elem->>'product_id', '') IS NOT NULL
     GROUP BY (elem->>'product_id')::UUID
     ORDER BY 1
  LOOP
    SELECT * INTO v_product
      FROM public.products
     WHERE id = v_stock.product_id AND organization_id = v_org
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'produto fora da organização';
    END IF;
    IF v_product.stock_quantity IS NOT NULL
       AND v_product.stock_quantity < v_stock.requested THEN
      RAISE EXCEPTION 'estoque insuficiente para o produto %', v_product.name;
    END IF;
  END LOOP;

  -- Serializa a numeração de vendas por organização (evita número duplicado em vendas simultâneas).
  PERFORM pg_advisory_xact_lock(hashtextextended('sale-number:' || v_org::TEXT, 0));

  SELECT COALESCE(MAX(number::INT), 0) + 1 INTO v_number
    FROM public.sales WHERE organization_id = v_org AND number ~ '^[0-9]+$';

  INSERT INTO public.sales (
    organization_id, number, customer_id, customer_name, sale_date,
    subtotal, discount, total, payment_method, origin, responsible, notes, created_by
  )
  VALUES (
    v_org, v_number::TEXT, p_customer_id, p_customer_name, p_sale_date,
    v_subtotal, p_discount, v_total, p_payment_method, p_origin, p_responsible, p_notes, auth.uid()
  )
  RETURNING * INTO v_sale;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    INSERT INTO public.sale_items (
      sale_id, product_id, product_name, quantity, unit_price, discount, total
    )
    VALUES (
      v_sale.id,
      NULLIF(v_item->>'product_id', '')::UUID,
      v_item->>'product_name',
      (v_item->>'quantity')::INT,
      (v_item->>'unit_price')::NUMERIC,
      COALESCE((v_item->>'discount')::NUMERIC, 0),
      (v_item->>'total')::NUMERIC
    );
  END LOOP;

  -- Baixa de estoque e movimentos de saída, na mesma transação.
  FOR v_stock IN
    SELECT (elem->>'product_id')::UUID AS product_id,
           SUM((elem->>'quantity')::INT)::INTEGER AS requested
      FROM jsonb_array_elements(p_items) AS elem
     WHERE NULLIF(elem->>'product_id', '') IS NOT NULL
     GROUP BY (elem->>'product_id')::UUID
     ORDER BY 1
  LOOP
    SELECT * INTO v_product
      FROM public.products
     WHERE id = v_stock.product_id AND organization_id = v_org
     FOR UPDATE;
    IF v_product.stock_quantity IS NOT NULL THEN
      v_balance := v_product.stock_quantity - v_stock.requested;
      UPDATE public.products
         SET stock_quantity = v_balance, updated_at = NOW()
       WHERE id = v_product.id;
      INSERT INTO public.stock_movements (
        organization_id, product_id, product_name, type, quantity,
        balance_after, reference_id, reference_type, movement_date, notes, created_by
      )
      VALUES (
        v_org, v_product.id, v_product.name, 'sale', -v_stock.requested,
        v_balance, v_sale.id, 'sale', p_sale_date, '', auth.uid()
      );
    END IF;
  END LOOP;

  UPDATE public.customers
     SET last_purchase_date = p_sale_date, updated_at = NOW()
   WHERE id = p_customer_id AND organization_id = v_org;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity, entity_id, details)
  VALUES (v_org, auth.uid(), 'CREATE', 'sale', v_sale.id,
          jsonb_build_object('number', v_sale.number, 'total', v_total));

  RETURN v_sale;
END;
$$;

REVOKE ALL ON FUNCTION public.create_sale_with_items(UUID, TEXT, DATE, NUMERIC, TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_sale_with_items(UUID, TEXT, DATE, NUMERIC, TEXT, TEXT, TEXT, TEXT, JSONB) FROM anon;
GRANT EXECUTE ON FUNCTION public.create_sale_with_items(UUID, TEXT, DATE, NUMERIC, TEXT, TEXT, TEXT, TEXT, JSONB) TO authenticated;

-- ------------------------------------------------------------
-- RPC: entrada/ajuste manual de estoque
-- p_quantity: entrada = quantidade adicionada; ajuste = novo saldo.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.apply_stock_movement(
  p_product_id UUID,
  p_type TEXT,
  p_quantity INTEGER,
  p_notes TEXT DEFAULT '',
  p_movement_date DATE DEFAULT CURRENT_DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org UUID := public.current_org_id();
  v_role TEXT := public.current_user_role();
  v_product public.products;
  v_movement public.stock_movements;
  v_current INTEGER;
  v_new INTEGER;
  v_delta INTEGER;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'sem organização na sessão';
  END IF;
  IF v_role NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'papel sem permissão para movimentar estoque';
  END IF;
  IF p_type NOT IN ('entry', 'adjustment') THEN
    RAISE EXCEPTION 'tipo de movimentação inválido';
  END IF;
  IF p_quantity IS NULL THEN
    RAISE EXCEPTION 'quantidade obrigatória';
  END IF;

  SELECT * INTO v_product
    FROM public.products
   WHERE id = p_product_id AND organization_id = v_org
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'produto fora da organização';
  END IF;

  v_current := COALESCE(v_product.stock_quantity, 0);

  IF p_type = 'entry' THEN
    IF p_quantity <= 0 THEN
      RAISE EXCEPTION 'a entrada precisa ser maior que zero';
    END IF;
    v_new := v_current + p_quantity;
    v_delta := p_quantity;
  ELSE
    IF p_quantity < 0 THEN
      RAISE EXCEPTION 'o ajuste não pode ser negativo';
    END IF;
    v_new := p_quantity;
    v_delta := v_new - v_current;
  END IF;

  IF v_product.stock_quantity IS NOT NULL AND v_delta = 0 THEN
    RETURN jsonb_build_object(
      'product', to_jsonb(v_product),
      'movement', NULL
    );
  END IF;

  UPDATE public.products
     SET stock_quantity = v_new, updated_at = NOW()
   WHERE id = v_product.id
   RETURNING * INTO v_product;

  INSERT INTO public.stock_movements (
    organization_id, product_id, product_name, type, quantity,
    balance_after, reference_id, reference_type, movement_date, notes, created_by
  )
  VALUES (
    v_org, v_product.id, v_product.name, p_type, v_delta,
    v_new, NULL, 'manual', COALESCE(p_movement_date, CURRENT_DATE),
    COALESCE(p_notes, ''), auth.uid()
  )
  RETURNING * INTO v_movement;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity, entity_id, details)
  VALUES (v_org, auth.uid(), 'UPDATE', 'product_stock', v_product.id,
          jsonb_build_object('type', p_type, 'delta', v_delta, 'balance', v_new));

  RETURN jsonb_build_object(
    'product', to_jsonb(v_product),
    'movement', to_jsonb(v_movement)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.apply_stock_movement(UUID, TEXT, INTEGER, TEXT, DATE) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_stock_movement(UUID, TEXT, INTEGER, TEXT, DATE) FROM anon;
GRANT EXECUTE ON FUNCTION public.apply_stock_movement(UUID, TEXT, INTEGER, TEXT, DATE) TO authenticated;

-- ------------------------------------------------------------
-- RPC: cancelamento com estorno consistente e idempotente
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.cancel_sale_with_stock(p_sale_id UUID)
RETURNS public.sales
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org UUID := public.current_org_id();
  v_role TEXT := public.current_user_role();
  v_sale public.sales;
  v_item RECORD;
  v_product public.products;
  v_new INTEGER;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'sem organização na sessão';
  END IF;
  IF v_role NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'papel sem permissão para cancelar vendas';
  END IF;

  SELECT * INTO v_sale
    FROM public.sales
   WHERE id = p_sale_id AND organization_id = v_org
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'venda fora da organização';
  END IF;

  IF v_sale.status = 'cancelled' THEN
    RETURN v_sale;
  END IF;
  IF v_sale.status <> 'completed' THEN
    RAISE EXCEPTION 'apenas vendas concluídas podem ser canceladas';
  END IF;

  FOR v_item IN
    SELECT sm.product_id,
           SUM(ABS(sm.quantity))::INTEGER AS quantity
      FROM public.stock_movements sm
     WHERE sm.organization_id = v_org
       AND sm.reference_id = p_sale_id
       AND sm.type = 'sale'
       AND sm.product_id IS NOT NULL
     GROUP BY sm.product_id
     ORDER BY sm.product_id
  LOOP
    SELECT * INTO v_product
      FROM public.products
     WHERE id = v_item.product_id AND organization_id = v_org
     FOR UPDATE;
    CONTINUE WHEN NOT FOUND;

    v_new := COALESCE(v_product.stock_quantity, 0) + v_item.quantity;
    UPDATE public.products
       SET stock_quantity = v_new, updated_at = NOW()
     WHERE id = v_product.id;

    INSERT INTO public.stock_movements (
      organization_id, product_id, product_name, type, quantity,
      balance_after, reference_id, reference_type, movement_date, notes, created_by
    )
    VALUES (
      v_org, v_product.id, v_product.name, 'cancellation', v_item.quantity,
      v_new, p_sale_id, 'sale', CURRENT_DATE,
      'Estorno por cancelamento da venda.', auth.uid()
    );
  END LOOP;

  UPDATE public.sales
     SET status = 'cancelled', updated_at = NOW()
   WHERE id = p_sale_id
   RETURNING * INTO v_sale;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity, entity_id, details)
  VALUES (v_org, auth.uid(), 'CANCEL', 'sale', v_sale.id,
          jsonb_build_object('number', v_sale.number));

  RETURN v_sale;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_sale_with_stock(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cancel_sale_with_stock(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.cancel_sale_with_stock(UUID) TO authenticated;
