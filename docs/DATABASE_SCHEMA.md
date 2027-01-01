# KosMate — Database Schema, ERD & RLS Design

**Mesin Database:** PostgreSQL (Supabase)  
**Versi Dokumen:** 1.2 (Final Pre-Implementation Specification)  
**Tanggal:** 26 Desember 2026  
**Dokumen Pendamping:** [FINANCIAL_LEDGER_RULES.md](./FINANCIAL_LEDGER_RULES.md) · [SECURITY_REVIEW.md](./SECURITY_REVIEW.md)

---

## 1. Prinsip Desain Database

1. **Multi-Tenant Defense-in-Depth Berbasis `household_id`:** Setiap entitas operasional memiliki kolom `household_id`, composite foreign key `(id, household_id)` / `(household_id, user_id)`, RLS `TO authenticated`, serta verifikasi keanggotaan aktif pada RPC dan Server Actions. *(Batasan nyata RLS diuraikan di [SECURITY_REVIEW.md](./SECURITY_REVIEW.md)).*
2. **Primary Key UUID & Schema Isolation:** Seluruh tabel utama memakai `UUID DEFAULT gen_random_uuid()` (kecuali `profiles.id` & `profile_sensitive_details.user_id`). Helper internal & trigger diletakkan di schema **`private`** (dikecualikan dari PostgREST `schemas = ["public"]`).
3. **Presisi Moneter Integer (`BIGINT` + `percentage_bps`) — Single Source of Configuration:** Nominal uang disimpan sebagai `BIGINT` satuan integer **Rupiah (Rp 1)** dengan batas maksimum dari satu fungsi konfigurasi **`private.max_transaction_amount_idr()` (`50000000` / `Rp 50.000.000`)**. Persentase disimpan sebagai integer *basis points* `percentage_bps INTEGER` (`0..10000`, `10000 = 100.00%`).
4. **Immutability & Single-Source-of-Truth Ledger:**
   - Tidak ada `DELETE` permanen pada `expenses`, `expense_shares`, `settlements`, dan `audit_logs`.
   - Edit pengeluaran memakai rantai versi (`'superseded'` → baris `'active'` baru); penghapusan memakai `'voided'`; koreksi settlement `'completed'` memakai baris kompensasi `entry_type = 'reversal'`.
   - `expense_shares` **tidak** memiliki kolom boolean `is_paid`. `settlements` membedakan efek `'completed'` (`confirmed_balance`) dari reservasi `'pending'` (`pending_out`/`pending_in`).
   - Settlement `'pending'` > 72 jam **tidak pernah** auto-expire/auto-cancel; diselesaikan manual dengan fitur pengingat (`last_reminded_at`) dan eskalasi admin (`escalated_at`, `escalated_by`, `escalation_note`).
5. **Privasi Kolom Sensitif & Avatar Inisial MVP:** `phone`, `payment_info`, dan `active_household_id` dipisahkan ke `public.profile_sensitive_details` (RLS *self-only*) agar mantan anggota maupun rekan satu kos tidak dapat mengintip UUID household lain ataupun kontak pribadi. Upload avatar ditunda dari MVP (UI memakai inisial nama; kolom `avatar_url` dan bucket `avatars` tidak dibuat pada MVP).
6. **Standar Waktu:** Timestamp audit disimpan sebagai `TIMESTAMPTZ` (UTC); tanggal akuntansi (`expense_date`, `payment_date`, `scheduled_date`) disimpan sebagai `DATE` menurut `households.timezone` (default `Asia/Jakarta`).
7. **Operasi Multi-Tabel Atomik & Lock:** Mutasi finansial & perubahan keanggotaan mengambil `private.acquire_household_ledger_lock(p_household_id)` sebelum membaca saldo atau menulis transaksi.

---

## 2. Entity Relationship Diagram (ERD)

```mermaid
erDiagram
    profiles {
        uuid id PK
        text full_name
        timestamptz created_at
        timestamptz updated_at
    }

    profile_sensitive_details {
        uuid user_id PK
        text phone
        text payment_info
        uuid active_household_id FK
        contact_visibility_type phone_visibility
        payment_visibility_type payment_info_visibility
        timestamptz created_at
        timestamptz updated_at
    }

    households {
        uuid id PK
        text name
        text description
        text address
        text timezone
        uuid created_by FK
        timestamptz created_at
        timestamptz updated_at
    }

    household_members {
        uuid id PK
        uuid household_id FK
        uuid user_id FK
        household_role role
        member_status status
        timestamptz joined_at
        timestamptz left_at
        timestamptz created_at
        timestamptz updated_at
    }

    household_invitations {
        uuid id PK
        uuid household_id FK
        text code_hash UK
        text code_hint
        text token_hash UK
        text invited_email
        household_role role
        invitation_status status
        integer max_uses
        integer use_count
        uuid created_by FK
        uuid accepted_by FK
        uuid revoked_by FK
        timestamptz expires_at
        timestamptz accepted_at
        timestamptz revoked_at
        timestamptz created_at
        timestamptz updated_at
    }

    expenses {
        uuid id PK
        uuid household_id FK
        text title
        expense_category category
        bigint amount
        uuid paid_by FK
        split_method_type split_method
        date expense_date
        text notes
        expense_status status
        integer version
        uuid root_expense_id FK
        uuid amends_expense_id FK
        uuid superseded_by_id FK
        uuid created_by FK
        uuid voided_by FK
        timestamptz voided_at
        text void_reason
        timestamptz created_at
        timestamptz updated_at
    }

    expense_shares {
        uuid id PK
        uuid expense_id FK
        uuid household_id FK
        uuid user_id FK
        bigint share_amount
        integer percentage_bps
        timestamptz created_at
    }

    settlements {
        uuid id PK
        uuid household_id FK
        settlement_entry_type entry_type
        uuid reversal_of_id FK
        uuid payer_id FK
        uuid payee_id FK
        bigint amount
        settlement_status status
        date payment_date
        text payment_method
        text notes
        uuid idempotency_key UK
        uuid created_by FK
        uuid confirmed_by FK
        timestamptz confirmed_at
        uuid cancelled_by FK
        timestamptz cancelled_at
        text cancel_reason
        uuid reversed_by FK
        timestamptz reversed_at
        text reversal_reason
        timestamptz last_reminded_at
        timestamptz escalated_at
        uuid escalated_by FK
        text escalation_note
        timestamptz created_at
        timestamptz updated_at
    }

    chores {
        uuid id PK
        uuid household_id FK
        text title
        text description
        chore_frequency frequency
        boolean is_active
        uuid created_by FK
        timestamptz created_at
        timestamptz updated_at
    }

    chore_assignments {
        uuid id PK
        uuid household_id FK
        uuid chore_id FK
        uuid assigned_to FK
        date scheduled_date
        timestamptz due_at
        chore_status status
        timestamptz completed_at
        uuid completed_by FK
        text notes
        timestamptz created_at
        timestamptz updated_at
    }

    audit_logs {
        uuid id PK
        uuid household_id FK
        uuid actor_id FK
        text action
        text entity_type
        uuid entity_id
        jsonb before_state
        jsonb after_state
        text reason
        timestamptz created_at
    }

    profiles ||--|| profile_sensitive_details : "owns_privacy"
    profiles ||--o{ household_members : "joins"
    households ||--o{ household_members : "has"
    household_members ||--o{ expenses : "paid_by"
    household_members ||--o{ expense_shares : "owes"
    household_members ||--o{ settlements : "payer_or_payee"
    household_members ||--o{ chore_assignments : "assigned_to"
    profiles |o--o{ households : "creates"
    households ||--o{ household_invitations : "issues"
    profiles ||--o{ household_invitations : "creates"
    households ||--o{ expenses : "records"
    expenses ||--|{ expense_shares : "splits_into"
    expenses |o--o| expenses : "amends_or_supersedes"
    households ||--o{ settlements : "tracks"
    settlements |o--o| settlements : "reversed_by"
    households ||--o{ chores : "defines"
    chores ||--o{ chore_assignments : "schedules"
    households ||--o{ audit_logs : "records_events"
    profiles |o--o{ audit_logs : "performs"
```

