# KosMate — Phase 3A Expense Idempotency Design & Draft Audit (`DB-GAP-01`)

**Tanggal:** 31 Desember 2026  
**Target Proyek Supabase:** `kosmate` (`rmczgjbaeozflinrbgrk`) — PostgreSQL `17.12.0.012`, region `ap-southeast-1`  
**Draft Migration:** [`supabase/migrations/00011_phase3_expense_idempotency.sql`](../supabase/migrations/00011_phase3_expense_idempotency.sql) *(BELUM diterapkan ke database live)*  
**Dokumen Uji:** [`docs/PHASE3A_EXPENSE_IDEMPOTENCY_TEST_PLAN.md`](./PHASE3A_EXPENSE_IDEMPOTENCY_TEST_PLAN.md)  
**Status Akhir:** **`READY FOR DB-GAP-01 MIGRATION REVIEW`**

---

## 1. Ringkasan Eksekutif & Konteks `DB-GAP-01`

Pada audit arsitektur [PHASE3_IMPLEMENTATION_PLAN.md](./PHASE3_IMPLEMENTATION_PLAN.md), ditemukan bahwa `public.create_expense_with_shares` merupakan satu-satunya operasi *create* finansial kritis yang belum memiliki perlindungan idempotency tingkat database lintas-instance (`DB-GAP-01`). Sebaliknya:
- `public.create_household_with_admin` sudah terlindungi sejak migrasi [`00009_household_creation_idempotency.sql`](../supabase/migrations/00009_household_creation_idempotency.sql).
- `public.record_settlement` dan `public.reverse_completed_settlement` sudah terlindungi `idempotency_key` sejak [`00006_financial_ledger_rpcs.sql`](../supabase/migrations/00006_financial_ledger_rpcs.sql).
- `public.amend_expense_with_shares` terlindungi `amends_expense_id UNIQUE`, dan `public.void_expense` terlindungi pemeriksaan `status = 'active'`.

Tanpa perlindungan ini, *retry* akibat timeout jaringan pasca-commit atau *double-submit* paralel dari dua instance serverless Vercel dapat menciptakan **dua pengeluaran ganda** yang langsung mendistorsi seluruh `confirmed_balance` dan `projected_balance` anggota kos.

> **Status Eksekusi:** Dokumen ini dan file draft `00011_phase3_expense_idempotency.sql` dibuat **khusus untuk review**. Tidak ada DDL, migrasi, maupun kode aplikasi `src/` yang diubah atau dijalankan pada Supabase *live*.

---

## 2. Analisis Domain: Penyesuaian Khusus untuk `expenses` & `expense_shares`

Desain **tidak menyalin mentah** `00009` maupun `00006`, melainkan disesuaikan dengan semantik buku besar pengeluaran bersama:

