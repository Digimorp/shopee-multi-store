import { describe, it, expect, vi } from "vitest";
import { emitAppEvent, onAppEvent, PERIODS_CHANGED, STORES_CHANGED, uploadChangedPeriods } from "@/lib/appEvents";

// T-013 batch 28 A: sinyal "periode berubah" -> TopBar memuat ulang daftar periode SEKALI.
describe("PERIODS_CHANGED", () => {
  it("satu event -> satu muat ulang (bukan berulang); event lain tidak memicu", () => {
    const t = new EventTarget();
    const load = vi.fn();
    const off = onAppEvent(PERIODS_CHANGED, load, t);
    emitAppEvent(PERIODS_CHANGED, t);
    expect(load).toHaveBeenCalledTimes(1);
    emitAppEvent(STORES_CHANGED, t);
    expect(load).toHaveBeenCalledTimes(1);
    off();
    emitAppEvent(PERIODS_CHANGED, t);
    expect(load).toHaveBeenCalledTimes(1);
  });
  it("pasang-lepas-pasang (cleanup useEffect / StrictMode) tetap satu pendengar aktif", () => {
    const t = new EventTarget();
    const load = vi.fn();
    onAppEvent(PERIODS_CHANGED, load, t)();
    const off = onAppEvent(PERIODS_CHANGED, load, t);
    emitAppEvent(PERIODS_CHANGED, t);
    expect(load).toHaveBeenCalledTimes(1);
    off();
  });
  it("tanpa window (server) aman: tidak error", () => {
    expect(() => emitAppEvent(PERIODS_CHANGED, null)).not.toThrow();
    expect(() => onAppEvent(PERIODS_CHANGED, () => {}, null)()).not.toThrow();
  });
  it("upload: satu sinyal per klik, hanya bila ada file berhasil", () => {
    expect(uploadChangedPeriods([{ status: "berhasil" }, { status: "berhasil" }, { status: "gagal" }])).toBe(true);
    expect(uploadChangedPeriods([{ status: "gagal" }, { status: "dilewati" }])).toBe(false);
    expect(uploadChangedPeriods([])).toBe(false);
  });
});