---

## 3. Schema Isolasi, Konfigurasi Tunggal & Tipe Enum PostgreSQL

```sql
-- Migration: 00001_schemas_enums_and_config.sql
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE SCHEMA IF NOT EXISTS private; -- Dikecualikan dari PostgREST schemas = ["public"]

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
```

---

## 4. DDL Lengkap Sebelas Tabel (Urutan Linear Tanpa Siklus `ALTER TABLE`)

```sql
-- Migration: 00002_core_tables_and_constraints.sql

-- 1. profiles (identitas dasar publik intra-kos; TANPA PII & TANPA avatar_url pada MVP)
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) >= 2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. households (kelompok kos / kontrakan)
CREATE TABLE public.households (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 100),
  description TEXT CHECK (description IS NULL OR char_length(description) <= 500),
  address TEXT CHECK (address IS NULL OR char_length(address) <= 300),
  timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta' CHECK (char_length(trim(timezone)) BETWEEN 3 AND 64),
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. profile_sensitive_details (RLS self-only; active_household_id tidak bocor ke rekan kos)
CREATE TABLE public.profile_sensitive_details (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  phone TEXT CHECK (phone IS NULL OR char_length(trim(phone)) BETWEEN 8 AND 24),
  payment_info TEXT CHECK (payment_info IS NULL OR char_length(trim(payment_info)) <= 200),
  active_household_id UUID REFERENCES public.households(id) ON DELETE SET NULL,
  phone_visibility public.contact_visibility_type NOT NULL DEFAULT 'private',
  payment_info_visibility public.payment_visibility_type NOT NULL DEFAULT 'household_active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. household_members (M:N pengguna <-> kelompok kos; target composite FK seluruh modul)
CREATE TABLE public.household_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  role public.household_role NOT NULL DEFAULT 'member',
  status public.member_status NOT NULL DEFAULT 'active',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  left_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT household_members_unique UNIQUE (household_id, user_id),
  CONSTRAINT household_members_left_at_check CHECK (
    (status = 'active' AND left_at IS NULL) OR
    (status = 'inactive' AND left_at IS NOT NULL)
  )
);

-- 5. household_invitations (hanya simpan hash SHA-256 kode & token; plaintext tampil sekali)
CREATE TABLE public.household_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  code_hint TEXT NOT NULL CHECK (char_length(trim(code_hint)) BETWEEN 4 AND 20),
  token_hash TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  invited_email TEXT CHECK (invited_email IS NULL OR char_length(trim(invited_email)) BETWEEN 5 AND 254),
  role public.household_role NOT NULL DEFAULT 'member',
  status public.invitation_status NOT NULL DEFAULT 'pending',
  max_uses INTEGER NOT NULL DEFAULT 1 CHECK (max_uses >= 1 AND max_uses <= 50),
  use_count INTEGER NOT NULL DEFAULT 0 CHECK (use_count >= 0 AND use_count <= max_uses),
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  accepted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  revoked_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. expenses (immutable versioned ledger: active | superseded | voided; TANPA DELETE)
CREATE TABLE public.expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 2 AND 150),
  category public.expense_category NOT NULL DEFAULT 'other',
  amount BIGINT NOT NULL CHECK (amount > 0 AND amount <= private.max_transaction_amount_idr()),
  paid_by UUID NOT NULL,
  split_method public.split_method_type NOT NULL DEFAULT 'equal',
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 1000),
  status public.expense_status NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  root_expense_id UUID NOT NULL,
  amends_expense_id UUID UNIQUE,
  superseded_by_id UUID UNIQUE,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  voided_by UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  voided_at TIMESTAMPTZ,
  void_reason TEXT CHECK (void_reason IS NULL OR char_length(trim(void_reason)) BETWEEN 3 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT expenses_id_household_unique UNIQUE (id, household_id),
  CONSTRAINT expenses_paid_by_member_fk
    FOREIGN KEY (household_id, paid_by)
    REFERENCES public.household_members(household_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT expenses_root_household_fk
    FOREIGN KEY (root_expense_id, household_id)
    REFERENCES public.expenses(id, household_id) ON DELETE RESTRICT,
  CONSTRAINT expenses_amends_household_fk
    FOREIGN KEY (amends_expense_id, household_id)
    REFERENCES public.expenses(id, household_id) ON DELETE RESTRICT,
  CONSTRAINT expenses_superseded_household_fk
    FOREIGN KEY (superseded_by_id, household_id)
    REFERENCES public.expenses(id, household_id) ON DELETE RESTRICT,
  CONSTRAINT expenses_lifecycle_check CHECK (
    (status = 'active' AND voided_at IS NULL AND superseded_by_id IS NULL) OR
    (status = 'superseded' AND voided_at IS NOT NULL AND voided_by IS NOT NULL AND superseded_by_id IS NOT NULL) OR
    (status = 'voided' AND voided_at IS NOT NULL AND voided_by IS NOT NULL AND void_reason IS NOT NULL AND superseded_by_id IS NULL)
  )
);

-- 7. expense_shares (immutable per versi expense; TANPA is_paid, UPDATE, maupun DELETE)
CREATE TABLE public.expense_shares (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id UUID NOT NULL,
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  share_amount BIGINT NOT NULL CHECK (share_amount >= 0 AND share_amount <= private.max_transaction_amount_idr()),
  percentage_bps INTEGER CHECK (percentage_bps IS NULL OR (percentage_bps >= 0 AND percentage_bps <= 10000)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT expense_shares_expense_household_fk
    FOREIGN KEY (expense_id, household_id)
    REFERENCES public.expenses(id, household_id) ON DELETE RESTRICT,
  CONSTRAINT expense_shares_member_fk
    FOREIGN KEY (household_id, user_id)
    REFERENCES public.household_members(household_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT expense_shares_unique_member UNIQUE (expense_id, user_id)
);

-- 8. settlements (satu-satunya ledger pembayaran; mendukung payment, reversal, pengingat & eskalasi)
CREATE TABLE public.settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  entry_type public.settlement_entry_type NOT NULL DEFAULT 'payment',
  reversal_of_id UUID UNIQUE,
  payer_id UUID NOT NULL,
  payee_id UUID NOT NULL,
  amount BIGINT NOT NULL CHECK (amount > 0 AND amount <= private.max_transaction_amount_idr()),
  status public.settlement_status NOT NULL DEFAULT 'pending',
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  payment_method TEXT CHECK (payment_method IS NULL OR char_length(payment_method) <= 50),
  notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 500),
  idempotency_key UUID NOT NULL UNIQUE,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  confirmed_by UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  confirmed_at TIMESTAMPTZ,
  cancelled_by UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  cancelled_at TIMESTAMPTZ,
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR char_length(trim(cancel_reason)) BETWEEN 3 AND 500),
  reversed_by UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  reversed_at TIMESTAMPTZ,
  reversal_reason TEXT CHECK (reversal_reason IS NULL OR char_length(trim(reversal_reason)) BETWEEN 3 AND 500),
  last_reminded_at TIMESTAMPTZ,
  escalated_at TIMESTAMPTZ,
  escalated_by UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  escalation_note TEXT CHECK (escalation_note IS NULL OR char_length(trim(escalation_note)) BETWEEN 3 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT settlements_id_household_unique UNIQUE (id, household_id),
  CONSTRAINT settlements_reversal_household_fk
    FOREIGN KEY (reversal_of_id, household_id)
    REFERENCES public.settlements(id, household_id) ON DELETE RESTRICT,
  CONSTRAINT settlements_payer_member_fk
    FOREIGN KEY (household_id, payer_id)
    REFERENCES public.household_members(household_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT settlements_payee_member_fk
    FOREIGN KEY (household_id, payee_id)
    REFERENCES public.household_members(household_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT settlements_distinct_parties CHECK (payer_id <> payee_id),
  CONSTRAINT settlements_entry_type_check CHECK (
    (entry_type = 'payment' AND reversal_of_id IS NULL) OR
    (entry_type = 'reversal' AND reversal_of_id IS NOT NULL AND status = 'completed')
  ),
  CONSTRAINT settlements_status_audit_check CHECK (
    (status = 'pending' AND confirmed_at IS NULL AND cancelled_at IS NULL) OR
    (status = 'completed' AND confirmed_at IS NOT NULL AND confirmed_by IS NOT NULL AND cancelled_at IS NULL) OR
    (status = 'cancelled' AND cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL AND confirmed_at IS NULL)
  ),
  CONSTRAINT settlements_escalation_check CHECK (
    (escalated_at IS NULL AND escalated_by IS NULL AND escalation_note IS NULL) OR
    (escalated_at IS NOT NULL AND escalated_by IS NOT NULL AND escalation_note IS NOT NULL)
  )
);

-- 9. chores (definisi master tugas rumah / piket)
CREATE TABLE public.chores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 2 AND 120),
  description TEXT CHECK (description IS NULL OR char_length(description) <= 500),
  frequency public.chore_frequency NOT NULL DEFAULT 'weekly',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chores_id_household_unique UNIQUE (id, household_id)
);

-- 10. chore_assignments (penjadwalan unik per siklus & riwayat pelaksanaan piket)
CREATE TABLE public.chore_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  chore_id UUID NOT NULL,
  assigned_to UUID NOT NULL,
  scheduled_date DATE NOT NULL,
  due_at TIMESTAMPTZ NOT NULL,
  status public.chore_status NOT NULL DEFAULT 'pending',
  completed_at TIMESTAMPTZ,
  completed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chore_assignments_chore_household_fk
    FOREIGN KEY (chore_id, household_id)
    REFERENCES public.chores(id, household_id) ON DELETE CASCADE,
  CONSTRAINT chore_assignments_member_fk
    FOREIGN KEY (household_id, assigned_to)
    REFERENCES public.household_members(household_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT chore_assignments_unique_cycle UNIQUE (chore_id, scheduled_date),
  CONSTRAINT chore_assignments_completion_check CHECK (
    (status = 'pending' AND completed_at IS NULL) OR
    (status = 'completed' AND completed_at IS NOT NULL)
  )
);

-- 11. audit_logs (append-only; tanpa PII sensitif atau raw token undangan)
CREATE TABLE public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (char_length(trim(action)) BETWEEN 3 AND 80),
  entity_type TEXT NOT NULL CHECK (char_length(trim(entity_type)) BETWEEN 2 AND 40),
  entity_id UUID NOT NULL,
  before_state JSONB,
  after_state JSONB,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

## 5. Indexes & Optimasi Kueri

```sql
-- Migration: 00003_indexes_and_triggers.sql

