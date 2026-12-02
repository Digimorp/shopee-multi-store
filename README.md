# Sistem Management Input & Laporan Penjualan Shopee Multi-Toko

Stack: Next.js 14 (App Router) + TypeScript + Tailwind CSS + Prisma + PostgreSQL + NextAuth.

## Fitur

- Role: Owner (akses 14 toko) & Admin Toko (akses toko yang dimapping).
- Upload & parsing laporan Shopee (xlsx/csv), auto-klasifikasi status: Cancel, Retur, Transit, Pending Settlement, Selesai.
  Aturan mapping status bisa diedit lewat UI (`/settings/status-mapping`) tanpa deploy.
- Perhitungan Profit HPP (Nett) & Profit Agen (harga katalog diskon 50%) per SKU, snapshot per transaksi.
- Dashboard: summary cards, tren omzet/profit, Top 15 produk (omzet & unit).
- Keuangan & Rekonsiliasi: satu halaman, tab Uang Cair / Selesai, belum cair / Transit / Selisih / Belum Ketemu / Semua Order + Reconciliation Rate + Adjustment Shopee.
- Laporan Profit & Barang Keluar: satu tabel per-SKU (unit keluar, kontribusi omzet, omzet bruto, uang cair, profit HPP, profit agen, selisih), toggle urutkan Profit HPP / Unit Terjual.
- Retur & Pembatalan: kartu ringkasan (unit batal/retur, layak restok, rusak, beban kerugian HPP) + action Restok Gudang / Barang Rusak.
- Performa Toko: perbandingan omzet & profit per toko (tabel + grafik batang).
- Laporan Rekapan: siklus cut-off 26–25, komparasi bulanan, rekap tahunan multi-toko.
- Export: setiap laporan bisa diunduh Excel (angka numerik, bisa disum) atau PDF (tabel detail per baris, multi-halaman) via `/api/reports/export`.
- Settings: User Management + mapping toko, Master Data Toko, Master Produk & HPP global (+import Excel), Mapping Status Pesanan, Period & Cut-Off Lock.

---

## 1. Jalankan di Lokal (via terminal / Claude Code)

Prasyarat: Node.js 18+ dan npm. **Tidak perlu install PostgreSQL** — script `db:setup` mengunduh
PostgreSQL 17 portable (binaries dari Maven Central, tanpa admin / tanpa Windows service) ke folder `.localpg/`.

```bash
# 1. Masuk ke folder project & install dependencies
cd shopee-multi-store
npm install

# 2. Environment variable
cp .env.example .env
# .env.example sudah menunjuk ke Postgres lokal (postgres:postgres@localhost:5432/shopee_multi_store).
# Ganti NEXTAUTH_SECRET: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"

# 3. Siapkan database lokal (unduh + initdb + start server di port 5432)
npm run db:setup

# 4. Buat tabel + isi data awal (14 toko, 1 Owner, 4 Admin Toko, contoh produk)
npx prisma migrate deploy
npx prisma db seed

# 5. Jalankan aplikasi
npm run dev
```

Kontrol server DB kapan saja: `npm run db:start` · `npm run db:stop` · `npm run db:status` · `npm run db:restart`.
Server tidak auto-start saat Windows boot — jalankan `npm run db:start` sebelum `npm run dev`.

> Sudah punya PostgreSQL sendiri (service Windows, Docker, Supabase/Neon)? Lewati `db:setup`,
> cukup set `DATABASE_URL` di `.env` lalu lanjut ke langkah 4.

Buka `http://localhost:3000`. Login dengan salah satu akun hasil seed:

| Role       | Email               | Password    |
|------------|----------------------|-------------|
| Owner      | owner@company.com    | password123 |
| Admin Toko | admin1@company.com   | password123 |
| Admin Toko | admin2@company.com   | password123 |
| Admin Toko | admin3@company.com   | password123 |
| Admin Toko | admin4@company.com   | password123 |

**Ganti password default ini sebelum dipakai produksi**, lewat menu Settings > User Management.

### Format kolom file upload Shopee

Parser membaca header umum export Seller Centre Bahasa Indonesia: `No. Pesanan`, `Status Pesanan`, `Nomor Referensi SKU`/`SKU Induk`, `Nama Produk`, `Jumlah`, `Harga Setelah Diskon`, `Total Pembayaran`, `Total Penghasilan`, `Waktu Pesanan Dibuat`, `Waktu Dana Dilepaskan`. Kalau format export toko kamu beda penamaan kolom, sesuaikan daftar alias di `src/lib/parseShopee.ts` (variabel `HEADER_ALIASES`).

---

## 2. Push ke GitHub

```bash
git init
git add .
git commit -m "Initial commit: Sistem Input & Laporan Shopee Multi-Toko"

# Buat repo baru di GitHub dulu (lewat web atau gh cli), lalu:
git branch -M main
git remote add origin https://github.com/<username>/<nama-repo>.git
git push -u origin main
```

Kalau pakai GitHub CLI:

```bash
gh repo create <nama-repo> --private --source=. --remote=origin --push
```

---

## 3. Deploy ke Vercel + Neon

`.localpg/` hanya untuk dev dan tidak ikut ter-deploy.

### 3.1 Buat database di Neon

