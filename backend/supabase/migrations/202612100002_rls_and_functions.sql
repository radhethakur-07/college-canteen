-- ============================================================================
-- Migration 002: Row Level Security, Security Definer RPCs, Audit & Realtime
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Helper Functions
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role = 'admin'
      AND p.is_active = true
      AND p.profile_completed = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.is_active = true
      AND p.profile_completed = true
  );
$$;

CREATE OR REPLACE FUNCTION public.generate_order_token()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  next_num BIGINT;
BEGIN
  next_num := nextval('public.order_token_seq');
  RETURN 'C' || next_num::TEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_server_now()
RETURNS TIMESTAMPTZ
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT now();
$$;

-- Server-only helper used by Edge Functions to resolve an auth user ID by email
CREATE OR REPLACE FUNCTION public.get_auth_user_id_by_email(p_email TEXT)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = auth, public
AS $$
  SELECT id
  FROM auth.users
  WHERE lower(email) = lower(btrim(p_email))
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_auth_user_id_by_email(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_auth_user_id_by_email(TEXT) TO service_role;

-- ----------------------------------------------------------------------------
-- Defense-in-Depth Triggers on Profiles & Food Catalog Auditing
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_profile_immutable_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  -- Only service_role (Edge Functions) or direct DB superuser may mutate protected identity fields
  IF jwt_role <> 'service_role' AND current_user NOT IN ('postgres', 'supabase_admin') THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Forbidden: role cannot be modified from client context';
    END IF;
    IF NEW.email IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION 'Forbidden: verified email cannot be modified directly';
    END IF;
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'Forbidden: account active status can only be changed by an administrator';
    END IF;
    IF NEW.profile_completed IS DISTINCT FROM OLD.profile_completed THEN
      RAISE EXCEPTION 'Forbidden: profile_completed cannot be modified directly';
    END IF;
    IF NEW.roll_number IS DISTINCT FROM OLD.roll_number THEN
      RAISE EXCEPTION 'Forbidden: roll_number cannot be modified after registration';
    END IF;
    IF NEW.teacher_id IS DISTINCT FROM OLD.teacher_id THEN
      RAISE EXCEPTION 'Forbidden: teacher_id cannot be modified after registration';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_guard_profile_immutable
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_immutable_columns();

-- Automatic audit logging whenever an authenticated admin modifies food_items
CREATE OR REPLACE FUNCTION public.audit_food_item_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor_id UUID := auth.uid();
BEGIN
  IF actor_id IS NOT NULL AND public.is_admin() THEN
    IF TG_OP = 'INSERT' THEN
      INSERT INTO public.admin_audit_logs (admin_id, action, target_table, target_id, new_state, notes)
      VALUES (actor_id, 'FOOD_ITEM_CREATED', 'food_items', NEW.id::TEXT, to_jsonb(NEW), 'Created menu item: ' || NEW.name);
      RETURN NEW;
    ELSIF TG_OP = 'UPDATE' THEN
      INSERT INTO public.admin_audit_logs (admin_id, action, target_table, target_id, previous_state, new_state, notes)
      VALUES (actor_id, 'FOOD_ITEM_UPDATED', 'food_items', NEW.id::TEXT, to_jsonb(OLD), to_jsonb(NEW), 'Updated menu item: ' || NEW.name);
      RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
      INSERT INTO public.admin_audit_logs (admin_id, action, target_table, target_id, previous_state, notes)
      VALUES (actor_id, 'FOOD_ITEM_DELETED', 'food_items', OLD.id::TEXT, to_jsonb(OLD), 'Deleted menu item: ' || OLD.name);
      RETURN OLD;
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER trg_audit_food_items
  AFTER INSERT OR UPDATE OR DELETE ON public.food_items
  FOR EACH ROW
  EXECUTE FUNCTION public.audit_food_item_changes();

-- ----------------------------------------------------------------------------
-- Atomic Order & Payment RPCs (invoked strictly by Edge Functions / service_role)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_order_atomic(
  p_user_id UUID,
  p_order_type TEXT,
  p_payment_method TEXT,
  p_delivery_location TEXT,
  p_special_instructions TEXT,
  p_idempotency_key TEXT,
  p_items JSONB,
  p_razorpay_order_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.orders%ROWTYPE;
  v_subtotal NUMERIC(10, 2) := 0;
  v_item JSONB;
  v_food public.food_items%ROWTYPE;
  v_qty INTEGER;
  v_line_subtotal NUMERIC(10, 2);
  v_order_id UUID;
  v_token TEXT := NULL;
  v_order_status TEXT;
  v_placed_at TIMESTAMPTZ := NULL;
  v_estimated_at TIMESTAMPTZ := NULL;
  v_order_row public.orders%ROWTYPE;
BEGIN
  -- Idempotency guard against duplicate order submissions
  SELECT * INTO v_existing
  FROM public.orders
  WHERE user_id = p_user_id AND idempotency_key = p_idempotency_key
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object('order', to_jsonb(v_existing), 'deduplicated', true);
  END IF;

  IF jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order must contain at least one item';
  END IF;

  -- Compute authoritative subtotal strictly from food_items table
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item->>'quantity')::INTEGER;
    IF v_qty IS NULL OR v_qty < 1 OR v_qty > 20 THEN
      RAISE EXCEPTION 'Invalid item quantity (must be between 1 and 20)';
    END IF;

    SELECT * INTO v_food
    FROM public.food_items
    WHERE id = (v_item->>'food_item_id')::UUID
      AND is_archived = false;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Food item not found: %', v_item->>'food_item_id';
    END IF;

    IF NOT v_food.is_available THEN
      RAISE EXCEPTION 'Food item is currently sold out: %', v_food.name;
    END IF;

    v_subtotal := v_subtotal + round(v_food.price * v_qty, 2);
  END LOOP;

  IF p_payment_method = 'COD' THEN
    v_token := public.generate_order_token();
    v_order_status := 'ORDER_PLACED';
    v_placed_at := now();
    IF p_order_type = 'DELIVERY' THEN
      v_estimated_at := v_placed_at + interval '20 minutes';
    END IF;
  ELSE
    -- Razorpay order starts awaiting payment verification before receiving a counter token
    v_order_status := 'AWAITING_PAYMENT';
  END IF;

  INSERT INTO public.orders (
    token_number,
    user_id,
    order_type,
    subtotal,
    platform_fee,
    total_amount,
    payment_method,
    payment_status,
    order_status,
    delivery_location,
    special_instructions,
    idempotency_key,
    placed_at,
    estimated_delivery_at
  )
  VALUES (
    v_token,
    p_user_id,
    p_order_type,
    v_subtotal,
    0,
    v_subtotal,
    p_payment_method,
    'PENDING',
    v_order_status,
    NULLIF(btrim(p_delivery_location), ''),
    NULLIF(btrim(p_special_instructions), ''),
    p_idempotency_key,
    v_placed_at,
    v_estimated_at
  )
  RETURNING * INTO v_order_row;

  v_order_id := v_order_row.id;

  -- Snapshot item names & prices so future menu edits never mutate historical receipts
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item->>'quantity')::INTEGER;
    SELECT * INTO v_food FROM public.food_items WHERE id = (v_item->>'food_item_id')::UUID;
    v_line_subtotal := round(v_food.price * v_qty, 2);

    INSERT INTO public.order_items (
      order_id,
      food_item_id,
      food_name_snapshot,
      unit_price_snapshot,
      quantity,
      subtotal
    )
    VALUES (
      v_order_id,
      v_food.id,
      v_food.name,
      v_food.price,
      v_qty,
      v_line_subtotal
    );
  END LOOP;

  IF p_payment_method = 'COD' THEN
    INSERT INTO public.payments (order_id, user_id, amount, currency, payment_method, payment_status)
    VALUES (v_order_id, p_user_id, v_subtotal, 'INR', 'COD', 'PENDING_COD');

    INSERT INTO public.order_status_history (order_id, previous_status, new_status, changed_by, note)
    VALUES (v_order_id, NULL, 'ORDER_PLACED', p_user_id, 'Order placed with Cash ' || CASE WHEN p_order_type = 'DELIVERY' THEN 'on Delivery' ELSE 'at Counter' END);

    DELETE FROM public.cart_items
    WHERE cart_id IN (SELECT id FROM public.carts WHERE user_id = p_user_id);
  ELSE
    INSERT INTO public.payments (
      order_id,
      user_id,
      razorpay_order_id,
      amount,
      currency,
      payment_method,
      payment_status
    )
    VALUES (
      v_order_id,
      p_user_id,
      p_razorpay_order_id,
      v_subtotal,
      'INR',
      'RAZORPAY',
      'CREATED'
    );

    INSERT INTO public.order_status_history (order_id, previous_status, new_status, changed_by, note)
    VALUES (v_order_id, NULL, 'AWAITING_PAYMENT', p_user_id, 'Razorpay payment initiated');
  END IF;

  RETURN jsonb_build_object('order', to_jsonb(v_order_row), 'deduplicated', false);
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_razorpay_order(
  p_razorpay_order_id TEXT,
  p_razorpay_payment_id TEXT,
  p_razorpay_signature TEXT,
  p_raw_payload JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_payment public.payments%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_token TEXT;
  v_now TIMESTAMPTZ := now();
  v_est TIMESTAMPTZ := NULL;
BEGIN
  SELECT * INTO v_payment
  FROM public.payments
  WHERE razorpay_order_id = p_razorpay_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment record not found for Razorpay order %', p_razorpay_order_id;
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = v_payment.order_id
  FOR UPDATE;

  -- Idempotent guard: never generate duplicate tokens or re-confirm an already paid order
  IF v_order.payment_status = 'PAID' AND v_order.token_number IS NOT NULL THEN
    RETURN jsonb_build_object('order', to_jsonb(v_order), 'already_confirmed', true);
  END IF;

  v_token := COALESCE(v_order.token_number, public.generate_order_token());
  IF v_order.order_type = 'DELIVERY' THEN
    v_est := v_now + interval '20 minutes';
  END IF;

  UPDATE public.payments
  SET razorpay_payment_id = p_razorpay_payment_id,
      razorpay_signature = COALESCE(p_razorpay_signature, razorpay_signature),
      payment_status = 'CAPTURED',
      failure_reason = NULL,
      raw_payload = COALESCE(p_raw_payload, raw_payload)
  WHERE id = v_payment.id;

  UPDATE public.orders
  SET token_number = v_token,
      payment_status = 'PAID',
      order_status = 'ORDER_PLACED',
      transaction_id = p_razorpay_payment_id,
      placed_at = COALESCE(placed_at, v_now),
      estimated_delivery_at = COALESCE(estimated_delivery_at, v_est)
  WHERE id = v_order.id
  RETURNING * INTO v_order;

  INSERT INTO public.order_status_history (order_id, previous_status, new_status, changed_by, note)
  VALUES (v_order.id, 'AWAITING_PAYMENT', 'ORDER_PLACED', v_order.user_id, 'Razorpay payment verified (' || p_razorpay_payment_id || ')');

  DELETE FROM public.cart_items
  WHERE cart_id IN (SELECT id FROM public.carts WHERE user_id = v_order.user_id);

  RETURN jsonb_build_object('order', to_jsonb(v_order), 'already_confirmed', false);
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_razorpay_order_failed(
  p_razorpay_order_id TEXT,
  p_reason TEXT DEFAULT 'Payment failed or cancelled',
  p_raw_payload JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_payment public.payments%ROWTYPE;
  v_order public.orders%ROWTYPE;
BEGIN
  SELECT * INTO v_payment
  FROM public.payments
  WHERE razorpay_order_id = p_razorpay_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment record not found';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = v_payment.order_id
  FOR UPDATE;

  -- Never overwrite a paid order
  IF v_order.payment_status = 'PAID' THEN
    RETURN jsonb_build_object('order', to_jsonb(v_order), 'ignored', true);
  END IF;

  UPDATE public.payments
  SET payment_status = 'FAILED',
      failure_reason = LEFT(COALESCE(p_reason, 'Payment failed'), 500),
      raw_payload = COALESCE(p_raw_payload, raw_payload)
  WHERE id = v_payment.id;

  UPDATE public.orders
  SET payment_status = 'FAILED',
      order_status = 'PAYMENT_FAILED'
  WHERE id = v_order.id
  RETURNING * INTO v_order;

  INSERT INTO public.order_status_history (order_id, previous_status, new_status, changed_by, note)
  VALUES (v_order.id, 'AWAITING_PAYMENT', 'PAYMENT_FAILED', v_order.user_id, LEFT(COALESCE(p_reason, 'Payment failed'), 500));

  RETURN jsonb_build_object('order', to_jsonb(v_order), 'ignored', false);
END;
$$;

REVOKE ALL ON FUNCTION public.create_order_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.confirm_razorpay_order(TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_razorpay_order_failed(TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.confirm_razorpay_order(TEXT, TEXT, TEXT, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_razorpay_order_failed(TEXT, TEXT, JSONB) TO service_role;

-- ----------------------------------------------------------------------------
-- Admin Dashboard Analytics RPC
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_dashboard_metrics()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_students BIGINT;
  v_total_teachers BIGINT;
  v_total_food_items BIGINT;
  v_available_food_items BIGINT;
  v_total_orders BIGINT;
  v_todays_orders BIGINT;
  v_pending_orders BIGINT;
  v_completed_orders BIGINT;
  v_total_revenue NUMERIC(12, 2);
  v_pending_payments_amount NUMERIC(12, 2);
  v_pending_payments_count BIGINT;
  v_daily_stats JSONB;
  v_category_stats JSONB;
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::DATE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: administrator privileges required';
  END IF;

  SELECT COUNT(*) INTO v_total_students FROM public.profiles WHERE role = 'student' AND profile_completed = true;
  SELECT COUNT(*) INTO v_total_teachers FROM public.profiles WHERE role = 'teacher' AND profile_completed = true;
  SELECT COUNT(*) INTO v_total_food_items FROM public.food_items WHERE is_archived = false;
  SELECT COUNT(*) INTO v_available_food_items FROM public.food_items WHERE is_archived = false AND is_available = true;

  SELECT COUNT(*) INTO v_total_orders
  FROM public.orders
  WHERE order_status NOT IN ('AWAITING_PAYMENT', 'PAYMENT_FAILED');

  SELECT COUNT(*) INTO v_todays_orders
  FROM public.orders
  WHERE order_status NOT IN ('AWAITING_PAYMENT', 'PAYMENT_FAILED')
    AND (COALESCE(placed_at, created_at) AT TIME ZONE 'Asia/Kolkata')::DATE = v_today;

  SELECT COUNT(*) INTO v_pending_orders
  FROM public.orders
  WHERE order_status IN ('ORDER_PLACED', 'ORDER_ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY');

  SELECT COUNT(*) INTO v_completed_orders
  FROM public.orders
  WHERE order_status IN ('COLLECTED', 'DELIVERED');

  SELECT COALESCE(SUM(total_amount), 0) INTO v_total_revenue
  FROM public.orders
  WHERE payment_status = 'PAID'
    AND order_status NOT IN ('AWAITING_PAYMENT', 'PAYMENT_FAILED', 'CANCELLED');

  SELECT COALESCE(SUM(total_amount), 0), COUNT(*)
  INTO v_pending_payments_amount, v_pending_payments_count
  FROM public.orders
  WHERE payment_status = 'PENDING'
    AND order_status NOT IN ('AWAITING_PAYMENT', 'PAYMENT_FAILED', 'CANCELLED');

  SELECT COALESCE(jsonb_agg(day_row ORDER BY day_row->>'day_date'), '[]'::jsonb)
  INTO v_daily_stats
  FROM (
    SELECT jsonb_build_object(
      'day_date', d::DATE::TEXT,
      'label', to_char(d, 'DD Mon'),
      'orders_count', COALESCE(COUNT(o.id), 0),
      'revenue', COALESCE(SUM(CASE WHEN o.payment_status = 'PAID' AND o.order_status <> 'CANCELLED' THEN o.total_amount ELSE 0 END), 0)
    ) AS day_row
    FROM generate_series(v_today - interval '6 days', v_today, interval '1 day') AS d
    LEFT JOIN public.orders o
      ON (COALESCE(o.placed_at, o.created_at) AT TIME ZONE 'Asia/Kolkata')::DATE = d::DATE
      AND o.order_status NOT IN ('AWAITING_PAYMENT', 'PAYMENT_FAILED')
    GROUP BY d
  ) s;

  SELECT COALESCE(jsonb_agg(cat_row), '[]'::jsonb)
  INTO v_category_stats
  FROM (
    SELECT jsonb_build_object(
      'category_name', fc.name,
      'items_sold', COALESCE(SUM(oi.quantity), 0),
      'revenue', COALESCE(SUM(oi.subtotal), 0)
    ) AS cat_row
    FROM public.food_categories fc
    LEFT JOIN public.food_items fi ON fi.category_id = fc.id
    LEFT JOIN public.order_items oi ON oi.food_item_id = fi.id
    LEFT JOIN public.orders o ON o.id = oi.order_id
      AND o.order_status NOT IN ('AWAITING_PAYMENT', 'PAYMENT_FAILED', 'CANCELLED')
    WHERE fc.is_active = true
    GROUP BY fc.id, fc.name, fc.display_order
    ORDER BY COALESCE(SUM(oi.subtotal), 0) DESC, fc.display_order ASC
  ) c;

  RETURN jsonb_build_object(
    'total_students', v_total_students,
    'total_teachers', v_total_teachers,
    'total_food_items', v_total_food_items,
    'available_food_items', v_available_food_items,
    'total_orders', v_total_orders,
    'todays_orders', v_todays_orders,
    'pending_orders', v_pending_orders,
    'completed_orders', v_completed_orders,
    'total_revenue', v_total_revenue,
    'pending_payments_amount', v_pending_payments_amount,
    'pending_payments_count', v_pending_payments_count,
    'daily_stats', v_daily_stats,
    'category_stats', v_category_stats
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_server_now() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_dashboard_metrics() TO authenticated;

-- ----------------------------------------------------------------------------
-- Enable Row Level Security (RLS) on ALL tables
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.food_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.food_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cart_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.otp_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

-- PROFILES policies
CREATE POLICY "Users can view their own profile"
  ON public.profiles FOR SELECT
  USING (id = auth.uid() OR public.is_admin());

CREATE POLICY "Users can update permitted profile fields"
  ON public.profiles FOR UPDATE
  USING (id = auth.uid() AND is_active = true)
  WITH CHECK (id = auth.uid() AND is_active = true);

-- FOOD CATEGORIES policies
CREATE POLICY "Anyone can view active food categories"
  ON public.food_categories FOR SELECT
  USING (is_active = true OR public.is_admin());

CREATE POLICY "Admins can manage food categories"
  ON public.food_categories FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- FOOD ITEMS policies
CREATE POLICY "Anyone can view non-archived food items"
  ON public.food_items FOR SELECT
  USING (is_archived = false OR public.is_admin());

CREATE POLICY "Admins can manage food items"
  ON public.food_items FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- CARTS & CART ITEMS policies
CREATE POLICY "Active users can view own cart"
  ON public.carts FOR SELECT
  USING (user_id = auth.uid() AND public.is_active_user());

CREATE POLICY "Active users can create own cart"
  ON public.carts FOR INSERT
  WITH CHECK (user_id = auth.uid() AND public.is_active_user());

CREATE POLICY "Active users can update own cart"
  ON public.carts FOR UPDATE
  USING (user_id = auth.uid() AND public.is_active_user())
  WITH CHECK (user_id = auth.uid() AND public.is_active_user());

CREATE POLICY "Active users can delete own cart"
  ON public.carts FOR DELETE
  USING (user_id = auth.uid() AND public.is_active_user());

CREATE POLICY "Active users can view own cart items"
  ON public.cart_items FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.carts c
      WHERE c.id = cart_items.cart_id AND c.user_id = auth.uid()
    )
    AND public.is_active_user()
  );

CREATE POLICY "Active users can insert own cart items"
  ON public.cart_items FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.carts c
      WHERE c.id = cart_items.cart_id AND c.user_id = auth.uid()
    )
    AND public.is_active_user()
  );

CREATE POLICY "Active users can update own cart items"
  ON public.cart_items FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM public.carts c
      WHERE c.id = cart_items.cart_id AND c.user_id = auth.uid()
    )
    AND public.is_active_user()
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.carts c
      WHERE c.id = cart_items.cart_id AND c.user_id = auth.uid()
    )
    AND public.is_active_user()
  );