-- Optimasi RLS & Membership Lookup
CREATE INDEX idx_hm_user_status ON public.household_members(user_id, status);
CREATE INDEX idx_hm_household_status ON public.household_members(household_id, status);

-- Optimasi Validasi Undangan
CREATE INDEX idx_invitations_household_status ON public.household_invitations(household_id, status);
CREATE INDEX idx_invitations_expires_at ON public.household_invitations(expires_at) WHERE status = 'pending';

-- Optimasi Pengeluaran & Laporan Bulanan (partial/composite index status aktif + composite FK)
CREATE INDEX idx_expenses_hh_status_date ON public.expenses(household_id, status, expense_date DESC);
CREATE INDEX idx_expenses_hh_active_cat_date ON public.expenses(household_id, category, expense_date DESC) WHERE status = 'active';
CREATE INDEX idx_expenses_root_version ON public.expenses(root_expense_id, version DESC);
CREATE INDEX idx_expenses_hh_paid_by ON public.expenses(household_id, paid_by);

-- Optimasi Pembagian Tagihan
CREATE INDEX idx_expense_shares_expense_hh ON public.expense_shares(expense_id, household_id);
CREATE INDEX idx_expense_shares_hh_user ON public.expense_shares(household_id, user_id);

-- Optimasi Ledger, Riwayat & Eskalasi Settlement
CREATE INDEX idx_settlements_hh_status_date ON public.settlements(household_id, status, payment_date DESC);
CREATE INDEX idx_settlements_pending_hh ON public.settlements(household_id, payer_id, payee_id) WHERE status = 'pending';
CREATE INDEX idx_settlements_pending_escalated ON public.settlements(household_id, escalated_at DESC) WHERE status = 'pending' AND escalated_at IS NOT NULL;
CREATE INDEX idx_settlements_hh_payer ON public.settlements(household_id, payer_id);
CREATE INDEX idx_settlements_hh_payee ON public.settlements(household_id, payee_id);

