/**
 * T-013 batch 15 (D) + batch 16 (B): menu On Proses -- pesanan yang uangnya BELUM masuk, dari SEMUA
 * periode, dalam 2 kelompok:
 *   1. "Dalam pengiriman"     = status TRANSIT.
 *   2. "Selesai, belum cair"  = pesanan Selesai (atau PENDING_SETTLEMENT lama) yang BELUM punya entri
 *      Income aktif. Penentuannya TIDAK ditulis ulang di sini: memakai hasil reconcile() Rekonsiliasi
 *      (category BELUM_KETEMU sisi pesanan), jadi definisinya selalu sama dengan Rekonsiliasi.
 * Pesanan keluar otomatis saat entri Income-nya masuk (reconcile jadi MATCH/SELISIH). Batal/Retur
 * tidak pernah masuk. Hanya tampilan: tanpa rumus/schema baru. Omzet = Omzet Pesanan (grossOmzet).
 */
export const ON_PROSES_GROUPS = ["DIKIRIM", "BELUM_CAIR"] as const;
export type OnProsesGroupKey = (typeof ON_PROSES_GROUPS)[number];
export const ON_PROSES_GROUP_LABEL: Record<OnProsesGroupKey, string> = {
  DIKIRIM: "Dalam pengiriman",
  BELUM_CAIR: "Selesai, belum cair",
};
export type AgeBucket = "0-3" | "4-7" | ">7";
export const AGE_BUCKETS: AgeBucket[] = ["0-3", "4-7", ">7"];
/** Keterangan acuan umur per grup (batch 31). */
export const ON_PROSES_AGE_NOTE: Record<OnProsesGroupKey, string | null> = {
  DIKIRIM: null,
  BELUM_CAIR: "umur sejak pesanan Selesai",
};

/** Bagian ReconItem (src/lib/reconciliation.ts) yang dipakai di sini. */
export type ReconLike = {
  orderSn: string;
  storeCode: string;
  productName: string;
  status: string;
  category: string;
  side: string;
  orderCreatedAt: string | null;
  /** Waktu Pesanan Selesai terbaru (dari reconcile(), batch 29). */
  completedAt?: string | null;
};
export type OnProsesRow = {
  orderSn: string;
  orderCreatedAt: string;
  storeCode: string;
  productName: string;
  group: OnProsesGroupKey;
  ageDays: number;
  bucket: AgeBucket;
  omzet: number;
};
export type OnProsesGroup = { group: OnProsesGroupKey; bucket: AgeBucket; count: number; omzet: number };
export type OnProsesResult = {
  summary: { count: number; omzet: number; oldestDays: number | null };
  groups: OnProsesGroup[];
  rows: OnProsesRow[];
};

const DAY = 86_400_000;
/** Umur = hari penuh sejak tanggal acuan (0 = kurang dari 24 jam). */
export const ageDays = (created: Date, now: Date) => Math.max(0, Math.floor((now.getTime() - created.getTime()) / DAY));
export const ageBucket = (days: number): AgeBucket => (days <= 3 ? "0-3" : days <= 7 ? "4-7" : ">7");

/** Kelompok On Proses untuk satu item Rekonsiliasi; null = bukan On Proses. */
export function onProsesGroupOf(item: Pick<ReconLike, "status" | "category" | "side">): OnProsesGroupKey | null {
  if (item.status === "TRANSIT") return "DIKIRIM";
  // Selesai/PENDING_SETTLEMENT tanpa entri Income aktif (definisi Rekonsiliasi).
  if (item.category === "BELUM_KETEMU" && item.side === "order") return "BELUM_CAIR";
  return null;
}

/**
 * @param items hasil reconcile() lintas semua periode
 * @param omzetBySn Omzet Pesanan per `${storeCode}|${orderSn}` (jumlah grossOmzet baris pesanan)
 */
export function buildOnProses(items: ReconLike[], omzetBySn: Map<string, number>, now = new Date()): OnProsesResult {
  const rows: OnProsesRow[] = [];
  for (const it of items) {
    const group = onProsesGroupOf(it);
    if (!group || !it.orderCreatedAt) continue;
    // T-013 batch 31: BELUM_CAIR = umur sejak pesanan Selesai (fungsi bersama belumCairAgeDays, sama dengan
    // sub-tab Uang Cair / peringatan / Cek Kecocokan); DIKIRIM tetap sejak pesanan dibuat.
    const days = group === "BELUM_CAIR" ? belumCairAgeDays(it, now) : ageDays(new Date(it.orderCreatedAt), now);
    rows.push({
      orderSn: it.orderSn,
      orderCreatedAt: it.orderCreatedAt,
      storeCode: it.storeCode,
      productName: it.productName,
      group,
      ageDays: days,
      bucket: ageBucket(days),
      omzet: omzetBySn.get(`${it.storeCode}|${it.orderSn}`) ?? 0,
    });
  }
  rows.sort((a, b) => b.ageDays - a.ageDays || a.orderSn.localeCompare(b.orderSn));

  const groups: OnProsesGroup[] = [];
  for (const group of ON_PROSES_GROUPS) {
    for (const bucket of AGE_BUCKETS) {
      const hit = rows.filter((r) => r.group === group && r.bucket === bucket);
      groups.push({ group, bucket, count: hit.length, omzet: hit.reduce((s, r) => s + r.omzet, 0) });
    }
  }
  return {
    summary: {
      count: rows.length,
      omzet: rows.reduce((s, r) => s + r.omzet, 0),
      oldestDays: rows.length ? rows[0].ageDays : null,
    },
    groups,
    rows,
  };
}

