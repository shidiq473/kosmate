# KosMate — Financial Ledger Rules & Precision Specification

**Versi Dokumen:** 1.2 (Final Pre-Implementation Specification)  
**Tanggal:** 26 Desember 2026  
**Status:** Siap Masuk Implementasi (Menunggu Persetujuan Eksplisit)

Dokumen ini menjadi *single source of truth* untuk seluruh aturan moneter, perhitungan pembagian tagihan, saldo terkonfirmasi vs reservasi pembayaran `pending`, serialisasi konkurensi, immutability / auditabilitas transaksi, dan rekonsiliasi periode laporan bulanan KosMate.

---

## 1. Standar Representasi Moneter & Presisi (`BIGINT` → `MoneyString` → `bigint`)

### 1.1 Tabel Lapisan Representasi

| Lapisan | Tipe Data | Contoh | Aturan Wajib |
| --- | --- | --- | --- |
| **PostgreSQL** | `BIGINT` (satuan integer `Rp 1`) | `125000` | Nol penggunaan `FLOAT`, `REAL`, atau `DOUBLE PRECISION`. Persentase disimpan sebagai integer *basis points* `percentage_bps INTEGER` (`0..10000`, di mana `10000 = 100.00%`). |
| **Transport JSON / Server Action / RSC Props** | `MoneyString` (string integer basis-10) | `"125000"`, `"-33334"` | Dilarang memanggil `JSON.stringify` langsung pada native `bigint` (akan melempar `TypeError`). Dilarang mengonversi nominal JSON ke `Number` untuk aritmatika. |
| **Domain Calculation (`src/domain/`)** | TypeScript `bigint` | `125000n`, `-33334n` | Seluruh penjumlahan, pengurangan, pembagian, *Largest Remainder*, `net_balance`, dan *Min-Cash-Flow* wajib memakai `bigint`. |
| **Chart Coordinates (Recharts)** | `number` *(khusus koordinat visual)* | `125000` | Hanya dikonversi saat merender sumbu/batang grafik Recharts. Seluruh nominal yang berada dalam batas aman (`<= Rp 50.000.000` per transaksi, jauh di bawah `Number.MAX_SAFE_INTEGER = 9.007.199.254.740.991`). Tooltip grafik **wajib** merender `formatRupiah(moneyString)`. |

### 1.2 Batas Nominal & Single Source of Configuration

Seluruh batas nominal merujuk pada **satu sumber konfigurasi per runtime**:
- **TypeScript / Server / UI:** `MAX_TRANSACTION_AMOUNT_IDR = 50_000_000n` dan `MAX_TRANSACTION_AMOUNT_STR = "50000000"` pada `src/domain/constants.ts`.
- **PostgreSQL:** `private.max_transaction_amount_idr()` (`RETURNS BIGINT`, nilai `50000000`) pada migrasi `00001_schemas_enums_and_config.sql`, dipakai oleh seluruh `CHECK` constraint dan seluruh RPC finansial.

| Parameter | Batas Minimum | Batas Maksimum | Lokasi Penegakan |
| --- | :---: | :---: | --- |
| Nominal 1 pengeluaran (`expenses.amount`) | `Rp 1` (`1n`) | `Rp 50.000.000` (`MAX_TRANSACTION_AMOUNT_IDR`) | Zod schema, domain engine, DB `CHECK`, dan RPC |
| Nominal 1 share (`expense_shares.share_amount`) | `Rp 0` (`0n`) | `Rp 50.000.000` (`MAX_TRANSACTION_AMOUNT_IDR`) | Zod schema, domain engine, DB `CHECK`, dan RPC |
| Nominal 1 settlement (`settlements.amount`) | `Rp 1` (`1n`) | `Rp 50.000.000` (`MAX_TRANSACTION_AMOUNT_IDR`) | Zod schema, domain engine, DB `CHECK`, dan RPC |
| Persentase share (`percentage_bps`) | `0` (`0.00%`) | `10000` (`100.00%`) | Zod schema, domain parser, DB `CHECK` |

