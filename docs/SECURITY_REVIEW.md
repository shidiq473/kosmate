# KosMate — Security Review & Database Hardening Specification

**Versi Dokumen:** 1.2 (Final Pre-Implementation Specification)  
**Tanggal:** 26 Desember 2026  
**Status:** Siap Masuk Implementasi (Menunggu Persetujuan Eksplisit)

---

## 1. Prinsip Keamanan & Batasan Nyata RLS

> **Pernyataan Penting:** Row Level Security (RLS) adalah lapisan kontrol akses baris yang kuat, namun **RLS tidak menjamin keamanan sistem secara menyeluruh**. KosMate menerapkan prinsip *defense-in-depth* karena beberapa kelas risiko **tidak** dapat ditangani oleh RLS saja:

| Keterbatasan RLS | Dampak Jika Hanya Mengandalkan RLS | Mitigasi Tambahan di KosMate |
| --- | --- | --- |
| **Bypass oleh `SECURITY DEFINER`** | Fungsi yang dijalankan sebagai pemilik tabel (mis. `postgres`) melewati RLS secara diam-diam | Batasi `SECURITY DEFINER` seminimal mungkin, pindahkan helper internal ke schema `private` (tidak terekspos PostgREST), set `SET search_path = ''`, validasi `(SELECT auth.uid())` dan membership di setiap fungsi. |
| **Kebocoran Kolom dalam Satu Baris** | RLS hanya memfilter *baris*, bukan *kolom*. Jika `payment_info` & `phone` ada di `profiles`, policy `SELECT` co-member otomatis membocorkan keduanya | Pisahkan ke tabel `public.profile_sensitive_details` dengan RLS *self-only*; akses rekan satu kos hanya lewat RPC `get_household_member_directory` yang memasking per kolom sesuai pengaturan privasi pemilik. |
| **Race Condition / Logika Bisnis** | RLS tidak bisa memvalidasi total saldo dua permintaan pembayaran bersamaan | `pg_advisory_xact_lock` tingkat household + `idempotency_key UNIQUE` + validasi saldo ulang di dalam RPC atomik. |
| **Sesi & Sisi Klien (XSS / CSRF / Device Sharing)** | Pencurian token atau XSS memungkinkan penyerang bertindak sebagai user sah yang lolos RLS | Cookie HTTP-only `@supabase/ssr`, `getUser()` server-side verification, auto-escaping React, CSP headers ketat, dan tanpa menyimpan rahasia di `localStorage`. |
| **Klaim JWT `user_metadata`** | Di Supabase, `raw_user_meta_data` dapat diedit pengguna dan tidak aman dipakai untuk otorisasi | KosMate **tidak pernah** menggunakan `user_metadata` untuk otorisasi. Role & membership selalu dibaca langsung dari tabel `public.household_members`. |
| **Penyalahgunaan Kuota / Brute Force** | RLS tidak membatasi frekuensi permintaan (DoS/enumerasi kode undangan) | Kode/token di-hash SHA-256, entropi tinggi, `expires_at`, batas `max_uses` (`FOR UPDATE`), dan mitigasi rate limiting pada level aplikasi/edge. |

---

## 2. Audit Fungsi PostgreSQL & Pembatasan `SECURITY DEFINER`

### 2.1 Aturan Wajib Penulisan Fungsi Database
1. Setiap fungsi `SECURITY DEFINER` **wajib** memiliki `SET search_path = ''` untuk mencegah *search path hijacking*.
2. Seluruh referensi objek di dalam tubuh fungsi **wajib** *schema-qualified* (`public.expenses`, `private.is_household_member`, `auth.uid()`, `pg_catalog.now()`, `pg_catalog.pg_advisory_xact_lock`).
3. Fungsi publik yang mengubah data **wajib** memeriksa `IF auth.uid() IS NULL THEN RAISE EXCEPTION 'UNAUTHENTICATED'; END IF;`.
4. Identitas aktor (`created_by`, `voided_by`, `confirmed_by`, `reversed_by`, `cancelled_by`) **selalu** diturunkan dari `(SELECT auth.uid())`, **tidak pernah** dari parameter input pemanggil.
5. Jangan pernah menaruh helper internal (`is_household_member`, `handle_new_user`, dll.) di schema `public`. Tempatkan di schema **`private`** yang **tidak** diekspos ke PostgREST Data API.

