import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
import { CekView, cekRowsToCsv } from "../CekTab";
import type { CekItem, CekResult } from "@/lib/cekKecocokan";

// T-013 batch 27: tampilan tab Cek Kecocokan (banner, kartu, kosong, CSV).
const it_ = (over: Partial<CekItem>): CekItem => ({
  key: "tanpa-pesanan", title: "Uang masuk tanpa pesanan di sistem", status: "ok", count: 0, amount: 0, note: "ok", rows: [], totalRows: 0, ...over,
});
const res = (checks: CekItem[], status: CekResult["summary"]["status"], problems: number, empty = false): CekResult => ({ empty, summary: { status, problems }, checks });
const html = (r: CekResult) => renderToStaticMarkup(createElement(CekView, { result: r }));

describe("CekView", () => {
  it("semua cocok -> banner hijau", () => {
    const h = html(res([it_({})], "ok", 0));
    expect(h).toContain("Semua pemeriksaan cocok");
    expect(h).toContain("text-success-text");
  });
  it("ada Merah -> 'N hal perlu dicek' merah; Kuning amber; tombol Lihat daftar bila ada baris", () => {
    const h = html(
      res(
        [
          it_({ status: "warn", count: 2, amount: 45000, totalRows: 2, rows: [] }),
          it_({ key: "uang-cair", title: "Uang Cair cocok", status: "bad", detail: { selisih: 1500 } }),
        ],
        "bad",
        2
      )
    );
    expect(h).toContain("2 hal perlu dicek");
    expect(h).toContain("text-danger-text");
    expect(h).toContain("bg-amber-50");
    expect(h).toContain("Rp 45.000");
    expect(h).toContain("Selisih Rp 1.500");
    expect(h).toContain("Lihat daftar");
  });
  it("periode kosong", () => {
    expect(html(res([], "ok", 0, true))).toContain("Belum ada data di periode ini.");
  });
});

describe("cekRowsToCsv", () => {
  it("kepala + baris, koma di nama produk dikutip", () => {
    const csv = cekRowsToCsv([{ orderSn: "SN1", store: "T01", product: "Kaos, Hitam", status: "Selesai", amount: 1000, date: "2026-10-05T03:00:00.000Z", ageDays: 3 }]);
    expect(csv.split("\n")).toEqual(["No. Pesanan,Toko,Produk/SKU,Status,Nilai,Tanggal,Umur (hari)", 'SN1,T01,"Kaos, Hitam",Selesai,1000,2026-10-05,3']);
  });
  it("tanggal memakai hari WIB: 26 Okt 00:30 WIB (= 25 Okt 17:30 UTC) -> 2026-10-26", () => {
    const csv = cekRowsToCsv([{ orderSn: null, store: "T01", product: "P", status: "Selesai", amount: 1, date: "2026-10-25T17:30:00.000Z" }]);
    expect(csv.split(String.fromCharCode(10))[1]).toBe(",T01,P,Selesai,1,2026-10-26,");
  });
});
