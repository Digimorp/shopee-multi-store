import { describe, it, expect } from "vitest";
import { incomeRowKey, countKeys, pickNewRows } from "@/lib/incomeRowKey";

// T-013 batch 23: kunci baris Income Report.
const base = {
  "Tanggal Transaksi": new Date("2026-07-02T02:00:00.000Z"),
  "Tipe Transaksi": "Penghasilan dari Pesanan",
  Deskripsi: "Pesanan SN-1",
  "No. Pesanan": "SN-1",
  "Jenis Transaksi": "Transaksi Masuk",
  Jumlah: 50000,
  Status: "Selesai",
  "Saldo Akhir": 300000,
};

describe("incomeRowKey", () => {
  it("baris baru (Date/number) dan baris lama dari DB (JSON) menghasilkan kunci sama", () => {
    expect(incomeRowKey(base)).toBe(incomeRowKey(JSON.parse(JSON.stringify(base))));
  });
  it("kolom Status tidak ikut kunci; urutan kolom tidak berpengaruh; spasi/huruf dinormalisasi", () => {
    const reordered = Object.fromEntries(Object.entries({ ...base, Status: "Sedang Diproses" }).reverse());
    expect(incomeRowKey(reordered)).toBe(incomeRowKey(base));
    expect(incomeRowKey({ ...base, Deskripsi: "  pesanan   SN-1 " })).toBe(incomeRowKey(base));
  });
  it("nilai lain yang berbeda -> kunci berbeda", () => {
    expect(incomeRowKey({ ...base, Jumlah: 50001 })).not.toBe(incomeRowKey(base));
  });
  it("batch 24: Saldo Akhir (dan aliasnya) tidak ikut kunci", () => {
    expect(incomeRowKey({ ...base, "Saldo Akhir": 1 })).toBe(incomeRowKey(base));
    const { "Saldo Akhir": _s, ...noSaldo } = base;
    expect(incomeRowKey({ ...noSaldo, "  SALDO   akhir ": 9 })).toBe(incomeRowKey(base));
    for (const h of ["Saldo", "Ending Balance", "Balance"]) expect(incomeRowKey({ ...noSaldo, [h]: 123 })).toBe(incomeRowKey(base));
  });
  it("pickNewRows: kemunculan ke-n masuk hanya bila DB punya < n", () => {
    const k = incomeRowKey(base);
    const rows = [base, base, { ...base, Jumlah: 1 }];
    const r = pickNewRows(rows, incomeRowKey, countKeys([base]));
    expect(r.fresh).toHaveLength(2);
    expect(r.existing).toHaveLength(1);
    expect(countKeys([base, base]).get(k)).toBe(2);
  });
});
