import { isUploadLabelKind, type UploadLabelKind } from "@/lib/uploadLabel";

/**
 * T-013 batch 25 C: Riwayat Upload digabung (Laporan Pesanan + Income Report) jadi satu daftar,
 * plus ringkasan "Kelengkapan" per periode berlabel. Hanya tampilan; tidak ada hitungan yang berubah.
 */
export type HistorySource = "pesanan" | "uang";
export type HistoryRow = {
  id: string;
  source: HistorySource;
  createdAt: string;
  storeId: string;
  store: string;
  kind: UploadLabelKind | null;
  periodKey: string | null;
  fileName: string;
  rowsText: string;
  admin: string;
  isDeleted: boolean;
  isSuperseded: boolean;
  /** Import uang asli (untuk dialog hapus). */
  importRef?: any;
};

const fmtN = (n: number) => new Intl.NumberFormat("id-ID").format(Number(n) || 0);
const storeText = (code?: string, name?: string) => (code && name ? `${code} - ${name}` : code || name || "-");
const asKind = (k: unknown): UploadLabelKind | null => (isUploadLabelKind(k) ? k : null);

/** Gabung log pesanan (/api/uploads) + import uang (/api/income/imports), terbaru di atas. */
export function mergeUploadHistory(logs: any[], imports: any[]): HistoryRow[] {
  const a: HistoryRow[] = (logs ?? []).map((l) => ({
    id: `p-${l.id}`,
    source: "pesanan",
    createdAt: new Date(l.createdAt).toISOString(),
    storeId: l.storeId,
    store: storeText(l.store?.code, l.store?.name),
    kind: asKind(l.kind),
    periodKey: l.periodKey ?? null,
    fileName: l.fileName,
    rowsText: `${fmtN(l.totalRows)} baris, ${fmtN(l.successRows)} sukses`,
    admin: l.admin?.name ?? "-",
    isDeleted: false,
    isSuperseded: false,
  }));
  const b: HistoryRow[] = (imports ?? []).map((i) => ({
    id: `u-${i.id}`,
    source: "uang",
    createdAt: new Date(i.createdAt).toISOString(),
    storeId: i.storeId,
    store: storeText(i.store, i.storeName),
    kind: asKind(i.kind),
    periodKey: i.periodKey ?? null,
    fileName: i.fileName,
    rowsText: `${fmtN(i.totalRows)} baru masuk`,
    admin: i.uploadedBy ?? "-",
    isDeleted: !!i.isDeleted,
    isSuperseded: !!i.isSuperseded,
    importRef: i,
  }));
  return [...a, ...b].sort((x, y) => (x.createdAt < y.createdAt ? 1 : x.createdAt > y.createdAt ? -1 : 0));
}

export type CompletenessCell = { pesanan: boolean; uang: boolean };
export type CompletenessRow = {
  periodKey: string;
  storeId: string;
  store: string;
  UTAMA: CompletenessCell;
  ON_PROSES: CompletenessCell;
};

/**
 * Kelengkapan per periode (dan per toko) dari data BERLABEL saja. Import uang yang dihapus tidak dihitung.
 * Terbaru di atas. Tujuannya mengingatkan file yang terlewat, bukan menghitung apa pun.
 */
export function uploadCompleteness(rows: HistoryRow[]): CompletenessRow[] {
  const map = new Map<string, CompletenessRow>();
  for (const r of rows) {
    if (!r.kind || !r.periodKey || r.isDeleted) continue;
    const id = `${r.periodKey}|${r.storeId}`;
    let c = map.get(id);
    if (!c) {
      c = {
        periodKey: r.periodKey,
        storeId: r.storeId,
        store: r.store,
        UTAMA: { pesanan: false, uang: false },
        ON_PROSES: { pesanan: false, uang: false },
      };
      map.set(id, c);
    }
    c[r.kind][r.source] = true;
  }
  return [...map.values()].sort((x, y) =>
    x.periodKey !== y.periodKey ? (x.periodKey < y.periodKey ? 1 : -1) : x.store.localeCompare(y.store)
  );
}
