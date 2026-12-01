import { createHash } from "crypto";

/**
 * T-013 batch 23: kunci baris Income Report (uang masuk per baris, idempoten).
 *
 * Kunci dihitung dari `raw` (isi baris file apa adanya) TANPA kolom Status dan Saldo Akhir: status
 * bisa berubah antar-file (mis. file On Proses vs file utama), dan Saldo Akhir adalah saldo berjalan
 * akun yang bisa dihitung berbeda antar-file untuk transaksi yang sama (batch 24). Pada file nyata,
 * Tanggal + Tipe + Deskripsi + No. Pesanan + Jenis + Jumlah sudah unik; kembar persis ditangani
 * nomor kemunculan (pickNewRows).
 * Raw di-JSON-roundtrip dulu supaya baris baru (Date/number dari xlsx) dan baris lama dari DB
 * (sudah tersimpan sebagai JSON) menghasilkan kunci yang sama persis.
 * Nilai diurutkan menurut header, dinormalisasi (trim, spasi ganda jadi satu, huruf kecil),
 * digabung, lalu di-hash sha1.
 */
const norm = (s: unknown) => String(s ?? "").trim().replace(/\s+/g, " ").toLowerCase();

// Nama header dinormalisasi sama dengan parser (trim, spasi ganda jadi satu, huruf kecil).
const EXCLUDED_HEADERS = new Set([
  "status",
  "status transaksi",
  "saldo akhir",
  "saldo",
  "ending balance",
  "balance",
]);

export function incomeRowKey(raw: unknown): string {
  const obj = raw == null ? {} : JSON.parse(JSON.stringify(raw));
  const parts =
    obj && typeof obj === "object" && !Array.isArray(obj)
      ? Object.keys(obj)
          .map((h) => [norm(h), norm(obj[h])] as const)
          .filter(([h]) => h !== "" && !EXCLUDED_HEADERS.has(h))
          .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
          .map(([h, v]) => `${h}=${v}`)
      : [norm(JSON.stringify(obj))];
  return createHash("sha1").update(parts.join("\u001f")).digest("hex");
}

/** Jumlah baris per kunci (untuk baris yang sudah ada di DB). */
export function countKeys(raws: unknown[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of raws) {
    const k = incomeRowKey(r);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

/**
 * Pilih baris yang BELUM ada. Baris kembar persis dalam satu file tetap sah: kemunculan ke-n dari
 * suatu kunci dimasukkan hanya jika jumlah baris DB dengan kunci itu < n.
 */
export function pickNewRows<T>(
  rows: T[],
  keyOf: (r: T) => string,
  existingCount: Map<string, number>
): { fresh: T[]; existing: T[] } {
  const seen = new Map<string, number>();
  const fresh: T[] = [];
  const existing: T[] = [];
  for (const r of rows) {
    const k = keyOf(r);
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    if ((existingCount.get(k) ?? 0) < n) fresh.push(r);
    else existing.push(r);
  }
  return { fresh, existing };
}
