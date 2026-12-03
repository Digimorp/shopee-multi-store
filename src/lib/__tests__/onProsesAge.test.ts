import { describe, it, expect } from "vitest";
import { buildOnProses, belumCairRows, ON_PROSES_GROUPS, type ReconLike } from "@/lib/onProses";

// T-013 batch 31: umur On Proses grup BELUM_CAIR = sejak pesanan Selesai (fungsi bersama belumCairAgeDays);
// grup DIKIRIM tetap sejak pesanan dibuat. Jumlah & Omzet per grup tidak berubah.
const NOW = new Date("2026-12-03T05:00:00.000Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const base = { productName: "P", estimasi: 10000 };
const ITEMS: (ReconLike & { estimasi: number })[] = [
  { ...base, orderSn: "BC1", storeCode: "T01", status: "SELESAI", category: "BELUM_KETEMU", side: "order", orderCreatedAt: ago(20), completedAt: ago(2) },
  { ...base, orderSn: "BC2", storeCode: "T01", status: "SELESAI", category: "BELUM_KETEMU", side: "order", orderCreatedAt: ago(5), completedAt: null },
  { ...base, orderSn: "BC3", storeCode: "T02", status: "PENDING_SETTLEMENT", category: "BELUM_KETEMU", side: "order", orderCreatedAt: ago(30), completedAt: ago(10) },
  { ...base, orderSn: "DK1", storeCode: "T01", status: "TRANSIT", category: "N/A", side: "order", orderCreatedAt: ago(20), completedAt: ago(2) },
  { ...base, orderSn: "M1", storeCode: "T01", status: "SELESAI", category: "MATCH", side: "both", orderCreatedAt: ago(20), completedAt: ago(2) },
];
const omzet = new Map(ITEMS.map((i) => [`${i.storeCode}|${i.orderSn}`, 1000 * i.orderSn.charCodeAt(2)]));
const row = (r: ReturnType<typeof buildOnProses>, sn: string) => r.rows.find((x) => x.orderSn === sn)!;

describe("umur On Proses (batch 31)", () => {
  const res = buildOnProses(ITEMS, omzet, NOW);

  it("dibuat 20 hari lalu, Selesai 2 hari lalu: BELUM_CAIR ember 0-3; DIKIRIM dibuat 20 hari lalu tetap >7", () => {
    expect(row(res, "BC1")).toMatchObject({ group: "BELUM_CAIR", ageDays: 2, bucket: "0-3" });
    expect(row(res, "DK1")).toMatchObject({ group: "DIKIRIM", ageDays: 20, bucket: ">7" });
  });
  it("completedAt kosong -> cadangan orderCreatedAt", () => {
    expect(row(res, "BC2")).toMatchObject({ ageDays: 5, bucket: "4-7" });
    expect(row(res, "BC3")).toMatchObject({ ageDays: 10, bucket: ">7" });
  });
  it("jumlah pesanan & Omzet per grup identik dengan umur lama (tanpa completedAt)", () => {
    const old = buildOnProses(ITEMS.map((i) => ({ ...i, completedAt: undefined })), omzet, NOW);
    expect(res.summary.count).toBe(old.summary.count);
    expect(res.summary.omzet).toBe(old.summary.omzet);
    for (const g of ON_PROSES_GROUPS) {
      const tot = (r: typeof res) => r.groups.filter((x) => x.group === g).reduce((a, x) => [a[0] + x.count, a[1] + x.omzet], [0, 0]);
      expect(tot(res)).toEqual(tot(old));
    }
    // hanya penempatan ember yang bergeser: BC1 dulu >7 (20 hari sejak dibuat)
    expect(row(old, "BC1").bucket).toBe(">7");
  });
  it("umur BELUM_CAIR sama dengan sub-tab Uang Cair (belumCairRows) untuk pesanan yang sama", () => {
    for (const r of belumCairRows(ITEMS, NOW)) expect(row(res, r.orderSn).ageDays).toBe(r.ageDays);
  });
});