| Aspek Desain | Household Creation (`00009`) | Settlement (`00006`) | **Expense Creation (`00011` Draft)** | Alasan Teknis Khusus Expense |
| --- | --- | --- | --- | --- |
| **Lokasi Penyimpanan Key** | Tabel `private.household_creation_idempotency` | Kolom `public.settlements.idempotency_key` (`UNIQUE` global) | **Tabel `private.expense_creation_idempotency`** | Menjaga `public.expenses` tidak berubah struktur (zero table rewrite) dan mencegah rekan satu kos melihat `idempotency_key` milik anggota lain melalui policy `SELECT` `expenses_select_member`. |
| **Scope Keunikan Key** | `(user_id, idempotency_key)` | Global `idempotency_key UNIQUE` | **`(household_id, user_id, idempotency_key)`** | Satu pengguna aktif di dua kos atau dua pengguna berbeda di kos yang sama tetap terisolasi penuh; replay lintas-household/lintas-user mustahil terjadi. |
| **Advisory Lock** | Per-user (`namespace 202602`) | Per-household (`namespace 202601`) | **Per-household (`namespace 202601`)** | `create_expense_with_shares` sudah memanggil `private.acquire_household_ledger_lock(p_household_id)` untuk *Conditional Blocking*. Menggunakan 1 lock yang sama menghilangkan risiko *deadlock* multi-lock. |
| **Heuristic 60s Duplicate Suppression** | **Ada** (`DUPLICATE_HOUSEHOLD_REQUEST`) | Tidak ada | **TIDAK ADA (Sengaja)** | Dua transaksi riil dengan judul, nominal, tanggal, dan peserta identik pada hari yang sama (mis. beli 2 galon terpisah dengan `idempotency_key` berbeda) adalah transaksi sah dan **wajib** berhasil. |
| **Payload Comparison** | SHA-256 teks 4 field | Perbandingan kolom langsung (tanpa `notes`/`payment_method`) | **SHA-256 prefix-free atas seluruh 9 field semantik termasuk koleksi `p_shares JSONB`** | Dua payload dengan `amount` sama tetapi pembagian `p_shares`, `notes`, atau `category` berbeda memiliki dampak akuntansi atau audit berbeda → wajib ditolak `IDEMPOTENCY_KEY_CONFLICT`. |
| **Replay Setelah Mutasi Lanjutan** | Cek `household_members` aktif saat update preferensi | Kembalikan baris & `status` terkini | **Kembalikan `(expense_id, version, TRUE)`** dari `public.expenses` | Jika `v1` sudah di-*amend* menjadi `'superseded'` atau di-*void* menjadi `'voided'`, retry pembuatan `v1` tetap mengembalikan identitas `v1` semula (`version = 1`) tanpa membuat versi baru atau `audit_logs` baru. |
| **Parameter `p_idempotency_key`** | `UUID DEFAULT NULL` | `UUID NOT NULL` | **`UUID DEFAULT NULL`** | Menjaga kompatibilitas mundur dengan 25 pemanggilan eksisting pada test suite Phase 1 & 2B serta pemanggil internal sebelum Phase 3A UI aktif. Pada form Phase 3A nantinya, Zod Server Action tetap mewajibkan UUID. |

---

## 3. Arsitektur Tabel, Constraints & Indexing

Tabel `private.expense_creation_idempotency` ditempatkan di schema **`private`** (dikecualikan dari PostgREST `schemas = ["public"]` di [`supabase/config.toml`](../supabase/config.toml)):

- **Kolom:** `household_id UUID NOT NULL`, `user_id UUID NOT NULL`, `idempotency_key UUID NOT NULL`, `expense_id UUID NOT NULL`, `payload_fingerprint TEXT NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()`.
- **Constraints Penjamin Integritas Multi-Tenant:**
  - `PRIMARY KEY (household_id, user_id, idempotency_key)` — keunikan atomik dalam scope household dan aktor.
  - `UNIQUE (expense_id)` — relasi 1:1 tepat antara satu baris idempotency dan satu baris pengeluaran `v1`.
  - `FOREIGN KEY (expense_id, household_id) REFERENCES public.expenses(id, household_id) ON DELETE RESTRICT` — mencegah pasangan lintas household bahkan via SQL admin.
  - `FOREIGN KEY (household_id, user_id) REFERENCES public.household_members(household_id, user_id) ON DELETE RESTRICT` — mengikat catatan idempotency pada anggota sah household.
  - `FOREIGN KEY (household_id) REFERENCES public.households(id) ON DELETE CASCADE` dan `FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT` — konsisten dengan tabel `public.expenses`.
  - `CHECK (payload_fingerprint ~ '^[a-f0-9]{64}$')` — memastikan SHA-256 hex lowercase 64 karakter.
- **Covering Indexes (Performance Advisor Hygiene):**
  - `idx_expense_creation_idem_user_id (user_id)` — menutup FK `user_id`.
  - `idx_expense_creation_idem_expense_hh (expense_id, household_id)` — menutup composite FK `(expense_id, household_id)`.
  - FK `household_id` sudah tertutup oleh kolom terdepan PK `(household_id, user_id, idempotency_key)`.
- **Security Default-Deny:**
  - `ALTER TABLE private.expense_creation_idempotency ENABLE ROW LEVEL SECURITY;` (nol policy — hanya dapat diakses oleh pemilik tabel / `SECURITY DEFINER` RPC).
  - `REVOKE ALL ON TABLE private.expense_creation_idempotency FROM PUBLIC, anon, authenticated;`