### 2.2 Tabel Audit Seluruh Fungsi Database

| Schema & Nama Fungsi | Mode | Alasan Teknis | Validasi Identitas & Otorisasi | Lock / Keamanan | Role `EXECUTE` |
| --- | :---: | --- | --- | --- | --- |
| `private.max_transaction_amount_idr()` | `INVOKER` | Konstanta tunggal batas transaksi `50000000` | Tidak perlu (`IMMUTABLE` literal) | `SET search_path = ''`; dipakai `CHECK` & RPC | `authenticated` (khusus evaluasi `CHECK` DB; `private` tidak terekspos HTTP) |
| `public.handle_updated_at()` | `INVOKER` | Trigger timestamp sederhana | Tidak perlu | Schema-qualified `pg_catalog.now()` | Trigger only (`REVOKE` dari `PUBLIC`/`anon`/`authenticated`) |
| `private.handle_new_user()` | `DEFINER` | Trigger `AFTER INSERT ON auth.users` saat signup | Internal `auth.users`; `ON CONFLICT DO NOTHING` | `SET search_path = ''`; buat `profiles` (tanpa `avatar_url`) & `profile_sensitive_details` | Trigger only |
| `private.prevent_immutable_ledger_delete_or_mutation()` | `INVOKER` | Trigger anti-`DELETE` & anti-`UPDATE` ledger | Menolak tanpa pandang bulu | Raise `IMMUTABLE_LEDGER` | Trigger only |
| `private.trg_audit_admin_tables()` | `DEFINER` | Catat `household.updated`, `invitation.created/revoked` otomatis | `actor_id = (SELECT auth.uid())` | `SET search_path = ''`; tanpa PII/raw token | Trigger only |
| `private.is_household_member(uuid)` | `DEFINER` | Cegah infinite recursion (`42P17`) RLS | `hm.user_id = (SELECT auth.uid())` & `status='active'` | `SET search_path = ''`, `private` (non-exposed HTTP) | `authenticated` (khusus evaluasi RLS) |
| `private.is_household_admin(uuid)` | `DEFINER` | Cegah infinite recursion saat cek role admin | `hm.user_id = (SELECT auth.uid())`, `active`, `admin` | `SET search_path = ''`, `private` (non-exposed HTTP) | `authenticated` (khusus evaluasi RLS) |
| `private.acquire_household_ledger_lock(uuid)` | `INVOKER` | Helper advisory lock tunggal household | Dipanggil internal RPC | `pg_advisory_xact_lock(hashtextextended(id, 202601))` | Internal RPC only (`REVOKE` dari `PUBLIC`/`anon`/`authenticated`) |
| `private.assert_no_pending_settlement_conflict(uuid)` | `INVOKER` | Cek saldo pasca-create/amend/void/reversal vs `pending` (Conditional Blocking) | Dipanggil internal RPC di bawah lock | Raise `PENDING_SETTLEMENT_CONFLICT` | Internal RPC only |
| `private.acquire_user_household_create_lock(uuid)` | `INVOKER` | Helper advisory lock tunggal per pengguna (`00009`) | Dipanggil internal RPC #1 | `pg_advisory_xact_lock(hashtextextended(id, 202602))` | Internal RPC only (`REVOKE` dari `PUBLIC`/`anon`/`authenticated`) |
| `private.encode_household_fp_field(text)` | `INVOKER` | Encoding length-prefixed deterministik utk fingerprint SHA-256 (`00009`) | Tidak perlu (`IMMUTABLE`) | `SET search_path = ''`; cocok dgn Unicode `char_length()` TS | Internal RPC only |
| `private.compute_household_payload_fingerprint(...)` | `INVOKER` | Fingerprint kanonikal case-preserving utk validasi `idempotency_key` (`00009`) | Tidak perlu (`IMMUTABLE`) | `SET search_path = ''`; `extensions.digest(..., 'sha256')` | Internal RPC only |
| `private.compute_household_dedup_fingerprint(...)` | `INVOKER` | Fingerprint case-insensitive teks + exact timezone utk suppression 60s (`00009`) | Tidak perlu (`IMMUTABLE`) | `SET search_path = ''`; `extensions.digest(..., 'sha256')` | Internal RPC only |
| `public.create_household_with_admin(text, text, text, text, uuid)` | `DEFINER` | Bootstrap atomik `households` + admin pertama + idempotency persisten (`00009`) | `auth.uid() IS NOT NULL`; validasi `name` & IANA `timezone` | `SET search_path = ''`; `acquire_user_household_create_lock`; `IDEMPOTENCY_KEY_CONFLICT`; 60s `DUPLICATE_HOUSEHOLD_REQUEST`; audit log | `authenticated` saja |
| `public.accept_household_invitation(p_token_hash, p_code_hash)` | `DEFINER` | Join sebelum caller punya membership (`00010` single-use strict) | `auth.uid() IS NOT NULL`; SHA-256 hash; cek `invited_email` cocok jika diisi; tolak `revoked`/`already_used`/`expired` | `FOR UPDATE` undangan + `acquire_household_ledger_lock`; audit log | `authenticated` saja |
| `public.create_household_invitation(...)` | `DEFINER` | Pembuatan undangan single-use dgn expiry server-side `pg_catalog.now()` (`00010`) | Active household `admin`; validasi hash 64-hex, `code_hint` bermasker, email belum jadi member aktif | `SET search_path = ''`; `trg_invitations_guard`; audit `invitation.created` | `authenticated` saja |
| `public.revoke_household_invitation(uuid, uuid)` | `DEFINER` | Pencabutan atomik undangan `pending` (`00010`) | Active household `admin`; cocok `(id, household_id)` | `FOR UPDATE` + cek `pending` & belum expired; audit `invitation.revoked` | `authenticated` saja |
| `public.preview_household_invitation(text, text)` | `DEFINER` | Pratinjau metadata minimal tanpa melemahkan RLS (`00010`) | `auth.uid() IS NOT NULL`; XOR hash 64-hex; `NULL` metadata pada seluruh status gagal/`email_mismatch`; `household_id = NULL` pada `valid` | `STABLE`; `SET search_path = ''` | `authenticated` saja |
| `public.update_household_member_role(...)` | `DEFINER` | Tutup celah `UPDATE` langsung `household_members` | Active `admin`; cegah demote admin terakhir | `acquire_household_ledger_lock`; audit `member.role_changed` | `authenticated` saja |
| `public.deactivate_or_leave_member(p_household_id, p_target_user_id)` | `DEFINER` | Soft-deactivate dengan cek saldo `0` & pending `0` | Self-leave atau active `admin`; bukan admin terakhir | `acquire_household_ledger_lock`; audit `member.deactivated` | `authenticated` saja |
| `public.get_household_member_directory(p_household_id)` | `DEFINER` | Masking privasi `phone` & `payment_info` per kolom | Caller & target wajib **`active`** di `p_household_id` | `SET search_path = ''`; baca `profile_sensitive_details` | `authenticated` saja |
| `public.complete_chore_and_schedule_next(...)` | `DEFINER` | Selesaikan tugas & buat siklus berikutnya tanpa membuka `INSERT` langsung `chore_assignments` bagi non-admin | Active member; `assigned_to = auth.uid()` atau active `admin` | `SET search_path = ''`; `FOR UPDATE` + `ON CONFLICT DO NOTHING` | `authenticated` saja |
| `public.create_expense_with_shares(...)` | `DEFINER` | Insert atomik `expenses` + `expense_shares` (Conditional Blocking vs `pending`) | Active member; `paid_by` & peserta aktif; `<= max_transaction_amount_idr()` | `acquire_household_ledger_lock`; `assert_no_pending_settlement_conflict`; audit `expense.created` | `authenticated` saja |
| `public.amend_expense_with_shares(...)` | `DEFINER` | Versi baru `v+1` & tandai lama `'superseded'` | `created_by` atau active `admin`; urutan insert-before-supersede | `acquire_household_ledger_lock`; `assert_no_pending_settlement_conflict`; audit log | `authenticated` saja |
| `public.void_expense(p_expense_id, p_reason)` | `DEFINER` | Void tanpa `DELETE` | `created_by` atau active `admin`; alasan wajib | `acquire_household_ledger_lock`; `assert_no_pending_settlement_conflict`; audit log | `authenticated` saja |
| `public.record_settlement(...)` | `DEFINER` | Validasi `max_settleable` & reservasi `pending` | Active member; `payer` atau `payee`; `<= max_transaction_amount_idr()` | `acquire_household_ledger_lock`; `idempotency_key UNIQUE`; audit log | `authenticated` saja |
| `public.confirm_settlement(p_settlement_id)` | `DEFINER` | `'pending'` -> `'completed'` | `payee_id` atau active `admin`; re-check saldo | `acquire_household_ledger_lock`; audit log | `authenticated` saja |
| `public.cancel_pending_settlement(p_settlement_id, p_reason)` | `DEFINER` | Terminal `'pending'` -> `'cancelled'` | `payer`, `payee`, atau active `admin` | `acquire_household_ledger_lock`; audit log | `authenticated` saja |
| `public.reverse_completed_settlement(p_settlement_id, p_reason, p_idempotency_key)` | `DEFINER` | Baris kompensasi `'reversal'` terhubung | `payee_id` atau active `admin`; alasan wajib | `acquire_household_ledger_lock`; `reversal_of_id UNIQUE`; `assert_no_pending_settlement_conflict`; audit log | `authenticated` saja |
| `public.remind_or_escalate_pending_settlement(...)` | `DEFINER` | Pengingat 24 jam & eskalasi admin (tanpa lepas reservasi) | `remind`: `payer_id`; `escalate`: `payer_id`/`payee_id` | `acquire_household_ledger_lock`; audit log | `authenticated` saja |

