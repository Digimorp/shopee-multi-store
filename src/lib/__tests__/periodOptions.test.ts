import { describe, it, expect } from "vitest";
import { buildPeriodOptions, NO_PERIOD_DATA_NOTE, PERIOD_OPTIONS } from "@/lib/periodPicker";

// T-013 batch 26: logika dropdown periode TopBar (periode berdata + berjalan + URL).
const base = { current: "2026-12", urlPeriod: null as string | null, cutoffDay: 25 };

describe("buildPeriodOptions", () => {
  it("gabungan data + berjalan + URL, tanpa duplikat, terbaru di atas", () => {
    const r = buildPeriodOptions({
      ...base,
      urlPeriod: "2025-03",
      available: [
        { month: "2026-10", locked: true },
        { month: "2026-12", locked: false }, // sama dengan berjalan -> tidak dobel
        { month: "2026-08", locked: false },
      ],
    });
    expect(r.options.map((o) => o.month)).toEqual(["2026-12", "2026-10", "2026-08", "2025-03"]);
    expect(r.empty).toBe(false);
  });
  it("label rentang tanggal + (berjalan) + · terkunci", () => {
    const r = buildPeriodOptions({ ...base, available: [{ month: "2026-10", locked: true }] });
    expect(r.options).toEqual([
      { month: "2026-12", locked: false, label: "26 Nov - 25 Des 2026 (berjalan)" },
      { month: "2026-10", locked: true, label: "26 Sep - 25 Okt 2026 · terkunci" },
    ]);
  });
  it("periode berjalan tetap muncul walau belum ada data; URL yang sudah ada di data tidak dobel", () => {
    const r = buildPeriodOptions({ ...base, urlPeriod: "2026-10", available: [{ month: "2026-10", locked: false }] });
    expect(r.options.map((o) => o.month)).toEqual(["2026-12", "2026-10"]);
  });
  it("kosong total -> hanya periode berjalan + keterangan Belum ada data", () => {
    const r = buildPeriodOptions({ ...base, available: [] });
    expect(r.options.map((o) => o.label)).toEqual(["26 Nov - 25 Des 2026 (berjalan)"]);
    expect(r.empty).toBe(true);
    expect(NO_PERIOD_DATA_NOTE).toBe("Belum ada data. Upload dulu di menu Upload Data.");
  });
  it("belum dimuat (null) -> berjalan saja, tanpa keterangan kosong", () => {
    const r = buildPeriodOptions({ ...base, available: null });
    expect(r.options.map((o) => o.month)).toEqual(["2026-12"]);
    expect(r.empty).toBe(false);
  });
  it("PERIOD_OPTIONS untuk form Upload tetap 12", () => {
    expect(PERIOD_OPTIONS).toBe(12);
  });
});