-- Optimasi Jadwal Piket & Indikator Overdue
CREATE INDEX idx_chores_hh_active ON public.chores(household_id, is_active);
CREATE INDEX idx_chore_assign_hh_status_due ON public.chore_assignments(household_id, status, due_at ASC);
CREATE INDEX idx_chore_assign_hh_user_status_due ON public.chore_assignments(household_id, assigned_to, status, due_at ASC);

-- Optimasi Audit Logs
CREATE INDEX idx_audit_logs_hh_created ON public.audit_logs(household_id, created_at DESC);
CREATE INDEX idx_audit_logs_entity ON public.audit_logs(household_id, entity_type, entity_id);
```

---

## 6. Triggers & Helper Functions (`private` Schema, `SET search_path = ''`)

```sql
-- Auto-create public.profiles & public.profile_sensitive_details saat signup (tanpa avatar_url)
CREATE OR REPLACE FUNCTION private.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name)
  VALUES (
    NEW.id,
    COALESCE(NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data ->> 'full_name'), ''), pg_catalog.split_part(NEW.email, '@', 1))
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profile_sensitive_details (user_id)
  VALUES (NEW.id)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

-- Helper internal validasi konflik reservasi pending settlement (dipanggil di bawah lock)
CREATE OR REPLACE FUNCTION private.assert_no_pending_settlement_conflict(p_household_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.household_member_balances b
    WHERE b.household_id = p_household_id
      AND (
        b.pending_out > GREATEST(0::BIGINT, -b.confirmed_balance)
        OR b.pending_in > GREATEST(0::BIGINT, b.confirmed_balance)
      )
  ) THEN
    RAISE EXCEPTION 'PENDING_SETTLEMENT_CONFLICT';
  END IF;
END;
$$;

-- Trigger audit otomatis untuk mutasi langsung admin pada households & household_invitations
CREATE OR REPLACE FUNCTION private.trg_audit_admin_tables()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_action TEXT;
  v_before JSONB;
  v_after JSONB;
BEGIN
  IF TG_TABLE_NAME = 'households' AND TG_OP = 'UPDATE' THEN
    v_action := 'household.updated';
    v_before := pg_catalog.jsonb_build_object('name', OLD.name, 'timezone', OLD.timezone);
    v_after := pg_catalog.jsonb_build_object('name', NEW.name, 'timezone', NEW.timezone);
    INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, before_state, after_state)
    VALUES (NEW.id, (SELECT auth.uid()), v_action, 'household', NEW.id, v_before, v_after);
  ELSIF TG_TABLE_NAME = 'household_invitations' THEN
    IF TG_OP = 'INSERT' THEN
      v_action := 'invitation.created';
      v_after := pg_catalog.jsonb_build_object('code_hint', NEW.code_hint, 'role', NEW.role, 'max_uses', NEW.max_uses, 'expires_at', NEW.expires_at);
      INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, after_state)
      VALUES (NEW.household_id, (SELECT auth.uid()), v_action, 'invitation', NEW.id, v_after);
    ELSIF TG_OP = 'UPDATE' AND OLD.status = 'pending' AND NEW.status = 'revoked' THEN
      v_action := 'invitation.revoked';
      v_before := pg_catalog.jsonb_build_object('code_hint', OLD.code_hint, 'status', OLD.status);
      v_after := pg_catalog.jsonb_build_object('code_hint', NEW.code_hint, 'status', NEW.status);
      INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, before_state, after_state)
      VALUES (NEW.household_id, (SELECT auth.uid()), v_action, 'invitation', NEW.id, v_before, v_after);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
```

*(Trigger `public.handle_updated_at()`, `private.prevent_immutable_ledger_delete_or_mutation()`, `on_auth_user_created`, `private.is_household_member(uuid)`, `private.is_household_admin(uuid)`, dan `private.acquire_household_ledger_lock(uuid)` tetap aktif dengan `SET search_path = ''` dan referensi schema-qualified. Pada `00004_rls_and_privileges.sql`, `authenticated` memperoleh `GRANT USAGE ON SCHEMA private` + `GRANT EXECUTE` **hanya** pada `is_household_member`, `is_household_admin`, dan `max_transaction_amount_idr` agar evaluasi RLS & CHECK constraint berhasil tanpa membuka akses HTTP PostgREST.)*

---

## 7. Kebijakan Row Level Security (RLS) & Storage

Seluruh kebijakan menggunakan klausul eksplisit **`TO authenticated`** (bukan `auth.role()` yang telah deprecated) serta `USING` + `WITH CHECK` pada setiap `UPDATE`.

```sql
-- Migration: 00004_rls_policies.sql
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_sensitive_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.households ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.household_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.household_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chore_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- 1. profiles (tanpa PII; rekan aktif satu household saja)
CREATE POLICY "profiles_select_self_or_comember" ON public.profiles
  FOR SELECT TO authenticated
  USING (
    id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.household_members hm_me
      JOIN public.household_members hm_other
        ON hm_me.household_id = hm_other.household_id
      WHERE hm_me.user_id = (SELECT auth.uid())
        AND hm_me.status = 'active'
        AND hm_other.user_id = profiles.id
    )
  );