// ---------------------------------------------------------------------------
// T-013 batch 29: SATU definisi "Selesai, belum cair" (pengganti "Uang Mengambang" berbasis status
// PENDING_SETTLEMENT, yang tidak pernah terisi lagi sejak skema resmi Order.all). Dipakai Dashboard,
// peringatan, tab Uang Cair, Per Toko, ekspor, Cek Kecocokan, dan On Proses. Jangan tulis ulang di tempat lain.
// ---------------------------------------------------------------------------
export type BelumCairLike = Pick<ReconLike, "orderSn" | "storeCode" | "status" | "category" | "side" | "orderCreatedAt"> & {
  estimasi: number;
  completedAt?: string | null;
};

/** Item reconcile() yang termasuk "Selesai, belum cair" (= On Proses grup BELUM_CAIR). */
export const isBelumCair = (item: Pick<ReconLike, "status" | "category" | "side">) => onProsesGroupOf(item) === "BELUM_CAIR";
export function belumCairItems<T extends Pick<ReconLike, "status" | "category" | "side">>(items: T[]): T[] {
  return items.filter(isBelumCair);
}
/** Umur hari sejak Waktu Pesanan Selesai (fallback: waktu pesanan dibuat). */
export function belumCairAgeDays(item: { completedAt?: string | null; orderCreatedAt: string | null }, now: Date): number {
  const ref = item.completedAt ?? item.orderCreatedAt;
  return ref ? ageDays(new Date(ref), now) : 0;
}

export type BelumCairTally = { count: number; estimasi: number };
export type BelumCairSummary = BelumCairTally & {
  byStore: Map<string, BelumCairTally>;
  /** pesanan dengan umur > staleDays (hanya bila staleDays diberikan) */
  stale: BelumCairTally;
};
/** Ringkasan "Selesai, belum cair": jumlah pesanan + estimasi uang (Rp), total dan per kode toko. */
export function summarizeBelumCair(items: BelumCairLike[], opts: { now?: Date; staleDays?: number } = {}): BelumCairSummary {
  const now = opts.now ?? new Date();
  const out: BelumCairSummary = { count: 0, estimasi: 0, byStore: new Map(), stale: { count: 0, estimasi: 0 } };
  for (const it of belumCairItems(items)) {
    out.count++;
    out.estimasi += it.estimasi;
    const st = out.byStore.get(it.storeCode) ?? { count: 0, estimasi: 0 };
    st.count++;
    st.estimasi += it.estimasi;
    out.byStore.set(it.storeCode, st);
    if (opts.staleDays != null && belumCairAgeDays(it, now) > opts.staleDays) {
      out.stale.count++;
      out.stale.estimasi += it.estimasi;
    }
  }
  return out;
}
export const BELUM_CAIR_LABEL = "Selesai, belum cair";
export const BELUM_CAIR_ESTIMASI_NOTE = "Estimasi, belum masuk Uang Cair";

export type BelumCairRow = {
  orderSn: string;
  storeCode: string;
  productName: string;
  status: string;
  estimasi: number;
  ageDays: number;
  orderCreatedAt: string | null;
  completedAt: string | null;
};
/** Baris daftar "Selesai, belum cair" (tab Uang Cair + ekspornya), terlama di atas. */
export function belumCairRows(items: (BelumCairLike & { productName: string })[], now = new Date()): BelumCairRow[] {
  return belumCairItems(items)
    .map((it) => ({
      orderSn: it.orderSn,
      storeCode: it.storeCode,
      productName: it.productName,
      status: it.status,
      estimasi: it.estimasi,
      ageDays: belumCairAgeDays(it, now),
      orderCreatedAt: it.orderCreatedAt,
      completedAt: it.completedAt ?? null,
    }))
    .sort((a, b) => b.ageDays - a.ageDays || a.orderSn.localeCompare(b.orderSn));
}