- **Retensi Data:** Record idempotency **tidak dihapus** (sejalan dengan `00009` dan prinsip ledger immutable) sehingga retry pasca-commit dalam rentang waktu berapa pun selalu bersifat idempoten.

---

## 4. Desain Deterministic Prefix-Free Payload Fingerprint (`expense:v1|`)

Database **tidak pernah mempercayai fingerprint dari browser**. PostgreSQL menghitung ulang SHA-256 hex lowercase secara mandiri di dalam `private.compute_expense_payload_fingerprint(...)`.

### 4.1 Tata Bahasa Serialisasi (Bebas Ambiguitas)

String input hash berformat:

```text
expense:v1|<household_id><title><category><amount><paid_by><split_method><expense_date><notes><shares>
```

| Komponen | Normalisasi | Format Token Prefix-Free | Jaminan Anti-Ambiguitas |
| --- | --- | --- | --- |
| Teks (`household_id`, `title`, `category`, `paid_by`, `split_method`, `notes`) | `title`: `btrim` whitespace ASCII (`E' \t\n\r\f\v'`). `notes`: konversi `\r\n` / `\r` → `\n`, lalu `btrim` whitespace ASCII; kosong → `NULL`. | `N;` bila `NULL`, selain itu `S<char_length>:<value>;` | Panjang Unicode *code point* (`char_length()`) mengunci batas byte karakter termasuk emoji (mis. `Makan 🍜` → `S7:Makan 🍜;`), delimiter `;`, `:`, `\|`, dan baris baru `\n`. |
| `amount` (`BIGINT`) | Nilai integer eksak atau `NULL`. | `N;` atau `I<digits>;` | Tidak melalui `Number` atau floating-point. |
| `expense_date` (`DATE`) | Ekstraksi tahun-bulan-hari integer via `date_part` + `lpad`. | `N;` atau `D<YYYY-MM-DD>;` | Bebas dari variasi GUC `DateStyle` / `TimeZone` sesi klien. |
| `shares` (`JSONB`) | Diproses oleh `private.canonicalize_expense_shares_fp(p_shares)`. | `A<len>:[{<uid><amt><bps>}...];` *(atau token `J_*` / `E_*` bila malformed)* | Terurut deterministik `sort_uid COLLATE "C" ASC, item_token COLLATE "C" ASC`. |

### 4.2 Kanonikalisasi `p_shares JSONB` (Aman dari Cast Error)

Helper `private.canonicalize_expense_shares_fp(p_shares JSONB)` dirancang agar **tidak pernah melempar `22P02` / `22003`** meski menerima payload JSONB rusak:

1. **Invarian non-semantik (menghasilkan hash IDENTIK):**
   - Urutan elemen array berbeda (`[B, A]` vs `[A, B]`).
   - Urutan key di dalam objek JSON berbeda (`{"share_amount":"100","user_id":"..."}` vs sebaliknya).
   - Huruf besar/kecil UUID (`"ABC..."` vs `"abc..."`) dan whitespace di tepi UUID.
   - Tipe integer `"100000"` (string) vs `100000` (JSON number) maupun *leading zero* `"00100"`.
   - `percentage_bps` tidak dikirim (omitted) vs eksplisit `null`.
2. **Perbedaan semantik (menghasilkan hash BERBEDA → `IDEMPOTENCY_KEY_CONFLICT`):**
   - Nominal `share_amount` berubah `Rp 1`, peserta bertambah/berkurang/berganti, `percentage_bps` berubah `1` bps, atau `percentage_bps: 0` vs `null`/omitted.
   - Payload malformed (bukan array, elemen bukan objek, UUID tidak valid, nominal negatif/desimal/string non-digit) diberi token bertipe eksplisit (`J_*`, `E_*`, `U_ERR:*`, `A_ERR:*`, `B_ERR:*`) sehingga memicu `IDEMPOTENCY_KEY_CONFLICT` bila key lama sudah terpakai, atau gagal validasi normal bila key belum terpakai.
3. **Batas Catatan (Unicode Normalization):** Normalisasi tidak mengubah casing `title`/`notes` maupun NFC/NFD sehingga *exact text* tetap dibedakan dengan jujur, sementara perbedaan line ending platform `\r\n` vs `\n` pada `notes` tetap dianggap identik.

