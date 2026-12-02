/**
 * T-013 batch 30: cache hasil /api/alerts di memori proses server.
 *
 * - TTL 120 detik. Best-effort: di serverless (Vercel) tiap instance punya memori sendiri dan bisa
 *   dimatikan kapan saja, jadi cache hanya mengurangi beban, bukan jaminan.
 * - Kunci = id pengguna + daftar storeIds TERURUT + rentang periode -> tidak berbagi antar pengguna
 *   maupun antar kombinasi toko. Kunci dibentuk SETELAH rbac/resolveFilters, jadi isinya hanya toko
 *   yang memang boleh dibaca pengguna itu.
 * - invalidateAlertsCache() dipanggil route yang mengubah data (upload pesanan, import/hapus import
 *   uang, ubah/hapus pesanan, klasifikasi retur) -> instance yang sama langsung segar; instance lain
 *   segar paling lambat setelah TTL.
 */
export const ALERTS_CACHE_TTL_MS = 120_000;
const MAX_ENTRIES = 500;

type Entry = { at: number; value: Promise<unknown> };
const store = new Map<string, Entry>();

export function alertsCacheKey(userId: string, storeIds: string[], from: Date, to: Date): string {
  return [userId, [...storeIds].sort().join(","), from.toISOString(), to.toISOString()].join("|");
}

/** Ambil dari cache bila belum kedaluwarsa; kalau tidak, hitung (permintaan bersamaan berbagi satu hitungan). */
export function cachedAlerts<T>(key: string, compute: () => Promise<T>, now: number = Date.now()): Promise<T> {
  const hit = store.get(key);
  if (hit && now - hit.at < ALERTS_CACHE_TTL_MS) return hit.value as Promise<T>;
  if (store.size >= MAX_ENTRIES) {
    for (const [k, e] of store) if (now - e.at >= ALERTS_CACHE_TTL_MS) store.delete(k);
    if (store.size >= MAX_ENTRIES) store.clear();
  }
  const value = compute().catch((e) => {
    store.delete(key); // gagal -> jangan disimpan
    throw e;
  });
  store.set(key, { at: now, value });
  return value;
}

/** Buang seluruh cache peringatan (data pesanan/uang berubah). */
export function invalidateAlertsCache(): void {
  store.clear();
}