Regex validasi transport JSON `MoneyString`:
- Nominal positif / nol (`NonNegativeMoneyString`): `/^(0|[1-9][0-9]{0,7})$/` (serta verifikasi `val <= MAX_TRANSACTION_AMOUNT_IDR`).
- Nominal positif (`PositiveMoneyString`): `/^[1-9][0-9]{0,7}$/` (serta verifikasi `1n <= val <= MAX_TRANSACTION_AMOUNT_IDR`).
- Saldo bertanda (`SignedMoneyString`): `/^(0|-?[1-9][0-9]{0,17})$/` (mendukung saldo agregat kumulatif multi-transaksi).

### 1.3 Parsing Persentase & Formatter Rupiah Tanpa Floating-Point

```ts
// Konversi string persentase "33.33" -> 3333n basis points (TANPA parseFloat)
export function parsePercentToBps(raw: string): bigint {
  const trimmed = raw.trim();
  const match = /^(100|[1-9]?[0-9])(?:\.([0-9]{1,2}))?$/.exec(trimmed);
  if (!match) throw new Error("Format persentase tidak valid");
  const whole = BigInt(match[1]);
  const frac = BigInt((match[2] ?? "").padEnd(2, "0"));
  const bps = whole * 100n + frac;
  if (bps < 0n || bps > 10000n) throw new Error("Persentase di luar rentang 0-100%");
  return bps;
}

// Format Rupiah deterministik langsung dari string digit bigint
// Menghindari kehilangan presisi Number & karakter NBSP (\u00A0) antar-OS/Node ICU
export function formatRupiah(value: bigint | string): string {
  const amount = typeof value === "bigint" ? value : BigInt(value);
  const isNegative = amount < 0n;
  const digits = (isNegative ? -amount : amount).toString();
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return isNegative ? `-Rp ${grouped}` : `Rp ${grouped}`;
}
```

---

## 2. Algoritma Pembagian Tagihan (`bigint` Pure Engine)

Seluruh perhitungan menghasilkan invariant wajib:

$$\sum_{i=1}^{n} \text{share\_amount}_i = \text{expense.amount}$$

Peserta unik (`user_id` tidak boleh duplikat) dan minimal 1 peserta aktif.

### 2.1 Equal Split
- Input: `totalAmount: bigint (> 0n)`, daftar `participantIds: string[]` diurutkan deterministik `ASC` (`a < b ? -1 : a > b ? 1 : 0`).
- `n = BigInt(participantIds.length)`
- `base = totalAmount / n` *(integer floor division karena `totalAmount > 0n` dan `n > 0n`)*
- `remainder = totalAmount % n` *(`0n <= remainder < n`)*
- Peserta ke-`i` (0-indexed) menerima `base + (BigInt(i) < remainder ? 1n : 0n)`.
- Contoh: `100000n` dibagi 3 peserta → `33334n`, `33333n`, `33333n` (jumlah tepat `100000n`).

### 2.2 Custom Amount Split
- Input: daftar `{ userId, shareAmount: bigint }`.
- Validasi: setiap `shareAmount >= 0n` dan `shareAmount <= MAX_TRANSACTION_AMOUNT_IDR`.
- Validasi ketat: `sumShares === totalAmount` (selisih `+1n` atau `-1n` **ditolak**).

### 2.3 Percentage Split (*Largest Remainder / Hamilton's Method*)
- Input: daftar `{ userId, percentageBps: bigint }`.
- Validasi: setiap `0n <= percentageBps <= 10000n`, dan `sumBps === 10000n`.
- Untuk tiap peserta `i`:
  - `numerator = totalAmount * percentageBps`
  - `floorShare = numerator / 10000n`
  - `remainder = numerator % 10000n`
- Hitung sisa Rupiah yang belum terbagi: `leftover = totalAmount - SUM(floorShare)`.
- Urutkan peserta berdasarkan `remainder DESC`, *tie-breaker* `userId ASC`.
- Tambahkan `+1n` ke `leftover` peserta pertama dalam urutan tersebut.
- Hasil dijamin presisi tepat `Rp 1` tanpa floating-point di satu baris kode pun.

---

## 3. Model Saldo Ganda: Confirmed Balance vs Pending Settlement Reservation

Untuk mencegah pembayaran ganda akibat status `pending` yang belum dikonfirmasi, KosMate memisahkan secara tegas **Saldo Terkonfirmasi** dan **Reservasi Pembayaran Pending**.

### 3.1 Definisi Matematis per Anggota `u` di Household `H`