### 4.3 Verifikasi Volatility (`IMMUTABLE`) pada PostgreSQL 17.12

Audit langsung katalog `pg_proc` pada `rmczgjbaeozflinrbgrk` mengungkapkan temuan penting dibanding `00009`:
- `pg_catalog.to_char(...)` berstatus `provolatile = 's'` (**`STABLE`**), sehingga diganti dengan **`pg_catalog.date_part(text, date)` (`'i'`) + `pg_catalog.lpad(...)` (`'i'`)**.
- `pg_catalog.convert_to(text, name)` berstatus `provolatile = 's'` (**`STABLE`**), sehingga pemanggilan menggunakan **`extensions.digest(text, text)`** yang berstatus `provolatile = 'i'` (**`IMMUTABLE`**).
- Seluruh helper (`char_length`, `btrim`, `ltrim`, `lower`, `regexp_replace`, `encode`, `jsonb_typeof`, `jsonb_array_length`, `jsonb_array_elements`, `extensions.digest`) terkonfirmasi **`IMMUTABLE`** di database *live*.

*(Referensi TS untuk pengujian paritas hash `EXP-IDEM-14`: UTF-8 digest SHA-256 `expense:v1|S7:Makan 🍜;` terverifikasi pada PostgreSQL `b988bf5890acae37963260c1374df62b50384d35ea4c54ff3086ff2196211b21` dengan `char_length = 7`, identik dengan `Array.from('Makan 🍜').length` di JS.)*

---

## 5. Mekanisme Concurrency, Locking & Atomicity

```mermaid
sequenceDiagram
    participant P1 as "OS Process / Instance A"
    participant P2 as "OS Process / Instance B"
    participant DB as "PostgreSQL (Lock 202601)"

    par "Request paralel dengan (household_id, user_id, idempotency_key) sama"
        P1->>DB: "create_expense_with_shares(..., key=K)"
        P2->>DB: "create_expense_with_shares(..., key=K)"
    end
    Note over DB: "Keduanya lolos pre-lock is_household_member()"
    DB->>DB: "P1 memperoleh pg_advisory_xact_lock(hh, 202601)"
    Note over DB: "P2 menunggu lock (lock_timeout=8s)"
    DB->>DB: "P1: post-lock authz -> key miss -> validate -> insert expense + shares + Conditional Blocking + idem(K) + audit -> COMMIT"
    DB-->>P1: "expense_id=E1, version=1, replayed=false"
    Note over DB: "Lock lepas -> P2 masuk READ COMMITTED snapshot terbaru"
    DB->>DB: "P2: post-lock authz -> key hit idem(K)!"
    alt "Payload fingerprint cocok"
        DB-->>P2: "expense_id=E1, version=1, replayed=true (0 insert, 0 audit)"
    else "Payload fingerprint berbeda"
        DB-->>P2: "RAISE EXCEPTION 'IDEMPOTENCY_KEY_CONFLICT'"
    end
```

### Urutan 8 Langkah Eksekusi di Dalam RPC