1. Buat project di https://neon.tech (region terdekat, mis. Singapore `ap-southeast-1`).
2. Di **Connection Details** ambil DUA string:
   - **Pooled** (host mengandung `-pooler`) -> ini `DATABASE_URL`. Tambahkan `&pgbouncer=true` di ujungnya.
   - **Direct** (matikan toggle "Pooled connection") -> ini `DIRECT_URL`.
   Contoh:
   ```
   DATABASE_URL=postgresql://neondb_owner:xxx@ep-abc-123-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&pgbouncer=true
   DIRECT_URL=postgresql://neondb_owner:xxx@ep-abc-123.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
   ```

### 3.2 Jalankan migrasi + seed ke Neon (dari lokal, sekali di awal)

```bash
# pakai string Neon sementara
$env:DATABASE_URL="<pooled>"; $env:DIRECT_URL="<direct>"    # PowerShell
npx prisma migrate deploy
npx prisma db seed
```

### 3.3 Import ke Vercel

1. https://vercel.com/new -> Import Git Repository -> pilih `shopee-multi-store`.
2. Framework Preset: Next.js (auto). Build Command biarkan default (`npm run build` = `prisma generate && next build`).
3. **Environment Variables** (semua environment):
   | Key | Value |
   |---|---|
   | `DATABASE_URL` | string **pooled** Neon (`...-pooler...&pgbouncer=true`) |
   | `DIRECT_URL` | string **direct** Neon |
   | `NEXTAUTH_SECRET` | random baru: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
   | `NEXTAUTH_URL` | `https://<nama-project>.vercel.app` (isi/update setelah tahu domain, lalu redeploy) |
4. **Deploy**.

### 3.4 Migrasi berikutnya

Setiap ada perubahan `schema.prisma`: buat migration lokal (`npx prisma migrate dev --name xxx`), commit,
lalu sebelum/sesudah push jalankan `npx prisma migrate deploy` dengan env Neon (langkah 3.2).
Atau ubah Build Command Vercel jadi `prisma generate && prisma migrate deploy && next build` supaya otomatis.

### 3.5 Selesai

Buka `https://<nama-project>.vercel.app`, login akun hasil seed (ganti password default lewat Settings > User Management).
Tiap push ke `main` auto-deploy.

---

## Struktur Folder

```
shopee-multi-store/
├── prisma/
│   ├── schema.prisma      # Skema database (User, Store, Product, Order, dst)
│   ├── migrations/        # Riwayat migrasi (dibuat prisma migrate)
│   └── seed.ts            # Data awal: 14 toko, owner, 4 admin toko
├── scripts/
│   ├── db-setup.mjs       # Unduh + initdb PostgreSQL portable ke .localpg/
│   └── db.mjs             # start/stop/status/restart server DB lokal
├── .localpg/              # PostgreSQL portable + data (gitignored, lokal saja)
├── src/
│   ├── app/
│   │   ├── login/                # Halaman login
│   │   ├── (protected)/          # Group route yang butuh login (Sidebar + TopBar)
│   │   │   ├── dashboard/  input/  keuangan/  laporan-profit/
│   │   │   ├── laporan-barang-keluar/  performa-toko/  retur-cancel/  laporan-rekap/
│   │   │   └── settings/{users,stores,products,status-mapping,periods}/
│   │   └── api/                  # upload, orders, status-mappings, reports/*, reports/export
│   ├── components/               # TopBar, Sidebar, DataTable, TrendChart, ExportButtons, dll
│   ├── lib/                      # prisma, auth, rbac, parseShopee, classification, profit,
│   │                             #   reports (dataset builder), export (xlsx), pdf (tabel PDF)
│   └── middleware.ts             # Proteksi route + role guard
└── README.md
```

## Catatan Desain

- **RBAC**: Owner otomatis punya akses ke semua toko aktif. Admin Toko dibatasi lewat tabel `UserStore` (mapping banyak-ke-banyak).
- **Master Produk global**: 1 SKU = 1 HPP + 1 Harga Katalog untuk semua toko (bukan per toko). Hanya Owner yang bisa menambah/mengubah (`/settings/products`).
- **Klasifikasi status pesanan** dilakukan otomatis saat upload berdasarkan kolom "Status Pesanan" + ada/tidaknya tanggal dana dilepaskan (untuk membedakan "Selesai (cair)" vs "Sudah sampai, belum cair").
- **Profit HPP vs Profit Agen** dihitung per baris transaksi saat upload (snapshot HPP & harga katalog saat itu), supaya laporan histori tidak berubah kalau HPP di master diedit belakangan.
- **Cut-off period** (26–25) dihitung otomatis per tanggal transaksi (`src/lib/period.ts`) dan disimpan sebagai `periodKey` di setiap order, dipakai untuk rekap bulanan & lock periode.
- **Export**: satu endpoint `/api/reports/export?report=<key>&format=xlsx|pdf` melayani semua laporan.
  Excel (exceljs) menaruh nilai sebagai angka asli (bisa disum/di-pivot); PDF (pdfkit) berupa tabel
  detail per baris, landscape, header kolom berulang tiap halaman, plus blok Ringkasan. Tidak butuh
  Chromium/puppeteer.
- **Klasifikasi status** dibaca dari tabel `status_mappings` (editable di UI). Jika tabel kosong,
  fallback ke aturan bawaan `src/lib/classification.ts`. Pembeda Selesai-cair vs Belum-cair dari
  ada/tidaknya "Waktu Dana Dilepaskan", bukan dari teks status.