**Komponen Saldo Terkonfirmasi (hanya transaksi sah & final):**
- `paid_active(u)` = `SUM(expenses.amount)` dengan `household_id = H`, `paid_by = u`, `status = 'active'`
- `share_active(u)` = `SUM(expense_shares.share_amount)` dengan `household_id = H`, `user_id = u`, pada pengeluaran berstatus `status = 'active'`
- `completed_out(u)` = `SUM(settlements.amount)` dengan `household_id = H`, `payer_id = u`, `status = 'completed'` *(mencakup baris `entry_type = 'payment'` maupun `entry_type = 'reversal'`)*
- `completed_in(u)` = `SUM(settlements.amount)` dengan `household_id = H`, `payee_id = u`, `status = 'completed'` *(mencakup baris `entry_type = 'payment'` maupun `entry_type = 'reversal'`)*

$$\text{confirmed\_balance}(u) = (\text{paid\_active}(u) - \text{share\_active}(u)) + (\text{completed\_out}(u) - \text{completed\_in}(u))$$

- `confirmed_balance(u) > 0n`: Kreditor bersih (berhak menerima uang).
- `confirmed_balance(u) < 0n`: Debitor bersih (wajib membayar uang sebesar `-confirmed_balance(u)`).
- **Invariant Kelompok:** $\sum_{u \in H} \text{confirmed\_balance}(u) = 0$.

**Komponen Reservasi Pending (pembayaran tercatat, menunggu konfirmasi penerima):**
- `pending_out(u)` = `SUM(settlements.amount)` dengan `household_id = H`, `payer_id = u`, `status = 'pending'`
- `pending_in(u)` = `SUM(settlements.amount)` dengan `household_id = H`, `payee_id = u`, `status = 'pending'`

**Rumus Saldo Terproyeksi & Kewajiban Tersedia (*Outstanding Obligation*):**

$$\text{projected\_balance}(u) = \text{confirmed\_balance}(u) + \text{pending\_out}(u) - \text{pending\_in}(u)$$

- **Invariant Kelompok:** $\sum_{u \in H} \text{projected\_balance}(u) = 0$.
- **Kewajiban tersedia yang masih boleh dilunasi debitor `payer`:**
  $$\text{available\_debt\_to\_settle}(\text{payer}) = \max\bigl(0,\ (-\text{confirmed\_balance}(\text{payer})) - \text{pending\_out}(\text{payer})\bigr)$$
- **Piutang tersedia yang masih boleh diterima kreditor `payee`:**
  $$\text{available\_credit\_to\_receive}(\text{payee}) = \max\bigl(0,\ \text{confirmed\_balance}(\text{payee}) - \text{pending\_in}(\text{payee})\bigr)$$
- **Outstanding Obligation untuk UI *Min-Cash-Flow*:**
  $$\text{outstanding\_obligation}(u) = \max\bigl(0,\ -\text{projected\_balance}(u)\bigr)$$
  - Algoritma *Greedy Min-Cash-Flow* dijalankan atas `projected_balance(u)` untuk menampilkan sisa saran transfer yang belum diajukan.
  - Seluruh settlement berstatus `'pending'` ditampilkan secara terpisah pada panel **"Menunggu Konfirmasi Penerima"** agar pengguna selalu melihat perbedaan antara uang yang *sudah terkonfirmasi* dan uang yang *sedang menunggu konfirmasi*.

### 3.2 Batas Validasi Pembayaran Baru (`record_settlement`)

Untuk permintaan pembayaran dari `payer` ke `payee` sebesar nominal `A`:

$$\text{max\_settleable}(\text{payer}, \text{payee}) = \min\bigl(\text{available\_debt\_to\_settle}(\text{payer}),\ \text{available\_credit\_to\_receive}(\text{payee})\bigr)$$

Syarat wajib (ditegakkan di dalam RPC PostgreSQL di bawah lock):
1. `payer ≠ payee`
2. `0n < A <= MAX_TRANSACTION_AMOUNT_IDR` (`50_000_000n`)
3. `confirmed_balance(payer) < 0n` dan `confirmed_balance(payee) > 0n`
4. `A <= max_settleable(payer, payee)` — jika gagal, tolak dengan error `INSUFFICIENT_SETTLEABLE_BALANCE`.
5. `idempotency_key` belum pernah tercatat (jika sudah ada dan milik `household_id` serta `created_by` yang sama dengan parameter identik, kembalikan baris yang sudah tersimpan tanpa insert ulang).