CREATE POLICY "profiles_update_self" ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()))
  WITH CHECK (id = (SELECT auth.uid()));

-- 1b. profile_sensitive_details (STRICT self-only; rekan aktif lewat get_household_member_directory)
CREATE POLICY "psd_select_self" ON public.profile_sensitive_details
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY "psd_insert_self" ON public.profile_sensitive_details
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY "psd_update_self" ON public.profile_sensitive_details
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

-- 2. households
CREATE POLICY "households_select_member" ON public.households
  FOR SELECT TO authenticated USING ((SELECT private.is_household_member(id)));
CREATE POLICY "households_update_admin" ON public.households
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_household_admin(id)))
  WITH CHECK ((SELECT private.is_household_admin(id)));

-- 3. household_members (READ-ONLY langsung; perubahan role & keluar/nonaktif WAJIB lewat RPC)
CREATE POLICY "hm_select_member" ON public.household_members
  FOR SELECT TO authenticated USING ((SELECT private.is_household_member(household_id)));

-- 4. household_invitations (hanya admin; tanpa DELETE permanen — gunakan status='revoked')
CREATE POLICY "inv_select_admin" ON public.household_invitations
  FOR SELECT TO authenticated USING ((SELECT private.is_household_admin(household_id)));
CREATE POLICY "inv_insert_admin" ON public.household_invitations
  FOR INSERT TO authenticated WITH CHECK (
    (SELECT private.is_household_admin(household_id))
    AND created_by = (SELECT auth.uid())
  );
CREATE POLICY "inv_update_admin" ON public.household_invitations
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_household_admin(household_id)))
  WITH CHECK (
    (SELECT private.is_household_admin(household_id))
    AND status IN ('pending', 'revoked')
  );

-- 5-7 & 10. Tabel finansial & audit: READ-ONLY langsung (tanpa INSERT/UPDATE/DELETE langsung)
CREATE POLICY "expenses_select_member" ON public.expenses
  FOR SELECT TO authenticated USING ((SELECT private.is_household_member(household_id)));
CREATE POLICY "shares_select_member" ON public.expense_shares
  FOR SELECT TO authenticated USING ((SELECT private.is_household_member(household_id)));
CREATE POLICY "settlements_select_member" ON public.settlements
  FOR SELECT TO authenticated USING ((SELECT private.is_household_member(household_id)));
CREATE POLICY "audit_logs_select_member" ON public.audit_logs
  FOR SELECT TO authenticated USING ((SELECT private.is_household_member(household_id)));

-- 8. chores
CREATE POLICY "chores_select_member" ON public.chores
  FOR SELECT TO authenticated USING ((SELECT private.is_household_member(household_id)));
CREATE POLICY "chores_insert_admin" ON public.chores
  FOR INSERT TO authenticated WITH CHECK (
    (SELECT private.is_household_admin(household_id))
    AND created_by = (SELECT auth.uid())
  );
CREATE POLICY "chores_update_admin" ON public.chores
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_household_admin(household_id)))
  WITH CHECK ((SELECT private.is_household_admin(household_id)));
CREATE POLICY "chores_delete_admin" ON public.chores
  FOR DELETE TO authenticated USING ((SELECT private.is_household_admin(household_id)));

-- 9. chore_assignments
CREATE POLICY "chore_assign_select_member" ON public.chore_assignments
  FOR SELECT TO authenticated USING ((SELECT private.is_household_member(household_id)));
CREATE POLICY "chore_assign_insert_admin" ON public.chore_assignments
  FOR INSERT TO authenticated WITH CHECK ((SELECT private.is_household_admin(household_id)));
CREATE POLICY "chore_assign_update_assignee_or_admin" ON public.chore_assignments
  FOR UPDATE TO authenticated
  USING (
    (SELECT private.is_household_member(household_id))
    AND (assigned_to = (SELECT auth.uid()) OR (SELECT private.is_household_admin(household_id)))
  )
  WITH CHECK (
    (SELECT private.is_household_member(household_id))
    AND (assigned_to = (SELECT auth.uid()) OR (SELECT private.is_household_admin(household_id)))
  );
CREATE POLICY "chore_assign_delete_admin" ON public.chore_assignments
  FOR DELETE TO authenticated USING ((SELECT private.is_household_admin(household_id)));
