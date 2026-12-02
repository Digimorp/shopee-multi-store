import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ALERT_STALE_MS, createAlertRefresher } from "@/lib/alertRefresh";
import { emitAppEvent, PERIODS_CHANGED } from "@/lib/appEvents";

// T-013 batch 30: AlertBell tanpa polling; pemicu muat ulang = mount, rute berubah, fokus > 5 menit, sinyal upload.
function setup() {
  let t = 1_000_000;
  let visible = true;
  const events = new EventTarget();
  const doc = new EventTarget();
  const signals: AbortSignal[] = [];
  const load = vi.fn(async (s: AbortSignal) => {
    signals.push(s);
  });
  const r = createAlertRefresher({
    load,
    now: () => t,
    events,
    visibility: { target: doc, isVisible: () => visible },
  });
  return {
    r,
    load,
    signals,
    events,
    advance: (ms: number) => (t += ms),
    show: (v: boolean) => {
      visible = v;
      doc.dispatchEvent(new Event("visibilitychange"));
    },
  };
}

describe("createAlertRefresher", () => {
  it("tidak memuat sendiri; refresh() (mount / rute berubah) memuat sekali", () => {
    const { r, load } = setup();
    expect(load).not.toHaveBeenCalled();
    r.refresh();
    expect(load).toHaveBeenCalledTimes(1);
  });
  it("pindah rute saat permintaan berjalan -> permintaan lama dibatalkan (tidak menumpuk)", () => {
    const { r, signals } = setup();
    r.refresh();
    r.refresh();
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
  });
  it("tab aktif lagi: <= 5 menit tidak memuat, > 5 menit memuat", () => {
    const { r, load, advance, show } = setup();
    r.refresh();
    advance(ALERT_STALE_MS);
    show(true);
    expect(load).toHaveBeenCalledTimes(1);
    advance(1);
    show(false); // tab disembunyikan -> tidak memuat
    expect(load).toHaveBeenCalledTimes(1);
    show(true);
    expect(load).toHaveBeenCalledTimes(2);
  });
  it("sinyal upload/hapus import (PERIODS_CHANGED) memuat ulang", () => {
    const { r, load, events } = setup();
    r.refresh();
    emitAppEvent(PERIODS_CHANGED, events);
    expect(load).toHaveBeenCalledTimes(2);
  });
  it("stop(): listener dilepas, permintaan berjalan dibatalkan, refresh diabaikan", () => {
    const { r, load, events, signals, advance, show } = setup();
    r.refresh();
    r.stop();
    expect(signals[0].aborted).toBe(true);
    emitAppEvent(PERIODS_CHANGED, events);
    advance(ALERT_STALE_MS + 1);
    show(true);
    r.refresh();
    expect(load).toHaveBeenCalledTimes(1);
  });
  it("tidak ada waktu berjalan sendiri: tanpa pemicu, 1 jam berlalu tetap 1 muat", () => {
    vi.useFakeTimers();
    try {
      const { r, load } = setup();
      r.refresh();
      vi.advanceTimersByTime(3_600_000);
      expect(load).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("AlertBell: tidak ada polling interval", () => {
  const src = readFileSync(join(process.cwd(), "src/components/AlertBell.tsx"), "utf8");
  it("tidak memakai setInterval/setTimeout; memakai createAlertRefresher + pathname/qs", () => {
    expect(src).not.toMatch(/setInterval|setTimeout/);
    expect(src).toContain("createAlertRefresher");
    expect(src).toMatch(/\[pathname, qs\]/);
    expect(src).toContain("r.stop()");
  });
});