### 3.3 State Machine `settlements`

```mermaid
stateDiagram-v2
    [*] --> pending : "Dicatat oleh payer_id (menunggu konfirmasi)"
    [*] --> completed : "Dicatat langsung oleh payee_id (dana sudah diterima)"
    pending --> completed : "confirm_settlement (payee_id atau admin)"
    pending --> cancelled : "cancel_pending_settlement (payer_id, payee_id, atau admin)"
    cancelled --> [*] : "Terminal (reservasi dilepas)"
    completed --> completed : "reverse_completed_settlement -> buat baris baru entry_type='reversal' (payer/payee dibalik)"
```

### 3.4 Serialisasi Konkurensi (Anti Race-Condition Double-Payment)

Setiap RPC mutasi finansial **wajib** mengambil transaction-scoped advisory lock di baris pertama transaksi sebelum membaca saldo apa pun:

```sql
PERFORM pg_catalog.pg_advisory_xact_lock(
  pg_catalog.hashtextextended(p_household_id::text, 202601)
);
```

Karena PostgreSQL berjalan pada isolation level default `READ COMMITTED`, setiap query `SELECT` setelah lock diperoleh akan membaca snapshot terbaru yang sudah di-commit oleh transaksi sebelumnya.

**Skenario Konkurensi 1 — Dua Klik Paralel oleh Debitor yang Sama (idempotency_key berbeda):**
- Kondisi awal: Utang Budi (`confirmed_balance = -100000`), Piutang Ani (`confirmed_balance = +100000`), `pending = 0`.
- Request T1 & T2 tiba bersamaan, masing-masing mencatat `Budi -> Ani Rp 100.000`.
- T1 memperoleh lock lebih dulu, membaca `max_settleable = 100000`, insert baris `'pending'` `Rp 100.000`, lalu commit (lock lepas).
- T2 baru memperoleh lock setelah T1 commit, membaca `pending_out(Budi) = 100000` sehingga `available_debt_to_settle(Budi) = 0` dan `max_settleable = 0`.
- T2 otomatis ditolak dengan `INSUFFICIENT_SETTLEABLE_BALANCE`.

**Skenario Konkurensi 2 — Dua Debitor Berbeda Membayar Kreditor yang Sama Bersamaan:**
- Kondisi awal: Piutang Ani `+100.000`; Utang Budi `-100.000`; Utang Cici `-100.000` (ada kreditor lain `+100.000`).
- Budi dan Cici serentak mencatat pembayaran `Rp 100.000` ke Ani.
- Transaksi pertama masuk lock, mereservasi `pending_in(Ani) = 100.000`, lalu commit.
- Transaksi kedua melihat `available_credit_to_receive(Ani) = 100.000 - 100.000 = 0`, lalu ditolak dengan `INSUFFICIENT_SETTLEABLE_BALANCE` dan diarahkan membayar kreditor lain yang masih memiliki ruang piutang.

**Verifikasi Ulang saat Konfirmasi (`confirm_settlement`):**
- Di bawah lock yang sama, sebelum mengubah `'pending'` → `'completed'`, RPC kembali memverifikasi `(-confirmed_balance(payer)) >= settlement.amount` dan `confirmed_balance(payee) >= settlement.amount`.

### 3.5 Aturan Pembatalan `pending` Settlement

| Aktor | Boleh Membatalkan `'pending'`? | Alasan (`cancel_reason`) |
| --- | :---: | --- |
| `payer_id` (pengirim) | Ya (tarik klaim salah nominal/tujuan) | Opsional |
| `payee_id` (penerima) | Ya (tolak karena dana belum masuk) | **Wajib** (min. 3 karakter) |
| Active household `admin` | Ya (resolusi sengketa) | **Wajib** (min. 3 karakter) |
| Anggota lain / nonaktif / lintas kos | Tidak | Ditolak |

