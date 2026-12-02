/**
 * T-013 batch 28: sinyal kecil antar-komponen di browser (Event di window) supaya data bersama
 * dimuat ulang tanpa pindah halaman. Hanya memicu muat ulang; tidak membawa data.
 *  - PERIODS_CHANGED: upload sukses / import uang dihapus -> TopBar memuat ulang daftar periode (sekali).
 *  - STORES_CHANGED : nama/status toko disimpan -> pemilih toko memuat ulang /api/stores.
 */
export const PERIODS_CHANGED = "app:periods-changed";
export const STORES_CHANGED = "app:stores-changed";
export type AppEventName = typeof PERIODS_CHANGED | typeof STORES_CHANGED;

const defaultTarget = (): EventTarget | null => (typeof window === "undefined" ? null : window);

export function emitAppEvent(name: AppEventName, target: EventTarget | null = defaultTarget()): void {
  target?.dispatchEvent(new Event(name));
}

/** Dengarkan event; kembalikan fungsi berhenti mendengar (untuk cleanup useEffect). */
export function onAppEvent(name: AppEventName, cb: () => void, target: EventTarget | null = defaultTarget()): () => void {
  if (!target) return () => {};
  const h = () => cb();
  target.addEventListener(name, h);
  return () => target.removeEventListener(name, h);
}

/** Satu klik upload (bisa beberapa file) -> paling banyak SATU sinyal, hanya bila ada file yang berhasil. */
export const uploadChangedPeriods = (items: { status: string }[]) => items.some((i) => i.status === "berhasil");

