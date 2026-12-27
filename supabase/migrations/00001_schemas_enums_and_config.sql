-- Migration: 00001_schemas_enums_and_config.sql
-- KosMate v1.2 — Schema isolasi, ekstensi, single-source config, dan seluruh enum types.

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA extensions;

-- Schema private dikecualikan dari PostgREST Data API (schemas = ["public"]).
CREATE SCHEMA IF NOT EXISTS private;

-- Single source of truth batas maksimum transaksi di PostgreSQL (Rp 50.000.000)
CREATE OR REPLACE FUNCTION private.max_transaction_amount_idr()
RETURNS BIGINT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT 50000000::BIGINT;
$$;

CREATE TYPE public.household_role AS ENUM ('admin', 'member');
CREATE TYPE public.member_status AS ENUM ('active', 'inactive');
CREATE TYPE public.invitation_status AS ENUM ('pending', 'accepted', 'revoked', 'expired');
CREATE TYPE public.contact_visibility_type AS ENUM ('private', 'household_active');
CREATE TYPE public.payment_visibility_type AS ENUM ('private', 'counterparties_only', 'household_active');

CREATE TYPE public.expense_category AS ENUM (
  'utilities',   -- Listrik & Air
  'internet',    -- Wi-Fi / Internet
  'groceries',   -- Bahan Makanan
  'cleaning',    -- Kebersihan
  'gas_water',   -- Galon & Gas
  'maintenance', -- Perbaikan
  'rent',        -- Sewa
  'other'        -- Lainnya
);

CREATE TYPE public.expense_status AS ENUM ('active', 'superseded', 'voided');
CREATE TYPE public.split_method_type AS ENUM ('equal', 'custom', 'percentage');
CREATE TYPE public.settlement_entry_type AS ENUM ('payment', 'reversal');
CREATE TYPE public.settlement_status AS ENUM ('pending', 'completed', 'cancelled');
CREATE TYPE public.chore_frequency AS ENUM ('once', 'daily', 'weekly', 'monthly');
CREATE TYPE public.chore_status AS ENUM ('pending', 'completed');