- `'cancelled'` bersifat **terminal** dan tidak dapat diaktifkan kembali. Untuk mengajukan ulang, buat settlement baru dengan `idempotency_key` baru.
- Saat dibatalkan, `pending_out` dan `pending_in` langsung dilepas dan dicatat di `public.audit_logs`.
- **Mekanisme `pending` > 72 Jam (Manual + Pengingat & Eskalasi Admin):**
  - **Tanpa auto-expire / auto-cancel:** Reservasi `pending_out` dan `pending_in` **tidak pernah** dilepas otomatis meskipun melewati 72 jam.
  - UI menampilkan badge **"Perlu Ditindaklanjuti"** apabila `now() - created_at > 72 jam`.
  - **Pengingat (`remind_or_escalate_pending_settlement` aksi `'remind'`):** Pengirim (`payer_id`) dapat mengirim pengingat (maks. 1x per 24 jam, mengisi `last_reminded_at` & audit `settlement.reminded`).
  - **Eskalasi Admin (aksi `'escalate'`):** Pengirim atau penerima dapat mengeskalasi dengan catatan wajib (`escalation_note` 3..500 karakter), mengisi `escalated_at` & `escalated_by` serta memunculkan peringatan prioritas pada antrean `admin` aktif untuk resolusi manual (konfirmasi atau batalkan dengan alasan wajib).

---

## 4. Auditabilitas Keuangan: Zero Hard Delete, Void/Amendment & Reversal

### 4.1 Larangan Penghapusan Permanen
- Tidak ada operasi `DELETE` pada `expenses`, `expense_shares`, `settlements`, maupun `audit_logs` bagi role `PUBLIC`, `anon`, dan `authenticated`.
- Trigger `private.prevent_immutable_ledger_delete_or_mutation()` memblokir `DELETE` pada keempat tabel tersebut serta memblokir `UPDATE` pada `expense_shares` dan `audit_logs`.

### 4.2 Siklus Hidup Pengeluaran (`expenses.status`)

| Status | Masuk Hitungan `confirmed_balance` & Laporan Pengeluaran? | Penjelasan |
| --- | :---: | --- |
| `'active'` | Ya | Versi pengeluaran terbaru yang sah. |
| `'superseded'` | Tidak | Versi lama yang telah digantikan oleh revisi baru (`superseded_by_id` menunjuk baris penerus). Tetap tersimpan untuk jejak audit. |
| `'voided'` | Tidak | Pengeluaran yang dibatalkan dengan alasan wajib (`void_reason`), `voided_by`, dan `voided_at`. Tetap tersimpan untuk jejak audit. |

**Alur Pembuatan Pengeluaran Baru (`create_expense_with_shares`) — Conditional Blocking:**
- Pengeluaran baru **tetap diperbolehkan** ketika terdapat settlement berstatus `'pending'`, **selama** tidak mengganggu kapasitas reservasi pending yang sedang aktif.
- Di bawah advisory lock household (`private.acquire_household_ledger_lock(p_household_id)`):
  1. Validasi keanggotaan aktif pemanggil, `paid_by`, seluruh peserta `shares`, `0 < p_amount <= private.max_transaction_amount_idr()`, tanggal akuntansi `<= today_in_household_tz + 1`, `SUM(share_amount) = p_amount`, dan (untuk `'percentage'`) `SUM(percentage_bps) = 10000`.
  2. `INSERT` baris `expenses` (`status = 'active'`, `version = 1`, `root_expense_id = id`) dan seluruh baris `expense_shares`.
  3. Jalankan `private.assert_no_pending_settlement_conflict(p_household_id)`. Jika ada satu atau lebih anggota yang menjadi `pending_out > max(0, -confirmed_balance)` atau `pending_in > max(0, confirmed_balance)`, transaksi **wajib di-rollback** dengan exception **`PENDING_SETTLEMENT_CONFLICT`**.
  4. **Dilarang** mengubah atau membatalkan settlement `'pending'` secara otomatis.
  5. Mencatat event `expense.created` di `public.audit_logs`.