CREATE POLICY "Active users can delete own cart items"
  ON public.cart_items FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM public.carts c
      WHERE c.id = cart_items.cart_id AND c.user_id = auth.uid()
    )
    AND public.is_active_user()
  );

-- ORDERS policies (Read-only for owners & admins; all writes go through Edge Functions!)
CREATE POLICY "Owners and admins can view orders"
  ON public.orders FOR SELECT
  USING (user_id = auth.uid() OR public.is_admin());

-- ORDER ITEMS policies
CREATE POLICY "Owners and admins can view order items"
  ON public.order_items FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id
        AND (o.user_id = auth.uid() OR public.is_admin())
    )
  );

-- PAYMENTS policies
CREATE POLICY "Owners and admins can view payments"
  ON public.payments FOR SELECT
  USING (user_id = auth.uid() OR public.is_admin());

-- ORDER STATUS HISTORY policies
CREATE POLICY "Owners and admins can view order status history"
  ON public.order_status_history FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_status_history.order_id
        AND (o.user_id = auth.uid() OR public.is_admin())
    )
  );

-- OTP VERIFICATIONS: No client access at all (service_role bypasses RLS)
-- ADMIN AUDIT LOGS: Admin read-only access
CREATE POLICY "Admins can view audit logs"
  ON public.admin_audit_logs FOR SELECT
  USING (public.is_admin());

-- ----------------------------------------------------------------------------
-- Enable Supabase Realtime for live tracking & menu availability updates
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.orders, public.order_status_history, public.food_items;
  END IF;
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;