> **Catatan View, PostgREST & Hardening `00007`:** View `public.household_member_balances` memakai `WITH (security_invoker = true)` dengan hak `SELECT` saja bagi `authenticated` (`REVOKE ALL` dari `PUBLIC, anon, authenticated` lalu `GRANT SELECT TO authenticated`). Schema `private` **tidak** dimasukkan ke `db_schemas` PostgREST sehingga tidak ada fungsi `private.*` yang dapat dipanggil langsung via HTTP `/rest/v1/rpc/...`. Sejak migrasi `00007_phase1_audit_hardening.sql`, `USAGE ON SCHEMA public` juga dicabut dari `PUBLIC, anon`, `UPDATE` langsung `public.chore_assignments` dicabut sepenuhnya (mutasi wajib lewat RPC #6), `inv_update_admin` hanya mengizinkan transisi `pending -> revoked`, dan `private.insert_validated_expense_shares` menghitung ulang pembagian integer `equal` serta Hamilton `percentage` di server database.

### 2.3 Matriks `GRANT` dan `REVOKE`

```sql
-- Default privileges ketat
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- Schema access: private TIDAK diekspos di PostgREST; USAGE hanya bagi authenticated
-- untuk evaluasi ekspresi RLS & CHECK constraint (bukan akses HTTP langsung)
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated;
REVOKE ALL ON SCHEMA public FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA public TO authenticated;

-- Cabut default privileges tabel/sequence/fungsi
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC, anon, authenticated;

-- Khusus helper RLS & konstanta CHECK di schema private
GRANT EXECUTE ON FUNCTION private.is_household_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_household_admin(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.max_transaction_amount_idr() TO authenticated;

-- Hak minimum tabel (penegakan baris tetap oleh RLS; diperketat per kolom di 00008)
GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (full_name) ON public.profiles TO authenticated;
GRANT SELECT ON public.profile_sensitive_details TO authenticated;
GRANT INSERT (user_id, phone, payment_info, active_household_id, phone_visibility, payment_info_visibility) ON public.profile_sensitive_details TO authenticated;
GRANT UPDATE (phone, payment_info, active_household_id, phone_visibility, payment_info_visibility) ON public.profile_sensitive_details TO authenticated;
GRANT SELECT, UPDATE ON public.households TO authenticated;
GRANT SELECT ON public.household_members TO authenticated; -- mutasi role/status WAJIB via RPC
GRANT SELECT, INSERT, UPDATE ON public.household_invitations TO authenticated; -- tanpa DELETE
GRANT SELECT, INSERT, UPDATE, DELETE ON public.chores, public.chore_assignments TO authenticated;

-- Tabel finansial & audit: READ-ONLY langsung (tanpa INSERT/UPDATE/DELETE langsung)
GRANT SELECT ON public.expenses, public.expense_shares, public.settlements, public.audit_logs TO authenticated;
GRANT SELECT ON public.household_member_balances TO authenticated;

-- RPC: GRANT EXECUTE eksplisit untuk seluruh 17 RPC kepada authenticated saja
GRANT EXECUTE ON FUNCTION public.create_household_with_admin(text, text, text, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_household_invitation(uuid, text, text, text, public.household_role, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_household_invitation(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.preview_household_invitation(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_household_invitation(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_household_member_role(uuid, uuid, public.household_role) TO authenticated;
GRANT EXECUTE ON FUNCTION public.deactivate_or_leave_member(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_household_member_directory(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.complete_chore_and_schedule_next(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_expense_with_shares(uuid, text, public.expense_category, bigint, uuid, public.split_method_type, date, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.amend_expense_with_shares(uuid, text, public.expense_category, bigint, uuid, public.split_method_type, date, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.void_expense(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_settlement(uuid, uuid, uuid, bigint, date, text, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_settlement(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_pending_settlement(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_completed_settlement(uuid, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remind_or_escalate_pending_settlement(uuid, text, text) TO authenticated;
```

---

## 3. Kebijakan Privasi `payment_info` dan Nomor Telepon

Karena `RLS` hanya membatasi tingkat baris (*row-level*), menyimpan `phone` dan `payment_info` di tabel `public.profiles` akan berisiko mengekspos informasi pribadi tersebut ke semua query co-member maupun mantan penghuni.

### 3.1 Arsitektur Pemisahan Tabel
- `public.profiles`: Hanya identitas dasar (`id`, `full_name`). Tanpa `avatar_url` (MVP memakai inisial nama) dan tanpa `active_household_id`.
- `public.profile_sensitive_details`: Menyimpan `phone`, `payment_info`, `active_household_id` (preferensi redirect privat), `phone_visibility` (default **`'private'`**), dan `payment_info_visibility` (default **`'household_active'`**).
  - RLS langsung pada tabel ini **hanya** mengizinkan pemiliknya sendiri (`user_id = (SELECT auth.uid())`) sehingga rekan satu kos tidak pernah dapat melihat `active_household_id` milik penghuni lain.

### 3.2 Matriks Visibilitas (Ditegakkan oleh `get_household_member_directory`)

| Pengaturan Pemilik | Pemilik Sendiri | Anggota Aktif Satu Household (Ada Kewajiban/Pending) | Anggota Aktif Satu Household (Tanpa Kewajiban) | Mantan Anggota (`status = 'inactive'`) | User Household Lain / Anonim |
| --- | :---: | :---: | :---: | :---: | :---: |
| `phone_visibility = 'private'` *(default)* | Terlihat | Tersembunyi (`NULL`) | Tersembunyi (`NULL`) | Tersembunyi | Tersembunyi |
| `phone_visibility = 'household_active'` | Terlihat | Terlihat | Terlihat | Tersembunyi | Tersembunyi |
| `payment_info_visibility = 'private'` | Terlihat | Tersembunyi (`NULL`) | Tersembunyi (`NULL`) | Tersembunyi | Tersembunyi |
| `payment_info_visibility = 'counterparties_only'` | Terlihat | Terlihat *(saldo berlawanan non-nol atau ada `pending`)* | Tersembunyi (`NULL`) | Tersembunyi | Tersembunyi |
| `payment_info_visibility = 'household_active'` *(default)* | Terlihat | Terlihat | Terlihat | Tersembunyi | Tersembunyi |

---

## 4. Keamanan Undangan (Hashing SHA-256 Token & Kode)

Untuk mencegah kebocoran undangan aktif bila isi tabel atau backup database diakses secara tidak sah:
1. Plaintext `code` (format mis. `KM-8F3K-9P`, CSPRNG `crypto.randomBytes`) dan `token` (CSPRNG 32-byte URL-safe base64) **dibangkitkan di Node.js Server Action**.
2. Server Action menghitung **SHA-256 hex digest** (`code_hash` dan `token_hash`) sebelum mengirim ke PostgreSQL.
3. Tabel `public.household_invitations` **hanya menyimpan** `code_hash`, `token_hash`, dan `code_hint` (mis. `KM-••••-9P` untuk referensi visual admin saat melihat daftar undangan aktif). Plaintext tidak pernah tersimpan di database maupun log SQL.
4. Kode dan link undangan ditampilkan **satu kali saja** tepat setelah dibuat. Jika admin lupa, admin mencabut (*revoke*) undangan lama lalu membuat undangan baru.
5. Saat bergabung (`/join`), Server Action melakukan hashing terhadap input pengguna dan memanggil `accept_household_invitation(p_token_hash, p_code_hash)` yang mengunci baris dengan `FOR UPDATE`.

---

## 5. Keamanan Multi-Household Context (`/h/[householdId]/...`)

- Seluruh route dan mutasi household wajib menyertakan `householdId` secara eksplisit di URL dan argumen Server Action.
- `profile_sensitive_details.active_household_id` **tidak pernah** digunakan oleh Server Action untuk menentukan target mutasi database (hanya preferensi redirect privat saat membuka `/`).
- Sebelum menjalankan query atau RPC, Server Action selalu:
  1. Memvalidasi format `householdId` sebagai UUID.
  2. Memverifikasi sesi menggunakan `supabase.auth.getUser()`.
  3. Memastikan user memiliki baris aktif di `public.household_members` untuk `householdId` tersebut (lapisan 2), kemudian database memvalidasi ulang di RLS/RPC (lapisan 3).

---

## 6. Kebijakan Avatar MVP (Deferred Storage)

Fitur upload file avatar dan pembuatan bucket Supabase Storage `avatars` **ditunda dari MVP**. Aplikasi MVP menampilkan komponen **Inisial Nama** (mis. `"BP"` dari `full_name`) yang deterministik dan ramah privasi, sehingga tidak ada permukaan serangan upload file atau eksposur URL publik pada rilis MVP.

---

## 7. Desain `audit_logs` Immutable & Perlindungan PII

- Setiap aksi sensitif mencatat satu baris di `public.audit_logs` (di dalam transaksi yang sama dengan mutasi utama):
  - `household.created`, `household.updated`
  - `invitation.created`, `invitation.accepted`, `invitation.revoked`
  - `member.role_changed`, `member.deactivated`
  - `expense.created`, `expense.amended`, `expense.voided`
  - `settlement.recorded`, `settlement.confirmed`, `settlement.cancelled`, `settlement.reversed`, `settlement.reminded`, `settlement.escalated`
- **Redaksi PII Wajib:** `before_state` dan `after_state` **dilarang** memuat `phone`, `payment_info`, password, atau plaintext token/kode undangan. Untuk undangan hanya mencatat `invitation_id`, `code_hint`, `role`, `expires_at`.
- **Immutability:** Role `authenticated` hanya memiliki hak `SELECT` (dibatasi `private.is_household_member(household_id)`). `INSERT` hanya dari dalam fungsi RPC, `UPDATE` dan `DELETE` dilarang oleh `REVOKE` maupun trigger.

---

## 8. Matriks Test Cases Keamanan & Cross-Household Access

Pengujian wajib dijalankan terhadap database Supabase lokal/staging menggunakan 3 akun nyata (User A = admin Kos 1, User B = member Kos 1, User C = admin Kos 2) + sesi `anon`:

| ID Uji | Skenario Negatif / Serangan | Hasil yang Wajib Terjadi |
| --- | --- | --- |
| `SEC-01` | `anon` mencoba `SELECT` tabel mana pun atau memanggil RPC di `public` | Ditolak (`permission denied` / `42501`) |
| `SEC-02` | User C (Kos 2) mencoba `SELECT` `households`, `expenses`, `expense_shares`, `settlements`, `chores`, `chore_assignments`, `audit_logs` milik Kos 1 | Mengembalikan `0` baris |
| `SEC-03` | User C mencoba memanggil `create_expense_with_shares`, `record_settlement`, `void_expense`, `get_household_member_directory` dengan ID Kos 1 | Ditolak dengan exception `FORBIDDEN_NOT_MEMBER` |
| `SEC-04` | User C mencoba mengirim `householdId` Kos 1 pada Server Action KosMate | Ditolak di Lapisan 2 (membership check) & Lapisan 3 (RLS/RPC) |
| `SEC-05` | User B (`member`) mencoba mengubah `role` sendiri menjadi `'admin'` atau `status` di `household_members` lewat PostgREST | Ditolak (`42501 permission denied`; mutasi wajib via RPC) |
| `SEC-06` | User B mencoba `INSERT`/`UPDATE`/`DELETE` langsung ke `expenses`, `expense_shares`, `settlements`, atau `audit_logs` lewat PostgREST | Ditolak (`42501 permission denied`) |
| `SEC-07` | User A (`admin`) mencoba `DELETE` langsung pada `expenses`, `settlements`, atau `household_invitations` | Ditolak (`REVOKE` + trigger `IMMUTABLE_LEDGER`) |
| `SEC-08` | User B mencoba `void_expense` atau `amend_expense_with_shares` milik User A | Ditolak (`FORBIDDEN_NOT_OWNER_OR_ADMIN`) |
| `SEC-09` | User A memanggil `record_settlement` dengan `p_payer_id = B`, `p_payee_id = C` (bukan dirinya) | Ditolak (`FORBIDDEN_ACTOR`) |
| `SEC-10` | User B (`payer`) mencoba memanggil `confirm_settlement` atas pembayarannya sendiri | Ditolak (`FORBIDDEN_NOT_PAYEE_OR_ADMIN`) |
| `SEC-11` | User A mencoba `SELECT * FROM profile_sensitive_details WHERE user_id = B` secara langsung (termasuk `active_household_id`) | Mengembalikan `0` baris |
| `SEC-12` | Mantan anggota (`status = 'inactive'`) memanggil `get_household_member_directory(kos_1)` | Ditolak (`FORBIDDEN_NOT_MEMBER`); data `phone`/`payment_info` tidak bocor |
| `SEC-13` | User A dengan `phone_visibility = 'private'` dilihat oleh User B lewat `get_household_member_directory` | Kolom `phone` bernilai `NULL` |
| `SEC-14` | Pemanggil memakai undangan `invited_email` yang tidak sesuai email `auth.users` miliknya | Ditolak (`FORBIDDEN_EMAIL_MISMATCH`) |
| `SEC-15` | `authenticated` mencoba memanggil `private.is_household_member(...)` langsung lewat HTTP PostgREST `/rest/v1/rpc/...` | Ditolak (schema `private` tidak terekspos PostgREST) |
| `SEC-16` | Dua permintaan `record_settlement` paralel (distinct `idempotency_key`) menghabiskan saldo yang sama | Tepat 1 sukses, 1 gagal `INSUFFICIENT_SETTLEABLE_BALANCE` |
| `SEC-17` | Upaya menyisipkan `expense_shares.expense_id` atau `settlements.reversal_of_id` dari household lain (bahkan via SQL admin/bug RPC) | Ditolak composite FK `23503` |
| `SEC-18` | User A mencoba `remind_or_escalate_pending_settlement` pada settlement orang lain / `remind` < 24 jam | Ditolak (`FORBIDDEN_ACTOR` / `REMIND_RATE_LIMITED`) |

---

## 9. Daftar Risiko Residual (*Unresolved / Residual Risks*)

Risiko berikut disadari secara terbuka pada cakupan MVP dan didokumentasikan agar tidak menimbulkan rasa aman palsu:

1. **Off-Platform Settlement Truth Gap (Konfirmasi Manual):** Karena MVP belum terintegrasi dengan API mutasi bank / QRIS otomatis, kebenaran bahwa uang benar-benar ditransfer bergantung pada konfirmasi manusia (`payee_id` atau `admin`). Mitigasi: alur konfirmasi wajib + audit log + mekanisme reversal.
2. **Rate Limiting Terdistribusi Belum Ada di MVP:** Pada deployment serverless Vercel tanpa Redis/Upstash eksternal, rate limiting in-memory tidak konsisten antar-instance. Risiko enumerasi kode undangan dimitigasi dengan entropi tinggi kode/token, SHA-256 hashing, masa berlaku pendek, dan batas `max_uses`.
3. **Antrean Advisory Lock Tingkat Household:** `pg_advisory_xact_lock` per household sangat ideal untuk skala kos/kontrakan (2–20 orang). Jika di masa depan satu kelompok memiliki ratusan transaksi serentak per detik, lock dapat dioptimalkan menjadi *partitioned ledger queue*.
4. **Risiko Sisi Klien & Perangkat Bersama:** Pengguna yang meminjamkan ponsel/laptop tanpa logout tetap dapat bertindak dalam sesi aktifnya. Mitigasi: expiry JWT singkat, tombol logout mudah diakses, serta tidak menyimpan data sensitif di `localStorage`.
5. **Tidak Ada Auto-Expire untuk `pending` Settlement Lama:** Sesuai keputusan desain, reservasi > 72 jam tetap utuh hingga ditindaklanjuti manual. Risiko saldo terreservasi menggantung dimitigasi dengan badge *"Perlu Ditindaklanjuti"*, pengingat 24 jam, dan eskalasi langsung kepada `admin` aktif.