**Alur Edit / Koreksi Pengeluaran (`amend_expense_with_shares`):**
- Tidak menimpa baris `expenses` lama dan tidak menghapus `expense_shares` lama.
- Di bawah advisory lock household:
  1. Memvalidasi baris lama berstatus `'active'` dan pemanggil adalah `created_by` atau `admin` aktif.
  2. Menyimulasikan dampak `confirmed_balance` baru seluruh anggota. Jika setelah koreksi terdapat anggota dengan `pending_out(u) > max(0, -new_confirmed_balance(u))` atau `pending_in(u) > max(0, new_confirmed_balance(u))`, RPC menolak dengan **`PENDING_SETTLEMENT_CONFLICT`**.
  3. **Urutan Pernyataan Wajib (bebas konflik FK/CHECK):** (a) `INSERT` baris baru `status = 'active'` dengan `version = old.version + 1`, `root_expense_id = old.root_expense_id`, `amends_expense_id = old.id` (`UNIQUE` mencegah double-amendment), (b) `INSERT` baris `expense_shares` baru yang immutable, (c) `UPDATE` baris lama menjadi `status = 'superseded'`, `superseded_by_id = new_id`, `voided_at = NOW()`, `voided_by = actor`, `void_reason = p_amend_reason`, (d) jalankan `private.assert_no_pending_settlement_conflict(v_household_id)`.
  4. Mencatat diff `before_state` dan `after_state` ke `public.audit_logs`.

**Alur Pembatalan Pengeluaran (`void_expense`):**
- Memvalidasi hak akses (`created_by` atau `admin` aktif), alasan wajib minimal 3 karakter, dan **pencegahan `PENDING_SETTLEMENT_CONFLICT`** di bawah lock yang sama.
- Menandai `status = 'voided'`, `voided_at = NOW()`, `voided_by = actor`, `void_reason = p_reason`.
- Langsung membatalkan kredit `paid_by` dan beban `expense_shares` dari `confirmed_balance`.

### 4.3 Reversal untuk Settlement yang Sudah `completed`

Baris `settlements` berstatus `'completed'` **tidak pernah dihapus** dan kolom finansial aslinya (`payer_id`, `payee_id`, `amount`, `confirmed_at`) tidak pernah diubah.

Apabila terjadi kesalahan konfirmasi atau transfer batal, RPC `reverse_completed_settlement(p_settlement_id, p_reversal_reason, p_idempotency_key)` (oleh `payee_id` atau `admin` aktif dengan alasan wajib) melakukan secara atomik di bawah advisory lock:
1. Memastikan baris asli memiliki `status = 'completed'`, `entry_type = 'payment'`, dan `reversed_at IS NULL`.
2. Mengisi `reversed_at = NOW()`, `reversed_by = actor`, `reversal_reason = p_reversal_reason` pada baris asli.
3. Menyisipkan baris kompensasi baru:
   - `entry_type = 'reversal'`
   - `reversal_of_id = original.id` (`UNIQUE` mencegah double-reversal)
   - `payer_id = original.payee_id` *(dibalik)*
   - `payee_id = original.payer_id` *(dibalik)*
   - `amount = original.amount`
   - `status = 'completed'`
   - `payment_date = today_in_household_tz`
   - `confirmed_by = actor`, `confirmed_at = NOW()`
4. Menjalankan `private.assert_no_pending_settlement_conflict(v_household_id)` agar reversal tidak meninggalkan reservasi `pending` melebihi saldo terkonfirmasi pasca-reversal.
5. Mencatat event `settlement.reversed` di `public.audit_logs` berisi `actor_id`, `created_at`, `reason`, serta tautan `original_settlement_id` dan `reversal_settlement_id`.

### 4.4 Contoh Numerik Pengaruh Koreksi terhadap Saldo (3 Penghuni: Ani, Budi, Cici)

1. **Awal (`v1`, aktif):** Ani menalangi Listrik `Rp 300.000` (`equal`: masing-masing `Rp 100.000`).  
   - Saldo: `Ani +200.000`, `Budi -100.000`, `Cici -100.000`.
2. **Settlement Completed:** Budi bayar `Rp 100.000` ke Ani (`status = 'completed'`).  
   - Saldo: `Ani +100.000`, `Budi 0`, `Cici -100.000`.
3. **Koreksi (`amend_expense_with_shares` -> `v2` aktif, `v1` jadi `superseded`):** Ternyata tagihan Listrik seharusnya `Rp 240.000` (`equal`: masing-masing `Rp 80.000`).  
   - Efek dari `v2`: Ani menalangi `240.000`, beban masing-masing `80.000`.  
   - Baris settlement Budi -> Ani `Rp 100.000` **tetap utuh** sebagai fakta kas historis.  
   - Saldo baru otomatis terkoreksi:
     - `Ani = (240.000 - 80.000) + (0 - 100.000) = +60.000`
     - `Budi = (0 - 80.000) + (100.000 - 0) = +20.000` *(kelebihan bayar Budi otomatis tercatat sebagai piutang!)*
     - `Cici = (0 - 80.000) + 0 = -80.000`
   - Cek invariant: `+60.000 + 20.000 - 80.000 = 0`.
   - Rekomendasi *Min-Cash-Flow*: Cici bayar `Rp 60.000` ke Ani dan `Rp 20.000` ke Budi. Tidak ada histori yang hilang!