1. **Auth Check:** `auth.uid() IS NULL` → `UNAUTHENTICATED`.
2. **Pre-Lock Membership Check:** `p_household_id IS NULL OR NOT private.is_household_member(p_household_id)` → `FORBIDDEN_NOT_MEMBER` (mencegah user lintas-kos menahan lock household orang lain).
3. **Single Household Ledger Lock:** `private.acquire_household_ledger_lock(p_household_id)` (`namespace 202601`).
4. **Post-Lock Active Membership Check:** query `EXISTS` langsung ke `public.household_members` (`status = 'active'`) untuk menutup celah TOCTOU bila keanggotaan dicabut tepat di sela langkah 2 dan 3.
5. **Normalisasi Kanonikal:** `v_title` dan `v_notes`.
6. **Persistent Idempotency Lookup:** dijalankan **sebelum** validasi tanggal `today_in_household_tz + 1` sehingga retry keesokan harinya dengan key dan payload sama tetap mengembalikan replay yang sah. Jika `payload_fingerprint` berbeda → `IDEMPOTENCY_KEY_CONFLICT`. Jika cocok → kembalikan `(v_existing.expense_id, v_existing_version, TRUE)`.
7. **Validasi Domain Penuh:** `INVALID_EXPENSE_TITLE`, `INVALID_EXPENSE_CATEGORY`, `INVALID_SPLIT_METHOD`, `AMOUNT_OUT_OF_RANGE` (`1..50_000_000` BIGINT), `EXPENSE_NOTES_TOO_LONG` (`<= 1000`), `ACCOUNTING_DATE_TOO_FAR_IN_FUTURE`, `INVALID_PAID_BY_MEMBER`.
8. **Transaksi Atomik:** `INSERT public.expenses` → `private.insert_validated_expense_shares` (equal & Hamilton percentage recalculation `00007`) → `private.assert_no_pending_settlement_conflict` → `INSERT private.expense_creation_idempotency` (bila key non-null) → `INSERT public.audit_logs` (`has_idempotency_key` boolean, tanpa menyimpan key mentah di log publik). Kegagalan di langkah mana pun me-**rollback seluruh 5 operasi** secara atomik.

---

## 6. Rencana Perubahan Signature RPC, Types & Typed Wrapper (Pasca-Approval)

*(Belum diterapkan pada kode `src/` — dicatat sebagai rencana implementasi saat `00011` disetujui.)*

1. **Perubahan SQL Signature:**
   - Drop signature lama 9-argumen: `public.create_expense_with_shares(uuid, text, expense_category, bigint, uuid, split_method_type, date, text, jsonb)`.
   - Pasang signature tunggal 10-argumen dengan `p_idempotency_key UUID DEFAULT NULL`.
   - Return table: `TABLE(expense_id UUID, version INTEGER, replayed BOOLEAN)`.
2. **Regenerasi `src/types/database.types.ts`:**
   - Jalankan `generate_typescript_types` setelah migrasi disetujui dan diterapkan; `p_idempotency_key?: string` dan `replayed: boolean` akan terpetakan otomatis.
3. **Penambahan Typed Wrapper di [`src/lib/supabase/rpc.ts`](../src/lib/supabase/rpc.ts) (saat Phase 3A dimulai):**
   ```ts
   export interface CreateExpenseRpcInput {
     householdId: string;
     title: string;
     category: ExpenseCategory;
     amount: bigint; // dikonversi via bigintToRpcNumber() (<= 50_000_000n)
     paidBy: string;
     splitMethod: SplitMethod;
     expenseDate: string; // YYYY-MM-DD
     notes?: string | null;
     shares: readonly CalculatedExpenseShare[]; // serialized via serializeSharesForExpenseRpc()
     idempotencyKey?: string | null;
   }

   export interface CreateExpenseRpcResult {
     expenseId: string;
     version: number;
     replayed: boolean;
   }
   ```
4. **Siklus Hidup `idempotencyKey` pada Form Expense (Phase 3A):**
   - Form membangkitkan `crypto.randomUUID()` saat render awal dan **mempertahankannya** selama payload kanonikal tidak berubah (aman untuk retry timeout `57014`/jaringan).
   - Rotasi ke UUID baru dilakukan **hanya** apabila pengguna mengubah nilai form setelah submit gagal atau menerima `IDEMPOTENCY_KEY_CONFLICT`.
   - Server Action `createExpenseAction` mewajibkan `idempotencyKey` (`z.uuid()`).

---

## 7. Laporan Audit Read-Only terhadap Draft Migration `00011`

Seluruh 9 aspek diaudit langsung secara statis dan dicocokkan terhadap katalog *live* `rmczgjbaeozflinrbgrk` tanpa mengeksekusi DDL apa pun:

| # | Aspek Audit | Hasil | Temuan / Bukti Verifikasi |
| --- | --- | :---: | --- |
| 1 | **SQL Syntax & Dependency** | **PASS** | Seluruh tipe (`public.expense_category`, `public.split_method_type`), fungsi (`private.is_household_member`, `private.acquire_household_ledger_lock`, `private.max_transaction_amount_idr`, `private.today_in_household_tz`, `private.insert_validated_expense_shares`, `private.assert_no_pending_settlement_conflict`), dan ekstensi (`extensions.digest`) terkonfirmasi ada pada `00001`–`00007` dan katalog live. |
| 2 | **Transaction Atomicity** | **PASS** | `expenses`, `expense_shares`, *Conditional Blocking*, `expense_creation_idempotency`, dan `audit_logs` dieksekusi di dalam satu pemanggilan PL/pgSQL. Jika terjadi error di langkah mana pun (split salah, `PENDING_SETTLEMENT_CONFLICT`, `23514`, `23505`), PostgreSQL me-rollback seluruhnya tanpa orphan. |
| 3 | **Concurrency Behavior** | **PASS** | Diserialisasi oleh 1 household advisory lock (`namespace 202601`). Tidak ada risiko deadlock lintas RPC karena seluruh RPC mutasi finansial memakai lock tunggal yang sama. Role `authenticator` memiliki `lock_timeout = 8s` & `statement_timeout = 8s`. |
| 4 | **Unique & FK Constraints** | **PASS** | `PK (household_id, user_id, idempotency_key)`, `UNIQUE (expense_id)`, 2 composite FK (`(expense_id, household_id)` & `(household_id, user_id)`), plus 2 covering index sehingga tidak menambah temuan `unindexed_foreign_keys`. |
| 5 | **Grants & RLS** | **PASS** | Schema `private` non-exposed HTTP; tabel ber-RLS aktif tanpa policy (default-deny); `REVOKE ALL` pada tabel dan seluruh 3 helper internal. Hanya `public.create_expense_with_shares` 10-arg yang mendapat `GRANT EXECUTE TO authenticated`. `anon` dan `PUBLIC` ditolak penuh. |
| 6 | **`search_path` & Volatility** | **PASS** | Seluruh 4 fungsi di `00011` memakai `SET search_path = ''` dan referensi *schema-qualified*. Ketiga helper fingerprint terverifikasi `IMMUTABLE PARALLEL SAFE` tanpa pemanggilan fungsi `STABLE`/`VOLATILE` (`to_char` dan `convert_to` dihindari). |
| 7 | **Fingerprint Correctness** | **PASS** | Prefix-free length-prefixed encoding menghilangkan ambiguitas Unicode/emoji, delimiter, `NULL` vs `""`, `\r\n` vs `\n`, urutan array/key `p_shares`, `"100000"` vs `100000`, dan `percentage_bps` omitted vs `null`. Bebas crash `22P02`/`22003`. *(Catatan minor: perubahan casing `title`/`notes` atau normalisasi Unicode NFC vs NFD dianggap payload berbeda.)* |
| 8 | **Compatibility `00001`–`00010`** | **PASS** | Nol modifikasi terhadap `00001`–`00010`; mengikuti konvensi penamaan, RLS, dan `REVOKE/GRANT` yang sama dengan `00007`–`00010`. |
| 9 | **Backward Compatibility & Regression Risk** | **PASS (Low Risk)** | Drop 9-arg + create 10-arg (`DEFAULT NULL`) mencegah `42725` overload ambiguity di PostgREST. Seluruh 25 pemanggilan eksisting di `phase1-rls-and-rpc.integration.test.ts` & `phase2b-profile-privacy.integration.test.ts` memakai named parameters sehingga tetap berjalan tanpa perubahan. *(Satu-satunya catatan minor: kolom output baru `replayed` akan muncul di payload RPC, aman karena kode eksisting hanya membaca `expense_id` dan `version`.)* |

**Catatan Supabase Security Advisor pasca-penerapan yang diharapkan:**
- `INFO` `rls_enabled_no_policy` akan bertambah 1 menjadi `2` (tambahan `private.expense_creation_idempotency` — default-deny yang disengaja, sama seperti `private.household_creation_idempotency`).
- `WARN` `authenticated_security_definer_function_executable` tetap **`17`** (jumlah RPC `SECURITY DEFINER` tidak bertambah).

---

**Status Akhir: `READY FOR DB-GAP-01 MIGRATION REVIEW`**

*Draft migration dan review desain selesai. Tidak ada DDL/migrasi yang diterapkan ke Supabase live dan belum ada kode fitur Phase 3A yang ditulis.*