```

Kebijakan `GRANT`/`REVOKE` lengkap (termasuk akses `USAGE` schema `private` khusus helper RLS) terdokumentasi di [SECURITY_REVIEW.md](./SECURITY_REVIEW.md). Upload file avatar ditunda dari MVP (tidak ada bucket `avatars` pada migrasi MVP).

---

## 8. Kontrak Lengkap Seluruh 14 RPC & View Saldo

Seluruh RPC berada di `00005_views_and_household_rpcs.sql` dan `00006_financial_ledger_rpcs.sql`. Setiap RPC wajib memeriksa `auth.uid() IS NOT NULL`, memakai `SET search_path = ''`, referensi *schema-qualified*, dan mencatat audit log bila bermakna bisnis/finansial.

### 8.1 Kontrak 5-Bagian (Input, Output, Otorisasi, Validasi, Locking)

| # | Nama RPC | Input | Output | Otorisasi | Validasi Kritis | Strategi Locking |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `create_household_with_admin` | `p_name text`, `p_description text`, `p_address text`, `p_timezone text`, `p_idempotency_key uuid DEFAULT NULL` | `TABLE(household_id uuid, replayed boolean)` | `auth.uid() IS NOT NULL` | `name` 2..100 char (collapsed ASCII whitespace); `timezone` valid di `pg_timezone_names`; `idempotency_key` mismatch -> `IDEMPOTENCY_KEY_CONFLICT`; duplikat aktif 60 detik via `pg_catalog.now()` -> `DUPLICATE_HOUSEHOLD_REQUEST` | `private.acquire_user_household_create_lock(v_uid)` (`pg_advisory_xact_lock`, seed `202602`); persisten di `private.household_creation_idempotency`; atomik 1 transaksi termasuk `active_household_id` + audit `household.created`. |
| 2 | `accept_household_invitation` | `p_token_hash text`, `p_code_hash text` | `TABLE(household_id uuid, role household_role)` | `auth.uid() IS NOT NULL` | Tepat satu hash non-null (64 hex); single-use strict (`max_uses = 1`, `use_count < 1`); `status='pending'` (membedakan `INVITATION_REVOKED (INVITATION_NOT_ACTIVE)` vs `INVITATION_ALREADY_USED (INVITATION_NOT_ACTIVE)`); `expires_at > now()`; bila `invited_email IS NOT NULL`, wajib cocok dengan email `auth.users` caller (`FORBIDDEN_EMAIL_MISMATCH`); tolak bila sudah anggota `active` | `SELECT ... FROM household_invitations ... FOR UPDATE` + `acquire_household_ledger_lock` + audit `invitation.accepted`. |
| 15 | `create_household_invitation` | `p_household_id uuid`, `p_code_hash text`, `p_code_hint text`, `p_token_hash text`, `p_role household_role DEFAULT 'member'`, `p_invited_email text DEFAULT NULL`, `p_expires_in_hours integer DEFAULT 168` | `TABLE(invitation_id uuid, expires_at timestamptz)` | Active household `admin` (`FORBIDDEN_ADMIN_ONLY`) | `code_hash` & `token_hash` 64-hex lowercase & berbeda; `code_hint` 4..20 char bermasker (`[•*]`); `p_expires_in_hours` `1..720` (hitung via `pg_catalog.now()`); tolak bila `invited_email` sudah menjadi anggota aktif (`INVITEE_ALREADY_ACTIVE_MEMBER`); single-use strict `max_uses = 1` | Atomik 1 transaksi + trigger `trg_invitations_guard` & `trg_invitations_audit` (`invitation.created`). |
| 16 | `revoke_household_invitation` | `p_household_id uuid`, `p_invitation_id uuid` | `TABLE(invitation_id uuid, status invitation_status, revoked_at timestamptz)` | Active household `admin` (`FORBIDDEN_ADMIN_ONLY`) | Baris wajib cocok `(id, household_id)` (`INVITATION_NOT_FOUND`), `status = 'pending'` (`INVITATION_ALREADY_FINALIZED`), belum kedaluwarsa (`INVITATION_EXPIRED`) | `FOR UPDATE` + trigger `trg_invitations_audit` (`invitation.revoked`). |
| 17 | `preview_household_invitation` | `p_token_hash text`, `p_code_hash text` | `TABLE(preview_status text, household_id uuid, household_name text, household_timezone text, assigned_role household_role, inviter_name text, expires_at timestamptz, email_restricted boolean)` | `auth.uid() IS NOT NULL` | XOR hash 64-hex; **privacy-strict:** seluruh metadata household/inviter bernilai `NULL` pada `not_found`, `revoked`, `already_used`, `expired`, `email_mismatch`; `household_id = NULL` pada status `valid` (hanya ditampilkan pada `already_member`) | Read-only snapshot (`STABLE`). |
| 3 | `update_household_member_role` | `p_household_id uuid`, `p_target_user_id uuid`, `p_new_role household_role` | `TABLE(user_id uuid, role household_role)` | Active household `admin` | Target wajib anggota `active`; cegah demote admin terakhir (`LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE`) | `private.acquire_household_ledger_lock(p_household_id)` + audit `member.role_changed`. |
| 4 | `deactivate_or_leave_member` | `p_household_id uuid`, `p_target_user_id uuid` | `TABLE(user_id uuid, status member_status, left_at timestamptz)` | Self (`auth.uid() = p_target_user_id`) atau active `admin` | Target `active`; `confirmed_balance = 0`, `pending_out = 0`, `pending_in = 0`; bukan admin terakhir | `private.acquire_household_ledger_lock(p_household_id)` + audit `member.deactivated`. |
| 5 | `get_household_member_directory` | `p_household_id uuid` | `TABLE(user_id uuid, full_name text, role household_role, status member_status, joined_at timestamptz, phone text, payment_info text)` | Caller wajib anggota **`active`** di `p_household_id` | Masking kolom `phone`/`payment_info` hanya untuk anggota `active` sesuai `phone_visibility` & `payment_info_visibility` (mantan anggota selalu `NULL`) | Read-only snapshot (`STABLE`). |
| 6 | `complete_chore_and_schedule_next` | `p_assignment_id uuid`, `p_notes text` | `TABLE(completed_assignment_id uuid, next_assignment_id uuid)` | `SECURITY DEFINER` (`SET search_path = ''`): active member & (`assigned_to = auth.uid()` atau active `admin`) — diperlukan agar `member` non-admin dapat menjadwalkan siklus berulang berikutnya tanpa membuka `INSERT` langsung ke `chore_assignments` | Baris harus `status='pending'`; untuk `daily/weekly/monthly` yang `is_active=true`, buat siklus berikutnya `ON CONFLICT (chore_id, scheduled_date) DO NOTHING` | `FOR UPDATE` pada baris `chore_assignments`. |
| 7 | `create_expense_with_shares` | `p_household_id uuid`, `p_title text`, `p_category expense_category`, `p_amount bigint`, `p_paid_by uuid`, `p_split_method split_method_type`, `p_expense_date date`, `p_notes text`, `p_shares jsonb` | `TABLE(expense_id uuid, version integer)` | Active member di `p_household_id` | `0 < p_amount <= private.max_transaction_amount_idr()`; `expense_date <= today_in_tz + 1`; `paid_by` & seluruh `user_id` share adalah anggota `active`; unik per peserta; `share_amount >= 0`; `SUM(share_amount) = p_amount`; bila `percentage`, `SUM(percentage_bps) = 10000`; **Conditional Blocking:** pasca-insert wajib lolos `private.assert_no_pending_settlement_conflict(p_household_id)` (rollback `PENDING_SETTLEMENT_CONFLICT` bila melanggar reservasi `pending`, tanpa membatalkan `pending`) | `private.acquire_household_ledger_lock(p_household_id)` + `assert_no_pending_settlement_conflict` + audit `expense.created`. |
| 8 | `amend_expense_with_shares` | `p_expense_id uuid`, `p_title text`, `p_category expense_category`, `p_amount bigint`, `p_paid_by uuid`, `p_split_method split_method_type`, `p_expense_date date`, `p_notes text`, `p_amend_reason text`, `p_shares jsonb` | `TABLE(new_expense_id uuid, previous_expense_id uuid, version integer)` | Active member & (`old.created_by = auth.uid()` atau active `admin`) | `old.status='active'`; `p_amend_reason` 3..500 char; seluruh validasi nominal & shares sama seperti #7; **urutan wajib:** (1) `INSERT` baris baru `active` (`amends_expense_id = old.id`), (2) `INSERT` shares baru, (3) `UPDATE` baris lama `status='superseded', superseded_by_id=new_id`, (4) panggil `assert_no_pending_settlement_conflict` | `private.acquire_household_ledger_lock(v_household_id)` + `amends_expense_id UNIQUE` + audit `expense.amended`. |
| 9 | `void_expense` | `p_expense_id uuid`, `p_reason text` | `TABLE(expense_id uuid, status expense_status, voided_at timestamptz)` | Active member & (`created_by = auth.uid()` atau active `admin`) | `status='active'`; `p_reason` 3..500 char; pasca-void lolos `assert_no_pending_settlement_conflict` | `private.acquire_household_ledger_lock(v_household_id)` + audit `expense.voided`. |
| 10 | `record_settlement` | `p_household_id uuid`, `p_payer_id uuid`, `p_payee_id uuid`, `p_amount bigint`, `p_payment_date date`, `p_payment_method text`, `p_notes text`, `p_idempotency_key uuid` | `TABLE(settlement_id uuid, status settlement_status, replayed boolean)` | Active member & (`auth.uid() = p_payer_id` atau `auth.uid() = p_payee_id`) | Idempotency cek dulu (kembalikan baris lama jika key & actor/params cocok, tolak `IDEMPOTENCY_KEY_CONFLICT` jika berbeda); `payer != payee`; kedua pihak anggota `active`; `0 < p_amount <= private.max_transaction_amount_idr()`; `payment_date <= today_in_tz + 1`; `confirmed_balance(payer) < 0` & `confirmed_balance(payee) > 0`; `p_amount <= max_settleable(payer, payee)` | `private.acquire_household_ledger_lock(p_household_id)` + `idempotency_key UNIQUE` + audit `settlement.recorded`. |
| 11 | `confirm_settlement` | `p_settlement_id uuid` | `TABLE(settlement_id uuid, status settlement_status, confirmed_at timestamptz)` | Active member & (`payee_id = auth.uid()` atau active `admin`) | `status='pending'` & `entry_type='payment'`; re-check `(-confirmed_balance(payer)) >= amount` & `confirmed_balance(payee) >= amount` | `private.acquire_household_ledger_lock(v_household_id)` + audit `settlement.confirmed`. |
| 12 | `cancel_pending_settlement` | `p_settlement_id uuid`, `p_reason text` | `TABLE(settlement_id uuid, status settlement_status, cancelled_at timestamptz)` | Active member & (`payer_id`, `payee_id`, atau active `admin`) | `status='pending'`; `p_reason` wajib 3..500 char bagi `payee_id` & `admin` (opsional bagi `payer_id`) | `private.acquire_household_ledger_lock(v_household_id)` + audit `settlement.cancelled`. |
| 13 | `reverse_completed_settlement` | `p_settlement_id uuid`, `p_reason text`, `p_idempotency_key uuid` | `TABLE(original_settlement_id uuid, reversal_settlement_id uuid, reversed_at timestamptz)` | Active member & (`payee_id = auth.uid()` atau active `admin`) | `status='completed'`, `entry_type='payment'`, `reversed_at IS NULL`; `p_reason` 3..500 char; insert baris kompensasi terbalik (`reversal_of_id = orig.id`) + stamp baris asli; lolos `assert_no_pending_settlement_conflict` | `private.acquire_household_ledger_lock(v_household_id)` + `reversal_of_id UNIQUE` + audit `settlement.reversed` (berisi actor, timestamp, reason, link original & reversal). |
| 14 | `remind_or_escalate_pending_settlement` | `p_settlement_id uuid`, `p_action text`, `p_note text` | `TABLE(settlement_id uuid, action_applied text, action_at timestamptz)` | `remind`: `payer_id`; `escalate`: `payer_id` atau `payee_id` (anggota aktif) | `status='pending'`; `remind` dibatasi maks. 1x per 24 jam (`REMIND_RATE_LIMITED`); `escalate` wajib `p_note` 3..500 char; **tidak pernah** mengubah status/reservasi | `private.acquire_household_ledger_lock(v_household_id)` + audit `settlement.reminded` / `settlement.escalated`. |

### View `public.household_member_balances` (Confirmed vs Pending Reservations)

```sql
CREATE OR REPLACE VIEW public.household_member_balances
WITH (security_invoker = true) AS
WITH members AS (
  SELECT household_id, user_id, role, status
  FROM public.household_members
),
paid_active AS (
  SELECT household_id, paid_by AS user_id, SUM(amount)::BIGINT AS total_paid
  FROM public.expenses
  WHERE status = 'active'
  GROUP BY household_id, paid_by
),
share_active AS (
  SELECT es.household_id, es.user_id, SUM(es.share_amount)::BIGINT AS total_share
  FROM public.expense_shares es
  JOIN public.expenses e ON e.id = es.expense_id AND e.household_id = es.household_id
  WHERE e.status = 'active'
  GROUP BY es.household_id, es.user_id
),
completed_out AS (
  SELECT household_id, payer_id AS user_id, SUM(amount)::BIGINT AS total_completed_out
  FROM public.settlements
  WHERE status = 'completed'
  GROUP BY household_id, payer_id
),
completed_in AS (
  SELECT household_id, payee_id AS user_id, SUM(amount)::BIGINT AS total_completed_in
  FROM public.settlements
  WHERE status = 'completed'
  GROUP BY household_id, payee_id
),
pending_out AS (
  SELECT household_id, payer_id AS user_id, SUM(amount)::BIGINT AS total_pending_out
  FROM public.settlements
  WHERE status = 'pending'
  GROUP BY household_id, payer_id
),
pending_in AS (
  SELECT household_id, payee_id AS user_id, SUM(amount)::BIGINT AS total_pending_in
  FROM public.settlements
  WHERE status = 'pending'
  GROUP BY household_id, payee_id
),
computed AS (
  SELECT
    m.household_id,
    m.user_id,
    m.role,
    m.status,
    COALESCE(pa.total_paid, 0) AS total_paid,
    COALESCE(sa.total_share, 0) AS total_share,
    COALESCE(co.total_completed_out, 0) AS total_completed_out,
    COALESCE(ci.total_completed_in, 0) AS total_completed_in,
    COALESCE(po.total_pending_out, 0) AS pending_out,
    COALESCE(pi.total_pending_in, 0) AS pending_in,
    (
      (COALESCE(pa.total_paid, 0) - COALESCE(sa.total_share, 0))
      + (COALESCE(co.total_completed_out, 0) - COALESCE(ci.total_completed_in, 0))
    )::BIGINT AS confirmed_balance
  FROM members m
  LEFT JOIN paid_active pa ON pa.household_id = m.household_id AND pa.user_id = m.user_id
  LEFT JOIN share_active sa ON sa.household_id = m.household_id AND sa.user_id = m.user_id
  LEFT JOIN completed_out co ON co.household_id = m.household_id AND co.user_id = m.user_id
  LEFT JOIN completed_in ci ON ci.household_id = m.household_id AND ci.user_id = m.user_id
  LEFT JOIN pending_out po ON po.household_id = m.household_id AND po.user_id = m.user_id
  LEFT JOIN pending_in pi ON pi.household_id = m.household_id AND pi.user_id = m.user_id
)
SELECT
  household_id,
  user_id,
  role,
  status,
  total_paid,
  total_share,
  total_completed_out,
  total_completed_in,
  confirmed_balance,
  pending_out,
  pending_in,
  (confirmed_balance + pending_out - pending_in)::BIGINT AS projected_balance,
  GREATEST(0::BIGINT, (-confirmed_balance) - pending_out) AS available_debt_to_settle,
  GREATEST(0::BIGINT, confirmed_balance - pending_in) AS available_credit_to_receive