---

## 5. Aturan Tanggal, Zona Waktu & Pemisahan Periode Laporan Bulanan

### 5.1 Aturan Zona Waktu
- Seluruh timestamp audit (`created_at`, `updated_at`, `confirmed_at`, `voided_at`, `reversed_at`, `completed_at`) disimpan dalam **`TIMESTAMPTZ` (UTC)**.
- Seluruh tanggal akuntansi (`expense_date`, `payment_date`, `scheduled_date`) disimpan dalam **`DATE`**.
- Batas hari/bulan ditentukan berdasarkan `households.timezone` (IANA timezone tervalidasi, default `'Asia/Jakarta'`).
- Validasi tanggal input: `expense_date` dan `payment_date` tidak boleh melampaui `today_in_household_tz + 1 day` (mencegah tanggal masa depan tidak sengaja yang mengacaukan laporan bulanan).

### 5.2 Pemisahan Periode Expense vs Settlement pada Laporan Bulanan

Agar tidak membingungkan *beban konsumsi* dengan *arus kas pelunasan*, Laporan Bulanan periode `M` (`YYYY-MM`, rentang `[start_date, end_date]` inklusif) **wajib** dipisahkan menjadi 3 bagian:

1. **Bagian A — Aktivitas Pengeluaran Bulan `M` (Basis Tanggal Transaksi `expense_date`):**
   - Hanya menghitung `expenses` dengan `status = 'active'` dan `expense_date` berada di bulan `M`.
   - Menghasilkan total pengeluaran bulanan, breakdown kategori, serta per anggota: `period_paid`, `period_share`, dan `period_expense_delta = period_paid - period_share`.
2. **Bagian B — Aktivitas Pelunasan Bulan `M` (Basis Tanggal Pembayaran `payment_date`):**
   - Menghitung `settlements` dengan `status = 'completed'` (termasuk baris `'reversal'` yang dibuat di bulan `M`) dan `payment_date` berada di bulan `M`.
   - Menghasilkan per anggota: `period_settled_out`, `period_settled_in`, dan `period_settlement_delta = period_settled_out - period_settled_in`.
   - Settlement `'pending'` dan `'cancelled'` ditampilkan dalam daftar informasi terpisah dan **tidak** memengaruhi angka `period_settlement_delta`.
3. **Bagian C — Rekonsiliasi Saldo Kumulatif (Opening → Closing):**
   - `opening_balance(u)`: Saldo bersih terkonfirmasi seluruh transaksi sebelum `start_date`.
   - `closing_balance(u) = opening_balance(u) + period_expense_delta(u) + period_settlement_delta(u)`.
   - Invariant verifikasi: $\sum_u \text{opening\_balance} = 0$, $\sum_u \text{period\_expense\_delta} = 0$, $\sum_u \text{period\_settlement\_delta} = 0$, dan $\sum_u \text{closing\_balance} = 0$.

**Contoh Kasus Lintas Bulan:**
- Pada **28 Desember**, Ani menalangi Wi-Fi `Rp 300.000` (berbagi 3 orang). Laporan **Desember** mencatat *Pengeluaran* `Rp 300.000`, *Pelunasan* `Rp 0`, dan *Closing Balance*: Ani `+200.000`, Budi `-100.000`, Cici `-100.000`.
- Pada **2 Januari**, Budi & Cici masing-masing melunasi `Rp 100.000` ke Ani. Laporan **Januari** mencatat *Pengeluaran Wi-Fi* **`Rp 0`** (tidak terhitung dua kali!), *Pelunasan* **`Rp 200.000`**, *Opening Balance* Januari = `Closing Balance` Desember, dan *Closing Balance* Januari = `Rp 0` untuk semua orang.

---

## 6. Matriks Test Cases Finansial & Invariant (`FIN-01` s.d. `FIN-19`)

