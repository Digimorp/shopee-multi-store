import { onAppEvent, PERIODS_CHANGED } from "@/lib/appEvents";

/**
 * T-013 batch 30: kapan AlertBell memuat /api/alerts -- TANPA polling interval.
 *  - refresh(): dipanggil komponen saat tampil pertama & saat rute/filter berubah. Permintaan lama
 *    yang belum selesai dibatalkan (AbortController) -> tidak menumpuk.
 *  - Tab browser kembali aktif (visibilitychange) -> muat ulang hanya bila data > 5 menit.
 *  - Sinyal PERIODS_CHANGED (upload sukses / import uang dihapus, batch 28) -> muat ulang.
 *  - stop(): lepas semua listener + batalkan permintaan berjalan (saat komponen dilepas).
 * Dipisah dari komponen supaya pemicunya bisa dites tanpa DOM.
 */
export const ALERT_STALE_MS = 5 * 60_000;

export type AlertRefresherOpts = {
  load: (signal: AbortSignal) => Promise<unknown>;
  now?: () => number;
  /** Target sinyal aplikasi (default window). */
  events?: EventTarget | null;
  /** Target visibilitychange + cek tampil (default document). */
  visibility?: { target: EventTarget; isVisible: () => boolean } | null;
};

const defaultVisibility = () =>
  typeof document === "undefined"
    ? null
    : { target: document as EventTarget, isVisible: () => document.visibilityState === "visible" };

export function createAlertRefresher(opts: AlertRefresherOpts) {
  const now = opts.now ?? Date.now;
  const vis = opts.visibility === undefined ? defaultVisibility() : opts.visibility;
  let lastAt = -Infinity;
  let ctrl: AbortController | null = null;
  let stopped = false;

  const refresh = () => {
    if (stopped) return;
    ctrl?.abort();
    const c = new AbortController();
    ctrl = c;
    lastAt = now();
    opts
      .load(c.signal)
      .catch(() => {})
      .finally(() => {
        if (ctrl === c) ctrl = null;
      });
  };

  const onVisible = () => {
    if (vis?.isVisible() && now() - lastAt > ALERT_STALE_MS) refresh();
  };
  vis?.target.addEventListener("visibilitychange", onVisible);
  const offSignal = onAppEvent(PERIODS_CHANGED, refresh, opts.events);

  return {
    refresh,
    stop() {
      stopped = true;
      ctrl?.abort();
      ctrl = null;
      vis?.target.removeEventListener("visibilitychange", onVisible);
      offSignal();
    },
  };
}