FROM computed;
```

---

## 9. Strategi Migrasi Database (`00001`–`00006`, Eksekusi Linear dari Database Kosong)

1. `00001_schemas_enums_and_config.sql` — Schema `private`, ekstensi `pgcrypto`, fungsi konfigurasi tunggal `private.max_transaction_amount_idr()` (`50000000`), dan seluruh enum.
2. `00002_core_tables_and_constraints.sql` — Seluruh 11 tabel dalam urutan linear bebas siklus (`profiles` → `households` → `profile_sensitive_details` → `household_members` → `household_invitations` → `expenses` → `expense_shares` → `settlements` → `chores` → `chore_assignments` → `audit_logs`), lengkap dengan composite FK `household_id`, batas nominal tunggal, dan `unique_cycle` piket.
3. `00003_indexes_and_triggers.sql` — Indexes (termasuk index composite FK & eskalasi `pending`), `handle_updated_at`, trigger immutability, `private.handle_new_user`, `private.trg_audit_admin_tables`, helper `private.*` (`is_household_member`, `is_household_admin`, `acquire_household_ledger_lock`, `assert_no_pending_settlement_conflict`).
4. `00004_rls_and_privileges.sql` — RLS `TO authenticated` seluruh 11 tabel + `REVOKE/GRANT` least-privilege (termasuk `GRANT USAGE ON SCHEMA private` & `GRANT EXECUTE` selektif helper RLS, `SELECT`-only pada `household_members` & tabel finansial/audit).
5. `00005_views_and_household_rpcs.sql` — View `household_member_balances` (`security_invoker = true`) serta RPC #1–#6 (household, undangan, role/deaktivasi, direktori privasi, piket).
6. `00006_financial_ledger_rpcs.sql` — RPC #7–#14 (pengeluaran, amend/void, settlement, confirm/cancel/reverse, pengingat/eskalasi > 72 jam) + `GRANT EXECUTE` eksplisit per signature ke `authenticated`.
7. `seed.sql` *(opsional khusus pengembangan lokal, tidak dijalankan di produksi)* — Data dummy 3 penghuni.

> **Catatan MVP, Phase 1.1 (`00007`), Phase 2B (`00008`), Phase 2C Remediation (`00009`) & Phase 2D (`00010`):** Bucket Supabase Storage `avatars` dan upload foto profil **ditunda dari MVP** (tidak ada migrasi storage pada `00001`–`00010`). Pada migrasi maju `00007_phase1_audit_hardening.sql`, `UPDATE` langsung pada `public.chore_assignments` dicabut (penyelesaian tugas wajib melalui RPC #6), validasi ulang pembagian integer `equal` & Hamilton `percentage` ditambahkan di `private.insert_validated_expense_shares`, trigger penjaga `households`/`household_invitations`/`chores`/`chore_assignments` diaktifkan, dan ACL view `household_member_balances` diperketat menjadi `SELECT`-only. Selanjutnya pada migrasi maju `00008_phase2b_profile_system_column_guards.sql`, hak mutasi `authenticated` pada `public.profiles` dipersempit ke `UPDATE (full_name)` dan pada `public.profile_sensitive_details` ke `INSERT`/`UPDATE` per kolom non-sistem (mencabut `UPDATE` pada `id`, `user_id`, `created_at`, `updated_at`), constraint `full_name` diperketat menjadi `2..100` karakter, serta trigger `private.trg_guard_profiles_and_privacy()` memvalidasi format telepon, panjang `payment_info`, immutability kolom sistem, dan keanggotaan aktif sebelum mengubah `active_household_id`. Pada migrasi maju `00009_household_creation_idempotency.sql`, ditambahkan tabel persisten `private.household_creation_idempotency` (RLS aktif, default-deny `PUBLIC`/`anon`/`authenticated`, PK `(user_id, idempotency_key)`, `UNIQUE (household_id)`), index `idx_households_created_by_created_at`, helper advisory lock per user `private.acquire_user_household_create_lock(uuid)` (namespace `202602`), helper fingerprint SHA-256 deterministik (`private.encode_household_fp_field`, `private.compute_household_payload_fingerprint`, `private.compute_household_dedup_fingerprint`), serta upgrade RPC #1 `public.create_household_with_admin` menjadi 5 argumen (`p_idempotency_key UUID DEFAULT NULL`, mengembalikan `(household_id, replayed)`) dengan penghapusan signature 4-argumen lama untuk mencegah overload ambiguity PostgREST. Terakhir, pada migrasi maju `00010_household_invitation_rpcs_and_guards.sql` (tanpa tabel/kolom baru), `private.trg_guard_household_invitations()` diperketat (normalisasi & validasi `invited_email`, single-use `max_uses = 1`, batas masa berlaku maks. 30 hari), ditambahkan 3 RPC undangan (`create_household_invitation`, `revoke_household_invitation`, dan `preview_household_invitation` yang *privacy-strict*), serta `accept_household_invitation` ditingkatkan untuk memisahkan error terminal `INVITATION_REVOKED` dan `INVITATION_ALREADY_USED` dengan tetap mempertahankan substring `INVITATION_NOT_ACTIVE`.