| ID Uji | Skenario Pengujian | Expected Result |
| --- | --- | --- |
| `FIN-01` | Equal split `Rp 100.000` untuk 3 peserta (`user_id` A, B, C) | `A=33334n`, `B=33333n`, `C=33333n`; `SUM = 100000n` |
| `FIN-02` | Equal split `Rp 1` untuk 3 peserta | `A=1n`, `B=0n`, `C=0n`; `SUM = 1n` |
| `FIN-03` | Percentage split `Rp 10.000` dengan `33.33% / 33.33% / 33.34%` | `3333n`, `3333n`, `3334n`; `SUM = 10000n`; `SUM(bps) = 10000n` |
| `FIN-04` | Percentage split total `99.99%` atau `100.01%` | Ditolak (`PERCENTAGE_SUM_INVALID`) |
| `FIN-05` | Custom split selisih `+Rp 1` atau `-Rp 1` | Ditolak (`SHARE_SUM_MISMATCH`) |
| `FIN-06` | Nominal pengeluaran / settlement `0`, `-1`, atau `50.000.001` | Ditolak di Zod, domain, DB `CHECK` (`23514`), & RPC |
| `FIN-07` | Nominal maksimum `Rp 50.000.000` (`50000000n`) | Diterima; `formatRupiah(50000000n)` = `"Rp 50.000.000"` |
| `FIN-08` | `formatRupiah(-125000n)` & `parsePercentToBps("33.33")` | `"-Rp 125.000"` dan `3333n` tanpa `Number`/`parseFloat` |
| `FIN-09` | `amend_expense_with_shares` setelah settlement `completed` (kasus §4.4) | `v1` menjadi `'superseded'`, `v2` `'active'`; `Ani +60.000`, `Budi +20.000`, `Cici -80.000`; `SUM = 0n` |
| `FIN-10` | `void_expense` / `amend_expense_with_shares` saat ada `pending` settlement yang jadi melebihi saldo baru | Ditolak `PENDING_SETTLEMENT_CONFLICT`; baris lama tetap `'active'` |
| `FIN-11` | Dua `record_settlement` paralel (distinct `idempotency_key`) menguras saldo yang sama | Tepat 1 sukses, 1 gagal `INSUFFICIENT_SETTLEABLE_BALANCE`; `SUM(projected_balance) = 0n` |
| `FIN-12` | `reverse_completed_settlement` oleh `payee` / `admin` dengan alasan valid | Baris kompensasi `'reversal'` tercipta (`payer`/`payee` dibalik), saldo kembali, `audit_logs` tercatat, panggilan ke-2 ditolak |
| `FIN-13` | `pending` settlement berusia > 72 jam & aksi `remind` / `escalate` | Status tetap `'pending'` (reservasi utuh); `remind` ke-2 < 24 jam ditolak `REMIND_RATE_LIMITED`; `escalate` mengisi `escalated_*` |
| `FIN-14` | Rekonsiliasi Laporan Bulanan lintas bulan (Desember–Januari) | `opening + period_expense_delta + period_settlement_delta = closing` dan tiap penjumlahan kelompok `= 0n` |
| `FIN-15` | `create_expense_with_shares` saat ada `pending` settlement yang tidak terpengaruh | Transaksi sukses; reservasi `pending` tetap utuh; `SUM(confirmed_balance) = 0n` |
| `FIN-16` | `create_expense_with_shares` mengurangi kapasitas saldo namun masih `>=` reservasi `pending` | Transaksi sukses; `available_debt_to_settle` berkurang akurat tanpa melanggar reservasi `pending` |
| `FIN-17` | `create_expense_with_shares` membalik polaritas saldo atau menurunkan kapasitas di bawah reservasi `pending` | Ditolak `PENDING_SETTLEMENT_CONFLICT` (rollback atomik); baris tidak tersimpan; settlement `pending` tidak berubah |
| `FIN-18` | `create_expense_with_shares` berjalan bersamaan (`concurrent`) dengan `record_settlement` | Diserialisasi oleh advisory lock household; tepat satu kombinasi sah tanpa over-reservation; `SUM(confirmed_balance) = 0n` |
| `FIN-19` | `create_expense_with_shares` berjalan bersamaan (`concurrent`) dengan `confirm_settlement` | Diserialisasi oleh advisory lock household; hasil akhir konsisten pada kedua urutan eksekusi; `SUM(confirmed_balance) = 0n` |
