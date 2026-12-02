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

// T-013 batch 28 C: nama toko baru tampil tanpa muat ulang manual.
import { createJsonCache } from "@/lib/appEvents";
describe("createJsonCache + STORES_CHANGED", () => {
  it("satu fetch per URL; invalidate + sinyal -> pemilih toko memuat nama baru (sekali)", async () => {
    let name = "Toko Lama";
    const fetchJson = vi.fn(async () => ({ stores: [{ id: "s1", name }] }));
    const cache = createJsonCache(fetchJson);
    const t = new EventTarget();
    const seen: string[] = [];
    const load = () => cache.get("/api/stores").then((d) => seen.push(d.stores[0].name));
    // dua pemilih toko (mis. chip Dashboard + Produk) di halaman yang sama
    onAppEvent(STORES_CHANGED, load, t);
    onAppEvent(STORES_CHANGED, load, t);
    await load();
    await load();
    expect(fetchJson).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(["Toko Lama", "Toko Lama"]);

    name = "Toko Baru"; // disimpan di Pengaturan > Toko
    await load();
    expect(seen.at(-1)).toBe("Toko Lama"); // tanpa refresh: masih cache lama (bug sebelum batch 28)

    cache.invalidate("/api/stores");
    emitAppEvent(STORES_CHANGED, t);
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchJson).toHaveBeenCalledTimes(2); // dua pendengar, tetap SATU fetch baru
    expect(seen.slice(-2)).toEqual(["Toko Baru", "Toko Baru"]);
  });
  it("fetch gagal tidak menyangkut di cache", async () => {
    const fetchJson = vi.fn().mockRejectedValueOnce(500).mockResolvedValueOnce({ ok: 1 });
    const cache = createJsonCache(fetchJson);
    await expect(cache.get("/x")).rejects.toBe(500);
    await expect(cache.get("/x")).resolves.toEqual({ ok: 1 });
  });
});
