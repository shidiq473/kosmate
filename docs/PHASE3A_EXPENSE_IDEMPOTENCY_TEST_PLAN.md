# KosMate — Phase 3A Expense Idempotency Test Plan (`DB-GAP-01`)

**Tanggal:** 31 Desember 2026 *(Direvisi pasca DB-GAP-01 Review Remediation)*  
**Target Migration (Belum Diterapkan):** [`supabase/migrations/00011_phase3_expense_idempotency.sql`](../supabase/migrations/00011_phase3_expense_idempotency.sql)  
**Dokumen Desain:** [`docs/PHASE3A_EXPENSE_IDEMPOTENCY_DESIGN.md`](./PHASE3A_EXPENSE_IDEMPOTENCY_DESIGN.md)  
**Laporan Remediasi:** [`docs/PHASE3A_DB_GAP_01_REMEDIATION_REPORT.md`](./PHASE3A_DB_GAP_01_REMEDIATION_REPORT.md)  
**Status Akhir:** **`READY FOR FINAL MIGRATION APPROVAL`**

---

## 1. Tujuan, Lingkungan & Aturan Pengujian

Test plan ini disiapkan untuk memverifikasi secara menyeluruh bahwa peningkatan `public.create_expense_with_shares` (10 argumen + `private.expense_creation_idempotency`) memenuhi seluruh persyaratan correctness, atomicity, concurrency lintas-instance, keamanan RLS, dan backward compatibility sebelum implementasi UI Phase 3A dimulai.

- **Lingkungan Uji:** Proyek staging Supabase `rmczgjbaeozflinrbgrk` (PostgreSQL `17.12.0.012`) atau PostgreSQL 17 lokal/ephemeral yang dibangun dari rantai migrasi `00001`–`00011`.
- **Akun Uji Eksisting (`supabase/seed.sql`):**
  - `Ani` (`sec-admin-kos1@kosmate.test`) — Admin Kos 1
  - `Budi` (`sec-member-kos1@kosmate.test`) — Member Kos 1
  - `Cici` (`sec-member2-kos1@kosmate.test`) — Member 2 Kos 1
  - `Dodi` (`sec-exmember-kos1@kosmate.test`) — Ex-Member Kos 1 (dinonaktifkan dalam test)
  - `Eka` (`sec-admin-kos2@kosmate.test`) — Admin Kos 2 (pengguna asing lintas-kos)
  - `anonClient` — klien tanpa sesi JWT
- **Aturan Keamanan Test:**
  - Tidak pernah memakai `SUPABASE_SERVICE_ROLE_KEY` di client aplikasi.
  - Tidak melanggar/melewati trigger `IMMUTABLE_LEDGER` (`audit_logs`, `expenses`, `expense_shares` tidak dihapus).
  - Verifikasi langsung ke tabel `private.expense_creation_idempotency` dan katalog PostgreSQL dilakukan secara *read-only* via MCP `execute_sql` / superuser test helper (terpisah dari assertion `authenticated`/`anon` yang wajib ditolak).

### 1.1 Kebijakan Keunikan Key per Eksekusi & Verifikasi Rollback Ter-Scope

