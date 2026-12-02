import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mergeUploadHistory, uploadCompleteness } from "@/lib/uploadHistory";
import UploadCompleteness from "@/components/UploadCompleteness";

// T-013 batch 25 C: riwayat upload gabungan + kelengkapan.
const K_OKT = "2026-09-26_2026-10-25";
const K_NOV = "2026-10-26_2026-11-25";
const log = (id: string, at: string, extra: any = {}) => ({
  id,
  storeId: "s1",
  store: { code: "T01", name: "Toko Satu" },
  admin: { name: "Admin A" },
  fileName: `${id}.xlsx`,
  totalRows: 1200,
  successRows: 1180,
  createdAt: at,
  kind: null,
  periodKey: null,
  ...extra,
});
const imp = (id: string, at: string, extra: any = {}) => ({
  id,
  storeId: "s1",
  store: "T01",
  storeName: "Toko Satu",
  uploadedBy: "Admin B",
  fileName: `${id}.xlsx`,
  totalRows: 37,
  isDeleted: false,
  isSuperseded: false,
  createdAt: at,
  kind: null,
  periodKey: null,
  ...extra,
});

describe("mergeUploadHistory", () => {
  it("gabung dua sumber, terbaru di atas; kolom Toko/Admin/Baris seperti tampilan lama", () => {
    const rows = mergeUploadHistory(
      [log("p1", "2026-11-01T01:00:00Z"), log("p2", "2026-11-03T01:00:00Z", { kind: "UTAMA", periodKey: K_OKT })],
      [imp("u1", "2026-11-02T01:00:00Z", { kind: "ON_PROSES", periodKey: K_NOV })]
    );
    expect(rows.map((r) => r.id)).toEqual(["p-p2", "u-u1", "p-p1"]);
    expect(rows[0]).toMatchObject({ source: "pesanan", store: "T01 - Toko Satu", admin: "Admin A", rowsText: "1.200 baris, 1.180 sukses", kind: "UTAMA" });
    expect(rows[1]).toMatchObject({ source: "uang", store: "T01 - Toko Satu", admin: "Admin B", rowsText: "37 baru masuk", kind: "ON_PROSES" });
    expect(rows[1].importRef.id).toBe("u1"); // dialog hapus memakai import asli
  });
  it("data lama tanpa label -> kind/periodKey null (tampil '-'); kind ngawur juga dianggap tanpa label", () => {
    const rows = mergeUploadHistory([log("p1", "2026-11-01T01:00:00Z", { kind: "ANEH" })], [imp("u1", "2026-11-02T01:00:00Z")]);
    expect(rows.every((r) => r.kind === null)).toBe(true);
    expect(rows.every((r) => r.periodKey === null)).toBe(true);
  });
});

describe("uploadCompleteness", () => {
  const rows = mergeUploadHistory(
    [
      log("p1", "2026-11-01T01:00:00Z", { kind: "UTAMA", periodKey: K_OKT }),
      log("p2", "2026-11-05T01:00:00Z", { kind: "ON_PROSES", periodKey: K_NOV }),
      log("p3", "2026-11-06T01:00:00Z"), // tanpa label: tidak ikut
    ],
    [
      imp("u1", "2026-11-02T01:00:00Z", { kind: "UTAMA", periodKey: K_OKT }),
      imp("u2", "2026-11-07T01:00:00Z", { kind: "ON_PROSES", periodKey: K_NOV, isDeleted: true }), // dihapus: tidak ikut
    ]
  );
  it("menandai benar per periode: terbaru di atas, dihapus/tanpa label tidak dihitung", () => {
    const c = uploadCompleteness(rows);
    expect(c.map((x) => x.periodKey)).toEqual([K_NOV, K_OKT]);
    expect(c[0]).toMatchObject({ UTAMA: { pesanan: false, uang: false }, ON_PROSES: { pesanan: true, uang: false } });
    expect(c[1]).toMatchObject({ UTAMA: { pesanan: true, uang: true }, ON_PROSES: { pesanan: false, uang: false } });
  });
  it("toko berbeda dipisah", () => {
    const two = mergeUploadHistory([log("p1", "2026-11-01T01:00:00Z", { kind: "UTAMA", periodKey: K_OKT })], [
      imp("u1", "2026-11-02T01:00:00Z", { kind: "UTAMA", periodKey: K_OKT, storeId: "s2", store: "T02", storeName: "Toko Dua" }),
    ]);
    const c = uploadCompleteness(two);
    expect(c).toHaveLength(2);
    expect(c.find((x) => x.storeId === "s1")!.UTAMA).toEqual({ pesanan: true, uang: false });
    expect(c.find((x) => x.storeId === "s2")!.UTAMA).toEqual({ pesanan: false, uang: true });
  });
  it("tampilan: dua baris Utama & On Proses dengan tanda ✓ / belum; kosong -> tidak tampil", () => {
    const html = renderToStaticMarkup(createElement(UploadCompleteness, { rows: uploadCompleteness(rows), showStore: false }));
    expect(html).toContain("26 Okt - 25 Nov 2026");
    expect(html).toContain("26 Sep - 25 Okt 2026");
    expect(html).toContain("Pesanan ✓");
    expect(html).toContain("Uang Cair belum");
    expect(html.match(/On Proses/g)).toHaveLength(2);
    expect(renderToStaticMarkup(createElement(UploadCompleteness, { rows: [], showStore: false }))).toBe("");
  });
});
