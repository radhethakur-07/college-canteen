-- ============================================================================
-- Migration 001: Initial Schema for Smart College Canteen Management System
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Sequential human-friendly counter token sequence: C101, C102, C103...
CREATE SEQUENCE IF NOT EXISTS public.order_token_seq
  AS BIGINT
  START WITH 101
  INCREMENT BY 1
  NO MAXVALUE
  CACHE 1;

-- Utility function to maintain updated_at timestamps automatically
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. Profiles
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('student', 'teacher', 'admin')),
  full_name TEXT NOT NULL CHECK (char_length(btrim(full_name)) >= 2),
  email TEXT NOT NULL,
  phone TEXT NOT NULL CHECK (char_length(btrim(phone)) >= 8),
  roll_number TEXT,
  course TEXT,
  division TEXT,
  semester TEXT,
  teacher_id TEXT,
  delivery_location TEXT,
  profile_completed BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT profiles_completed_student_fields_chk CHECK (
    NOT profile_completed
    OR role <> 'student'
    OR (
      roll_number IS NOT NULL AND char_length(btrim(roll_number)) >= 2
      AND course IS NOT NULL AND char_length(btrim(course)) >= 1
      AND division IS NOT NULL AND char_length(btrim(division)) >= 1
      AND semester IS NOT NULL AND char_length(btrim(semester)) >= 1
    )
  ),
  CONSTRAINT profiles_completed_teacher_fields_chk CHECK (
    NOT profile_completed
    OR role <> 'teacher'
    OR (
      teacher_id IS NOT NULL AND char_length(btrim(teacher_id)) >= 2
    )
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS profiles_email_unique_idx
  ON public.profiles (lower(btrim(email)));

CREATE UNIQUE INDEX IF NOT EXISTS profiles_roll_number_unique_idx
  ON public.profiles (lower(btrim(roll_number)))
  WHERE roll_number IS NOT NULL AND char_length(btrim(roll_number)) > 0;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_teacher_id_unique_idx
  ON public.profiles (lower(btrim(teacher_id)))
  WHERE teacher_id IS NOT NULL AND char_length(btrim(teacher_id)) > 0;

CREATE INDEX IF NOT EXISTS profiles_role_active_idx
  ON public.profiles (role, is_active);

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. Food Categories
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.food_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  display_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 3. Food Items
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.food_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) >= 2),
  description TEXT NOT NULL DEFAULT '',
  category_id UUID NOT NULL REFERENCES public.food_categories(id) ON DELETE RESTRICT,
  price NUMERIC(10, 2) NOT NULL CHECK (price > 0),
  image_url TEXT NOT NULL,
  prep_time_minutes INTEGER NOT NULL DEFAULT 10 CHECK (prep_time_minutes >= 1 AND prep_time_minutes <= 120),
  is_veg BOOLEAN NOT NULL DEFAULT true,
  is_featured BOOLEAN NOT NULL DEFAULT false,
  is_available BOOLEAN NOT NULL DEFAULT true,
  is_archived BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS food_items_category_idx
  ON public.food_items (category_id, is_available, is_archived);

CREATE INDEX IF NOT EXISTS food_items_featured_idx
  ON public.food_items (is_featured, is_available)
  WHERE is_archived = false;

CREATE TRIGGER trg_food_items_updated_at
  BEFORE UPDATE ON public.food_items
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Persistent Carts & Cart Items
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.carts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_carts_updated_at
  BEFORE UPDATE ON public.carts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.cart_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id UUID NOT NULL REFERENCES public.carts(id) ON DELETE CASCADE,
  food_item_id UUID NOT NULL REFERENCES public.food_items(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK (quantity >= 1 AND quantity <= 20),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT cart_items_unique_item UNIQUE (cart_id, food_item_id)
);

CREATE INDEX IF NOT EXISTS cart_items_cart_id_idx
  ON public.cart_items (cart_id);