- **Dynamic Per-Execution Keys (Dilarang Hardcoded UUID):**
  - Setiap eksekusi test suite membangkitkan `runId = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`` untuk label household dan judul transaksi uji.
  - Setiap test case membangkitkan `idempotency_key` baru menggunakan `crypto.randomUUID()` saat runtime (`kEq`, `kCustom`, `kPct`, `kPar`, `kConflict`, `kBadSplit`, `kCbFail`, `kSharedUser`, `kSharedHh`, `kLifecycle`, dll.) sehingga eksekusi berulang terhadap database staging *append-only* `rmczgjbaeozflinrbgrk` tidak pernah bertabrakan dengan data eksekusi sebelumnya.
- **Verifikasi Rollback Dua Lapis Ter-Scope `(household_id, user_id, idempotency_key)`:**
  - Setiap skenario kegagalan/rollback (`EXP-IDEM-10`, `EXP-IDEM-11`) diverifikasi secara eksplisit pada scope `(household_id, user_id, idempotency_key)` melalui 2 lapis:
    1. **Lapis 1 — Verifikasi SQL *Read-Only* Langsung (audit penerimaan migrasi, di luar `src/`):** tepat setelah pemanggilan gagal dan *sebelum* key dipakai ulang, jalankan:
       ```sql
       SELECT COUNT(*)::INTEGER AS idem_count
       FROM private.expense_creation_idempotency
       WHERE household_id = $1
         AND user_id = $2
         AND idempotency_key = $3;
       ```
       Wajib bernilai `0`, disertai `0` baris baru pada `public.expenses` (filter `household_id`, `created_by = $2`, `title = $title`), `public.expense_shares` (`household_id`), dan `public.audit_logs` (`household_id`, `actor_id = $2`, `action = 'expense.created'`).
    2. **Lapis 2 — Verifikasi Perilaku Otomatis Vitest (`authenticated` client saja, nol `service_role`):** pastikan `0` baris `public.expenses` untuk judul run tersebut, jumlah baris `public.expense_shares` dan `public.audit_logs` (`expense.created`) tetap tidak berubah, lalu **gunakan ulang `(household_id, user_id, idempotency_key)` yang sama dengan payload valid yang *berbeda*** pada `EXP-IDEM-12` dan verifikasi hasilnya **`replayed = false`**. Apabila ada record idempotency *orphan* yang tertinggal, pemanggilan ulang dengan payload berbeda akan langsung gagal dengan `IDEMPOTENCY_KEY_CONFLICT`.

---

## 2. Matriks Test Cases Wajib (`EXP-IDEM-01` s.d. `EXP-IDEM-14`)

| ID | Skenario | Input & Langkah Pengujian | Hasil & Verifikasi DB yang Wajib Terjadi |
| --- | --- | --- | --- |
| **`EXP-IDEM-01`** | **Request Pertama (`equal`, `custom`, `percentage`)** | Panggil `create_expense_with_shares` dengan `idempotency_key` UUID dinamis baru per run untuk masing-masing metode split (`equal` Rp 100.000 / 3, `custom` Rp 75.000, `percentage` Hamilton Rp 10.000 `3333/3333/3334`). | Ketiganya sukses: `version = 1`, `replayed = false`. DB berisi tepat 1 `expenses`, seluruh `expense_shares` presisi tepat `Rp 1` (`SUM === amount`), 1 baris `private.expense_creation_idempotency` ter-scope `(household_id, user_id, key)`, dan 1 `audit_logs` (`action = 'expense.created'`, `has_idempotency_key = true`). |
| **`EXP-IDEM-02`** | **Retry Key & Payload Identik (+ Variasi Non-Semantik)** | Kirim ulang key dinamis dari `EXP-IDEM-01` dengan: (a) payload identik, (b) urutan elemen `p_shares` dibalik, (c) urutan key JSON berbeda, (d) `"100000"` vs `100000` (number), (e) `percentage_bps` omitted vs `null` (pada `equal`/`custom`), (f) UUID huruf besar, (g) `notes` dengan `\r\n` vs `\n` serta whitespace tepi. | Seluruh variasi mengembalikan `expense_id` **identik**, `version = 1`, **`replayed = true`**. Jumlah baris `expenses`, `expense_shares`, `expense_creation_idempotency`, dan `audit_logs` **tidak bertambah**. |
| **`EXP-IDEM-03A`** | **In-RPC Payload Mismatch (Tipe Parameter SQL Valid)** | Gunakan `(household_id, user_id, key)` yang sudah commit pada `EXP-IDEM-01`. Kirim argumen SQL yang lolos konversi tipe PostgREST/PostgreSQL, lalu ubah **satu dimensi semantik per panggilan**: `title`, `category`, `amount` (`±Rp 1`, `-1`, `50_000_001`), `paid_by`, `split_method`, `expense_date` (termasuk `'2099-01-01'`), `notes` (`null` vs non-kosong), satu `share_amount` (`±Rp 1`), satu `percentage_bps` (`±1`, `0` vs `null`), peserta share, serta **`p_shares` JSONB valid namun malformed secara semantik** (`'null'::jsonb`, `'{}'::jsonb`, `'[]'::jsonb`, `'[123]'::jsonb`, `'[{"user_id":"not-a-uuid","share_amount":"-5"}]'::jsonb`). | **Seluruh subkasus masuk ke dalam RPC (Langkah 6)** dan ditolak dengan **`IDEMPOTENCY_KEY_CONFLICT`** (tanpa error `22P02` / `22003` yang tidak tertangani). Jumlah baris `expenses`, `expense_shares`, `expense_creation_idempotency`, dan `audit_logs` tidak berubah. |
| **`EXP-IDEM-03B`** | **Pre-RPC Parameter Coercion / PostgREST Binding Errors** | Dengan key ter-commit yang sama (atau key invalid), kirim argumen *top-level* yang gagal konversi tipe parameter **sebelum** tubuh PL/pgSQL dieksekusi: string bukan UUID untuk `p_household_id`, `p_paid_by`, atau `p_idempotency_key` (`"not-a-uuid"`), literal enum tidak valid untuk `p_category` (`"invalid_cat"`) atau `p_split_method` (`"invalid_method"`), string non-integer / desimal / overflow 64-bit untuk `p_amount` (`"abc"`, `"12.34"`), tanggal kalender mustahil untuk `p_expense_date` (`"2026-02-30"`), dan raw HTTP JSON rusak (`PGRST102`). | Ditolak cepat **sebelum** RPC berjalan dengan error koersi tipe PostgreSQL/PostgREST (`22P02`, `22003`, `22007`, `22008`, atau HTTP `400 PGRST102`). **Secara eksplisit dibedakan dari `IDEMPOTENCY_KEY_CONFLICT` in-RPC.** Tidak ada perubahan baris di seluruh tabel database. |
| **`EXP-IDEM-04`** | **Key Berbeda, Payload Sama Persis** | Panggil dua kali berurutan (dalam < 5 detik) dengan `title`, `category`, `amount`, `paid_by`, `split_method`, `expense_date`, `notes`, dan `p_shares` **identik**, namun dua `idempotency_key` dinamis berbeda (`kDup1 ≠ kDup2`). Ujikan juga pemanggilan tanpa key (`p_idempotency_key = NULL` / 9-argumen). | Kedua request **sukses** (`replayed = false`), menghasilkan **2 `expense_id` berbeda**, 2 set `expense_shares`, dan 2 baris `audit_logs`. Membuktikan tidak ada false-positive duplicate suppression 60 detik. |
| **`EXP-IDEM-05`** | **Paralel 2 Proses OS Berbeda (Key & Payload Sama — Readiness Barrier)** | Spawn **2 proses OS Node.js independen** (`child_process.spawn` dengan IPC channel) memakai worker `create-expense-worker.mjs`, sesi `Ani`, dan `kPar = randomUUID()` + payload identik. **Tunggu kedua worker mengirim `READY` sebelum parent mem-broadcast `RELEASE`** (bukan hanya `startAtEpochMs` tetap). Catat `readyAtEpochMs`, `requestStartedAtEpochMs`, `requestEndedAtEpochMs` (+ ISO string) dan PID OS masing-masing. | (1) **PID terpisah:** `w1.pid !== w2.pid`, keduanya berbeda dari `process.pid`. (2) **Urutan barrier valid:** `max(w1.readyAtEpochMs, w2.readyAtEpochMs) <= min(w1.requestStartedAtEpochMs, w2.requestStartedAtEpochMs)` dan `requestEndedAtEpochMs >= requestStartedAtEpochMs`. (3) **Hasil RPC:** keduanya `ok = true`, `expenseId` identik, `version = 1`, sorted `replayed` tepat **`[false, true]`**. (4) **State akhir DB:** tepat **1** `expenses`, tepat **`N`** `expense_shares` (`SUM === amount`), tepat **1** `private.expense_creation_idempotency` untuk `(hhId, aniId, kPar)`, tepat **1** `audit_logs` (`expense.created`, `entity_id = expenseId`), dan `household_member_balances` mencerminkan **1x** `amount` (`SUM(confirmed_balance) === 0n`). |
| **`EXP-IDEM-06`** | **Paralel 2 Proses OS Berbeda (Key Sama, Payload Berbeda — Readiness Barrier)** | Gunakan protokol barrier IPC dua-tahap yang sama (`READY` → tunggu keduanya siap → `RELEASE`) serta pencatatan PID & timestamp `requestStartedAt*`/`requestEndedAt*`. Worker 1 mengirim `amount = 100_000` dan Worker 2 mengirim `amount = 120_000` dengan `kConflict = randomUUID()` yang sama. | (1) **PID terpisah** dan urutan barrier valid (`max(ready) <= min(requestStart)`). (2) **Hasil RPC:** tepat **1** worker sukses (`ok = true`, `replayed = false`, `winnerExpenseId`, `winnerAmount`) dan tepat **1** gagal dengan **`IDEMPOTENCY_KEY_CONFLICT`**. (3) **State akhir DB:** tepat **1** `expenses` (`id = winnerExpenseId`, `amount = winnerAmount`, nol baris nominal pemenang kalah), tepat **`N`** `expense_shares` (`SUM === winnerAmount`), tepat **1** `private.expense_creation_idempotency` untuk `(hhId, aniId, kConflict)` merujuk `winnerExpenseId` & fingerprint pemenang, tepat **1** `audit_logs` (`entity_id = winnerExpenseId`), dan `household_member_balances` mencerminkan `winnerAmount` saja (`SUM === 0n`). |
| **`EXP-IDEM-07`** | **Dua User Berbeda (Household Sama, Key Sama)** | `Ani` dan `Budi` (sama-sama anggota aktif Kos 1) mengirim `p_idempotency_key = kSharedUser` (UUID dinamis baru) identik dengan payload valid. | Keduanya **sukses** (`replayed = false`) dan menghasilkan **2 `expense_id` berbeda**. Scope uniqueness terbukti menyertakan `user_id`. |
| **`EXP-IDEM-08`** | **User Sama, Dua Household Berbeda (Key Sama)** | `Ani` (anggota aktif Kos A dan Kos B) mengirim `p_idempotency_key = kSharedHh` (UUID dinamis baru) identik ke Kos A dan Kos B. | Keduanya **sukses** (`replayed = false`), menghasilkan **2 `expense_id` berbeda** di masing-masing kos. Retry `kSharedHh` di Kos B hanya me-replay expense Kos B (nol kebocoran ID/data Kos A). |
| **`EXP-IDEM-09`** | **Invalid Membership & Proteksi `private.*`** | (a) `anonClient` memanggil RPC 10-arg. (b) `Eka` (foreign Kos 2) memanggil dengan `p_household_id = kos1Id` (baik key baru maupun key milik `Ani` yang sudah ada di Kos 1). (c) `Dodi` (ex-member `inactive`) memanggil RPC. (d) `authenticated` mencoba `SELECT` `private.expense_creation_idempotency` dan memanggil `POST /rest/v1/rpc/compute_expense_payload_fingerprint`. | (a) `42501`. (b) & (c) **`FORBIDDEN_NOT_MEMBER`** (nol kebocoran status/ID expense `Ani`). (d) Ditolak (`404`/`403` HTTP & `42501` SQL). |
| **`EXP-IDEM-10`** | **Invalid Split Rollback (Ter-Scope)** | Dengan key dinamis `kBadSplit = randomUUID()`, kirim: `SHARE_SUM_MISMATCH` (`±Rp 1`), `SHARE_CALCULATION_MISMATCH` (spoof `equal`/`percentage` Hamilton), `PERCENTAGE_SUM_INVALID` (`9999` bps), `DUPLICATE_SHARE_PARTICIPANT`, dan `INVALID_SHARE_PARTICIPANT` (ex-member/foreign). | Semua gagal dengan kode exception domain yang tepat. Verifikasi Lapis 1 & 2 (Bagian 1.1) ter-scope `(household_id, user_id, kBadSplit)`: **0 baris** `public.expenses`, **0** `expense_shares`, **0** `private.expense_creation_idempotency`, dan **0** `audit_logs`. |
| **`EXP-IDEM-11`** | **Transaction Rollback pada `PENDING_SETTLEMENT_CONFLICT` (Ter-Scope)** | Di kos dengan reservasi `pending` yang menguras penuh saldo `Budi → Ani`, panggil `create_expense_with_shares` dengan key dinamis `kCbFail = randomUUID()` yang membalik polaritas saldo (`FIN-17`). | Ditolak **`PENDING_SETTLEMENT_CONFLICT`** (terjadi *setelah* `INSERT expenses` & `expense_shares` di dalam transaksi). Verifikasi Lapis 1 & 2 (Bagian 1.1) ter-scope `(household_id, user_id, kCbFail)`: seluruh mutasi ter-rollback atomik — **0 orphan** di `expenses`, `expense_shares`, `expense_creation_idempotency`, maupun `audit_logs`, dan reservasi `pending` tetap utuh. |
| **`EXP-IDEM-12`** | **Retry Setelah Kegagalan Memakai Key Sama (Payload Valid Berbeda)** | Segera setelah `EXP-IDEM-10` (`kBadSplit`) dan `EXP-IDEM-11` (`kCbFail`) gagal dan ter-rollback, kirim ulang request **valid dengan payload *berbeda*** (mis. nominal/judul baru) memakai **`kBadSplit` / `kCbFail` yang sama persis**. | Keduanya **sukses** sebagai transaksi baru (`replayed = false`, `version = 1`), membuktikan kegagalan sebelumnya tidak meninggalkan record idempotency yang memicu `IDEMPOTENCY_KEY_CONFLICT`. |
| **`EXP-IDEM-13`** | **Non-Duplikasi `audit_logs` & `version` (Termasuk Pasca-Amend / Void)** | (a) Buat expense `E_LIFECYCLE` (`kLifecycle = randomUUID()`, `v1`). (b) Amend `E_LIFECYCLE` menjadi `v2` (`E_V2`). (c) Retry `create_expense_with_shares` dengan `kLifecycle` & payload `v1` identik. (d) Ulangi juga skenario pasca-`void_expense`. | Langkah (c) dan (d) tetap mengembalikan **`(E_LIFECYCLE, 1, TRUE)`** (identitas versi awal), **tidak** membuat `v3`, **tidak** mengembalikan `v1` menjadi `'active'`, dan jumlah `audit_logs` `'expense.created'` untuk `E_LIFECYCLE` tetap **`1`**. |
| **`EXP-IDEM-14`** | **Paritas Hash SQL vs TS, Katalog & Regresi Penuh** | (a) Uji vektor SHA-256 termasuk emoji (`Makan 🍜`), delimiter (`;`, `:`, `\|`), `\r\n`, `NULL`, `BIGINT` `50000000`, dan `p_shares` acak. (b) Cek katalog `pg_proc.provolatile = 'i'`, `proconfig = ['search_path=""']`, `anon_exec = false`, `fn_count = 1` (hanya 10-arg). (c) Jalankan `get_advisors(security)` & `get_advisors(performance)`. (d) Jalankan seluruh suite regresi Phase 1–2E (**43 tes**) tanpa modifikasi. | (a) Hash SQL dan TS identik byte-for-byte. (b) Nol fungsi `STABLE` di helper fingerprint, nol overload `create_expense_with_shares`. (c) `0` error, `0` `unindexed_foreign_keys`, `0` `auth_rls_initplan`. (d) **43/43** tes regresi lulus. |

---

## 3. Protokol Concurrency Worker Dua-Tahap (Readiness Barrier IPC)

Worker [`tests/integration/helpers/create-expense-worker.mjs`] *(dibuat nanti pasca-persetujuan migrasi)* **tidak** boleh hanya mengandalkan tebakan `startAtEpochMs` tetap, karena perbedaan waktu login HTTP/JWT antar proses dapat membuat satu worker selesai sebelum worker kedua bahkan mengirim request.

### 3.1 Siklus Hidup Pesan IPC (`child_process.spawn` dengan `stdio: ["ignore", "pipe", "pipe", "ipc"]`)

```mermaid
sequenceDiagram
    participant P as "Parent Test Coordinator"
    participant W1 as "OS Worker 1 (PID A)"
    participant W2 as "OS Worker 2 (PID B)"

    P->>W1: "spawn + INIT payload (key dinamis)"
    P->>W2: "spawn + INIT payload (key dinamis)"
    W1->>W1: "signInWithPassword() + siapkan request"
    W2->>W2: "signInWithPassword() + siapkan request"
    W1-->>P: "IPC: READY { pid, readyAtEpochMs, readyAtIso }"
    W2-->>P: "IPC: READY { pid, readyAtEpochMs, readyAtIso }"
    Note over P: "Tunggu readyCount === 2 (fail-closed timeout 15s -> kill all)"
    P->>W1: "IPC: RELEASE { releaseAtEpochMs }"
    P->>W2: "IPC: RELEASE { releaseAtEpochMs }"
    par "Eksekusi RPC serentak pasca-RELEASE"
        W1->>W1: "Catat requestStartedAt* -> rpc() -> requestEndedAt*"
        W2->>W2: "Catat requestStartedAt* -> rpc() -> requestEndedAt*"
    end
    W1-->>P: "IPC: RESULT { pid, readyAt*, requestStartedAt*, requestEndedAt*, elapsedMs, ok, expenseId, version, replayed, error }"
    W2-->>P: "IPC: RESULT { pid, readyAt*, requestStartedAt*, requestEndedAt*, elapsedMs, ok, expenseId, version, replayed, error }"
    Note over P: "Verifikasi PID terpisah, barrier timestamps, hasil RPC, dan state akhir DB"
