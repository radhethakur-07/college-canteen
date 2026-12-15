-- ============================================================================
-- CampusBite Migration: Student Counter Pickup Time Schedule (6:00 AM - 8:00 PM)
-- ============================================================================

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS pickup_slot TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_pickup_slot_valid_chk'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_pickup_slot_valid_chk CHECK (
        pickup_slot IS NULL OR pickup_slot IN (
          '06:00-06:30', '06:30-07:00', '07:00-07:30', '07:30-08:00',
          '08:00-08:30', '08:30-09:00', '09:00-09:30', '09:30-10:00',
          '10:00-10:30', '10:30-11:00', '11:00-11:30', '11:30-12:00',
          '12:00-12:30', '12:30-13:00', '13:00-13:30', '13:30-14:00',
          '14:00-14:30', '14:30-15:00', '15:00-15:30', '15:30-16:00',
          '16:00-16:30', '16:30-17:00', '17:00-17:30', '17:30-18:00',
          '18:00-18:30', '18:30-19:00', '19:00-19:30', '19:30-20:00'
        )
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS orders_pickup_slot_idx
  ON public.orders (pickup_slot, created_at DESC)
  WHERE pickup_slot IS NOT NULL;

DROP FUNCTION IF EXISTS public.create_order_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT);
DROP FUNCTION IF EXISTS public.create_order_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.create_order_atomic(
  p_user_id UUID,
  p_order_type TEXT,
  p_payment_method TEXT,
  p_delivery_location TEXT,
  p_special_instructions TEXT,
  p_idempotency_key TEXT,
  p_items JSONB,
  p_razorpay_order_id TEXT DEFAULT NULL,
  p_pickup_slot TEXT DEFAULT NULL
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
  v_normalized_slot TEXT := NULL;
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

  IF p_order_type = 'PICKUP' THEN
    v_normalized_slot := NULLIF(btrim(COALESCE(p_pickup_slot, '')), '');
    IF v_normalized_slot IS NULL OR v_normalized_slot NOT IN (
      '06:00-06:30', '06:30-07:00', '07:00-07:30', '07:30-08:00',
      '08:00-08:30', '08:30-09:00', '09:00-09:30', '09:30-10:00',
      '10:00-10:30', '10:30-11:00', '11:00-11:30', '11:30-12:00',
      '12:00-12:30', '12:30-13:00', '13:00-13:30', '13:30-14:00',
      '14:00-14:30', '14:30-15:00', '15:00-15:30', '15:30-16:00',
      '16:00-16:30', '16:30-17:00', '17:00-17:30', '17:30-18:00',
      '18:00-18:30', '18:30-19:00', '19:00-19:30', '19:30-20:00'
    ) THEN
      RAISE EXCEPTION 'Please select a valid pickup time slot between 6:00 AM and 8:00 PM.';
    END IF;
  ELSE
    v_normalized_slot := NULL;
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
    pickup_slot,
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
    v_normalized_slot,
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
    VALUES (
      v_order_id,
      NULL,
      'ORDER_PLACED',
      p_user_id,
      CASE
        WHEN p_order_type = 'DELIVERY' THEN 'Order placed with Cash on Delivery'
        ELSE 'Order placed for counter pickup (' || v_normalized_slot || ') with Cash at Counter'
      END
    );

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

REVOKE ALL ON FUNCTION public.create_order_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_atomic(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, TEXT) TO service_role;
