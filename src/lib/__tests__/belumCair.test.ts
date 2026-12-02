import { describe, it, expect } from "vitest";
import { belumCairItems, summarizeBelumCair, buildOnProses, belumCairAgeDays } from "@/lib/onProses";
import { STALE_DAYS, staleBelumCairAlert } from "@/lib/cekKecocokan";
import { RECON_FIXTURE, wib } from "./belumCairFixture";

// T-013 batch 29: SATU definisi "Selesai, belum cair" (= On Proses grup BELUM_CAIR).
describe("definisi bersama", () => {
  it("SELESAI + PENDING_SETTLEMENT lama tanpa uang; bukan yang sudah ada uang, Transit, Retur, sisi income", () => {
    expect(belumCairItems(RECON_FIXTURE).map((i) => i.orderSn)).toEqual(["A1", "B1", "A2"]);
  });
  it("ringkasan: 3 pesanan, estimasi Rp 165.000; per toko T01 2 / 125.000, T02 1 / 40.000; jumlah per toko = total", () => {
    const s = summarizeBelumCair(RECON_FIXTURE);
    expect(s).toMatchObject({ count: 3, estimasi: 165000 });
    expect(Object.fromEntries(s.byStore)).toEqual({ T01: { count: 2, estimasi: 125000 }, T02: { count: 1, estimasi: 40000 } });
    expect([...s.byStore.values()].reduce((n, t) => n + t.count, 0)).toBe(s.count);
  });
  it("identik dengan On Proses grup BELUM_CAIR (cakupan sama)", () => {
    const op = buildOnProses(RECON_FIXTURE, new Map(), new Date(wib("2026-10-10T00:00:00")));
    expect(op.rows.filter((r) => r.group === "BELUM_CAIR").length).toBe(summarizeBelumCair(RECON_FIXTURE).count);
  });
  it("umur dihitung dari Waktu Pesanan Selesai (fallback waktu pesanan)", () => {
    const now = new Date(wib("2026-10-15T10:00:00"));
    expect(belumCairAgeDays(RECON_FIXTURE[0], now)).toBe(10);
    expect(belumCairAgeDays(RECON_FIXTURE[1], now)).toBe(13);
  });
});

describe(`peringatan > ${STALE_DAYS} hari`, () => {
  const one = (completed: string) => [{ ...RECON_FIXTURE[0], completedAt: wib(completed) }];
  const NOW = new Date(wib("2026-11-30T12:00:00"));
  it("tepat 45 hari tidak memicu", () => {
    expect(belumCairAgeDays(one("2026-10-16T12:00:00")[0], NOW)).toBe(45);
    const s = summarizeBelumCair(one("2026-10-16T12:00:00"), { now: NOW, staleDays: STALE_DAYS });
    expect(staleBelumCairAlert(s.stale)).toBeNull();
  });
  it("46 hari memicu; teks + estimasi + arah ke Cek Kecocokan; level warning", () => {
    const s = summarizeBelumCair(one("2026-10-15T12:00:00"), { now: NOW, staleDays: STALE_DAYS });
    expect(staleBelumCairAlert(s.stale)).toEqual({
      level: "warning",
      title: "1 pesanan Selesai lebih dari 45 hari belum ada uangnya",
      detail: "Estimasi Rp 100.000, belum masuk Uang Cair. Cek di tab Bulanan > Cek Kecocokan.",
    });
  });
  it("tanpa data tidak ada peringatan", () => {
    expect(staleBelumCairAlert(summarizeBelumCair([], { now: NOW, staleDays: STALE_DAYS }).stale)).toBeNull();
  });
});