```

### 3.2 Kontrak Pesan & Fail-Closed Guard

- **Pesan Worker → Parent (`READY`):**
  ```json
  { "type": "READY", "pid": 12345, "readyAtEpochMs": 1798700001204, "readyAtIso": "2026-12-31T14:53:21.204Z" }
  ```
- **Pesan Parent → Worker (`RELEASE`):**
  ```json
  { "type": "RELEASE", "releaseAtEpochMs": 1798700001210 }
  ```
- **Pesan Worker → Parent (`RESULT`):**
  ```json
  {
    "type": "RESULT",
    "pid": 12345,
    "readyAtEpochMs": 1798700001204,
    "readyAtIso": "2026-12-31T14:53:21.204Z",
    "requestStartedAtEpochMs": 1798700001212,
    "requestStartedAtIso": "2026-12-31T14:53:21.212Z",
    "requestEndedAtEpochMs": 1798700001389,
    "requestEndedAtIso": "2026-12-31T14:53:21.389Z",
    "elapsedMs": 177,
    "ok": true,
    "expenseId": "<uuid>",
    "version": 1,
    "replayed": false,
    "error": null
  }
  ```
- **Fail-Closed Handling:** Jika salah satu worker gagal login, keluar lebih awal, atau tidak mengirim `READY` dalam 15 detik, parent langsung menghentikan (`SIGKILL`) seluruh worker aktif dan menggagalkan test tanpa melepas `RELEASE`.

---

## 4. Checklist Gate Kelulusan `DB-GAP-01` (Setelah Migrasi Disetujui & Diterapkan)

- [ ] Persetujuan final pengguna diperoleh untuk menerapkan `00011_phase3_expense_idempotency.sql`.
- [ ] Migrasi `00011` diterapkan via `apply_migration` (tanpa mengubah `00001`–`00010`).
- [ ] Verifikasi katalog PostgreSQL *live*: 1 signature `create_expense_with_shares` (10-arg), `provolatile = 'i'` untuk ketiga helper fingerprint, RLS aktif & `REVOKE ALL` pada `private.expense_creation_idempotency`, `0` objek *pre-existing* konflik.
- [ ] Supabase Advisors bersih: `0` error, `0` `unindexed_foreign_keys`, `0` `auth_rls_initplan`, `WARN` `authenticated_security_definer_function_executable` tetap `17`, `INFO` `rls_enabled_no_policy` menjadi `2` (default-deny yang disengaja).
- [ ] `src/types/database.types.ts` diregenerasi dari `generate_typescript_types`.
- [ ] `EXP-IDEM-01`, `EXP-IDEM-02`, `EXP-IDEM-03A`, `EXP-IDEM-03B`, `EXP-IDEM-04` s.d. `EXP-IDEM-14` seluruhnya **PASS** (termasuk readiness barrier 2 proses OS, PID terpisah, timestamp, dan verifikasi rollback 2 lapis).
- [ ] Regresi penuh Phase 1–2E (**43/43** integration tests) **PASS**.
- [ ] Siap masuk ke implementasi penuh **Phase 3A — Shared Expenses & Automatic Bill Split**.

---

**Status Akhir: `READY FOR FINAL MIGRATION APPROVAL`**