CREATE TRIGGER trg_cart_items_updated_at
  BEFORE UPDATE ON public.cart_items
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. Orders
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_number TEXT UNIQUE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  order_type TEXT NOT NULL CHECK (order_type IN ('PICKUP', 'DELIVERY')),
  subtotal NUMERIC(10, 2) NOT NULL CHECK (subtotal > 0),
  platform_fee NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (platform_fee >= 0),
  total_amount NUMERIC(10, 2) NOT NULL CHECK (total_amount > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('COD', 'RAZORPAY')),
  payment_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (payment_status IN ('PENDING', 'PAID', 'FAILED', 'CANCELLED', 'REFUNDED')),
  order_status TEXT NOT NULL DEFAULT 'ORDER_PLACED'
    CHECK (order_status IN (
      'AWAITING_PAYMENT',
      'PAYMENT_FAILED',
      'ORDER_PLACED',
      'ORDER_ACCEPTED',
      'PREPARING',
      'READY_FOR_PICKUP',
      'OUT_FOR_DELIVERY',
      'COLLECTED',
      'DELIVERED',
      'CANCELLED'
    )),
  transaction_id TEXT,
  delivery_location TEXT,
  special_instructions TEXT,
  idempotency_key TEXT NOT NULL,
  placed_at TIMESTAMPTZ,
  estimated_delivery_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT orders_user_idempotency_unique UNIQUE (user_id, idempotency_key),
  CONSTRAINT orders_delivery_location_chk CHECK (
    order_type <> 'DELIVERY'
    OR order_status IN ('AWAITING_PAYMENT', 'PAYMENT_FAILED', 'CANCELLED')
    OR (delivery_location IS NOT NULL AND char_length(btrim(delivery_location)) >= 2)
  ),
  CONSTRAINT orders_active_token_chk CHECK (
    order_status IN ('AWAITING_PAYMENT', 'PAYMENT_FAILED', 'CANCELLED')
    OR token_number IS NOT NULL
  )
);

CREATE INDEX IF NOT EXISTS orders_user_created_idx
  ON public.orders (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS orders_status_created_idx
  ON public.orders (order_status, created_at DESC);

CREATE INDEX IF NOT EXISTS orders_token_search_idx
  ON public.orders (token_number)
  WHERE token_number IS NOT NULL;

CREATE TRIGGER trg_orders_updated_at
  BEFORE UPDATE ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. Order Items (Historical Snapshots)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  food_item_id UUID REFERENCES public.food_items(id) ON DELETE SET NULL,
  food_name_snapshot TEXT NOT NULL,
  unit_price_snapshot NUMERIC(10, 2) NOT NULL CHECK (unit_price_snapshot > 0),
  quantity INTEGER NOT NULL CHECK (quantity >= 1 AND quantity <= 20),
  subtotal NUMERIC(10, 2) NOT NULL CHECK (subtotal > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS order_items_order_id_idx
  ON public.order_items (order_id);

-- ----------------------------------------------------------------------------
-- 7. Payments
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  razorpay_order_id TEXT UNIQUE,
  razorpay_payment_id TEXT UNIQUE,
  razorpay_signature TEXT,
  amount NUMERIC(10, 2) NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  payment_method TEXT NOT NULL DEFAULT 'RAZORPAY' CHECK (payment_method IN ('COD', 'RAZORPAY')),
  payment_status TEXT NOT NULL DEFAULT 'CREATED'
    CHECK (payment_status IN ('CREATED', 'AUTHORIZED', 'CAPTURED', 'PENDING_COD', 'PAID', 'FAILED', 'CANCELLED')),
  failure_reason TEXT,
  raw_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payments_order_id_idx
  ON public.payments (order_id);

CREATE TRIGGER trg_payments_updated_at
  BEFORE UPDATE ON public.payments
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 8. Order Status History
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  previous_status TEXT,
  new_status TEXT NOT NULL,
  changed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS order_status_history_order_idx
  ON public.order_status_history (order_id, created_at ASC);

-- ----------------------------------------------------------------------------
-- 9. OTP Verifications (Strictly Server-Only via Edge Functions)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.otp_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('register', 'login')),
  intended_role TEXT CHECK (intended_role IN ('student', 'teacher', 'admin')),
  otp_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  is_invalidated BOOLEAN NOT NULL DEFAULT false,
  request_ip TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS otp_verifications_lookup_idx
  ON public.otp_verifications (lower(email), purpose, created_at DESC);

-- ----------------------------------------------------------------------------
-- 10. Admin Audit Logs
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  action TEXT NOT NULL,
  target_table TEXT NOT NULL,
  target_id TEXT NOT NULL,
  previous_state JSONB,
  new_state JSONB,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_audit_logs_created_idx
  ON public.admin_audit_logs (created_at DESC);
