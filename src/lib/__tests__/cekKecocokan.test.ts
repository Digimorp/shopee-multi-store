import { describe, it, expect } from "vitest";
import { buildCekKecocokan, LIST_LIMIT, STALE_DAYS, type CekInput, type CekEntry, type CekOrder } from "@/lib/cekKecocokan";
import { summarizeUangCair, emptyRincian } from "@/lib/uangCairPeriode";
import { getPeriodForMonth } from "@/lib/period";

// T-013 batch 27: Cek Kecocokan -- tiap pemeriksaan: kasus hijau dan kasus tidak cocok (angka dihitung manual).
const P = getPeriodForMonth("2026-10", 25); // 26 Sep 00:00 WIB - 25 Okt 23:59:59.999 WIB
const wib = (s: string) => new Date(`${s}+07:00`);
const NOW = wib("2026-11-30T12:00:00");

const order = (sn: string, extra: Partial<CekOrder> = {}): CekOrder => ({
  storeId: "s1",
  storeCode: "T01",
  orderSn: sn,
  sku: `SKU-${sn}`,
  productName: `Produk ${sn}`,
  rawRow: null,
  status: "SELESAI",
  qty: 1,
  grossOmzet: 100000,
  hppSnapshot: 40000,
  orderCreatedAt: wib("2026-10-05T10:00:00"),
  ...extra,
});
const entry = (sn: string | null, amount: number, extra: Partial<CekEntry> = {}): CekEntry => ({
  storeId: "s1",
  storeCode: "T01",
  type: sn ? "ORDER" : "ADJUSTMENT",
  orderSn: sn,
  amount,
  releasedAt: wib("2026-10-10T10:00:00"),
  importCreatedAt: wib("2026-10-11T10:00:00"),
  ...extra,
});

/** Input lengkap; uangCair dihitung dengan FUNGSI LAMA (summarizeUangCair) dari baris yang sama. */
function input(over: Partial<CekInput> = {}): CekInput {
  const orders = over.orders ?? [order("A"), order("B")];
  const entries = over.entries ?? [entry("A", 90000), entry("B", 85000)];
  const inRange = orders.filter((o) => o.orderCreatedAt >= P.from && o.orderCreatedAt <= P.to);
  const created = new Map(orders.map((o) => [o.orderSn, o.orderCreatedAt]));
  const statusBySn = new Map<string, string[]>();
  for (const o of orders) statusBySn.set(o.orderSn, [...(statusBySn.get(o.orderSn) ?? []), o.status]);
  const byStatus = new Map<string, { rows: number; qty: number }>();
  for (const o of inRange) {
    const s = byStatus.get(o.status) ?? { rows: 0, qty: 0 };
    s.rows++;
    s.qty += o.qty;
    byStatus.set(o.status, s);
  }
  return {
    from: P.from,
    to: P.to,
    now: NOW,
    orders,
    entries,
    uangCair: summarizeUangCair(entries, P.from, P.to, created).all,
    orderStatusBySn: statusBySn,
    belumCair: [],
    orderCounts: {
      total: { rows: inRange.length, qty: inRange.reduce((s, o) => s + o.qty, 0) },
      byStatus: [...byStatus].map(([status, v]) => ({ status, ...v })),
    },
    labels: [],
    unlabeledUploads: 0,
    stores: [{ id: "s1", code: "T01" }],
    ...over,
  };
}
const check = (r: ReturnType<typeof buildCekKecocokan>, key: string) => r.checks.find((c) => c.key === key)!;

describe("ringkasan", () => {
  it("semua cocok -> hijau, 10 pemeriksaan", () => {
    const r = buildCekKecocokan(input());
    expect(r.checks.map((c) => c.key)).toEqual([
      "uang-cair", "belum-cair", "tanpa-pesanan", "penyesuaian", "batal-retur", "dobel", "jumlah", "tanpa-hpp", "omzet", "kelengkapan",
    ]);
    expect(r.summary).toEqual({ status: "ok", problems: 0 });
    expect(r.empty).toBe(false);
  });
  it("kosong -> empty", () => {
    expect(buildCekKecocokan(input({ orders: [], entries: [] })).empty).toBe(true);
  });
  it("ada Merah -> status bad; hitung masalah", () => {
    const r = buildCekKecocokan(input({ orders: [order("A"), order("A")], entries: [entry("A", 90000)] })); // dobel
    expect(r.summary).toEqual({ status: "bad", problems: 1 });
  });
});

describe("1. Uang Cair cocok (fungsi tab Uang Cair, tanpa rumus baru)", () => {
  it("nilai identik dengan summarizeUangCair; rincian (a)/(b)/(c) dihitung manual", () => {
    const entries = [entry("A", 90000), entry("X-LAMA", 30000), entry(null, 5000), entry("B", -2000)];
    const r = buildCekKecocokan(input({ entries }));
    const c = check(r, "uang-cair");
    const lama = summarizeUangCair(entries, P.from, P.to, new Map([["A", order("A").orderCreatedAt], ["B", order("B").orderCreatedAt]])).all;
    expect(c.amount).toBe(lama.total);
    expect(c.amount).toBe(125000);
    expect(c.detail).toMatchObject({ pesananPeriodeIni: 90000, pesananLain: 30000, penyesuaian: 5000, jumlahBaris: 125000, selisih: 0 });
    expect(c.status).toBe("ok");
  });
  it("tidak sama -> Merah, selisih Rp ditampilkan", () => {
    const inp = input();
    const r = buildCekKecocokan({ ...inp, uangCair: { ...inp.uangCair, total: inp.uangCair.total + 1500 } });
    expect(check(r, "uang-cair")).toMatchObject({ status: "bad", detail: { selisih: 1500 } });
  });
  it("batas periode sama dengan Dashboard: 25 Okt 23:59 WIB masuk, 26 Okt 00:00 WIB tidak", () => {
    const entries = [
      entry("A", 1000, { releasedAt: wib("2026-10-25T23:59:00") }),
      entry("B", 2000, { releasedAt: wib("2026-10-26T00:00:00") }),
      entry("A", 4000, { releasedAt: wib("2026-09-26T00:00:00") }),
    ];
    const orders = [
      order("A", { orderCreatedAt: wib("2026-10-25T23:59:00"), hppSnapshot: 0 }),
      order("B", { orderCreatedAt: wib("2026-10-26T00:00:00"), hppSnapshot: 0 }),
    ];
    const r = buildCekKecocokan(input({ entries, orders }));
    expect(check(r, "uang-cair").amount).toBe(5000);
    expect(check(r, "uang-cair").status).toBe("ok");
    expect(check(r, "tanpa-hpp").rows.map((x) => x.orderSn)).toEqual(["A"]); // B di periode berikutnya
  });
});

describe("2. Pesanan Selesai belum ada uangnya", () => {
  const b = (sn: string, completed: string, omzet = 50000) => ({
    orderSn: sn,
    storeCode: "T01",
    productName: "P",
    status: "SELESAI",
    omzet,
    orderCreatedAt: wib("2026-08-01T10:00:00"),
    completedAt: wib(completed),
  });
  it("tidak ada -> Hijau", () => expect(check(buildCekKecocokan(input()), "belum-cair").status).toBe("ok"));
  it("ada, semua <= 45 hari -> Kuning; jumlah, nilai, umur (terlama di atas)", () => {
    const r = buildCekKecocokan(input({ belumCair: [b("S1", "2026-11-20T12:00:00", 30000), b("S2", "2026-10-16T12:00:00", 20000)] }));
    const c = check(r, "belum-cair");
    expect(c).toMatchObject({ status: "warn", count: 2, amount: 50000 });
    expect(c.rows.map((x) => x.ageDays)).toEqual([45, 10]);
  });
  it(`umur > ${STALE_DAYS} hari sejak Selesai -> Merah`, () => {
    const r = buildCekKecocokan(input({ belumCair: [b("S1", "2026-10-15T12:00:00")] }));
    expect(check(r, "belum-cair").status).toBe("bad");
    expect(check(r, "belum-cair").rows[0].ageDays).toBe(46);
  });
});

describe("3/4/5. uang tanpa pesanan, penyesuaian, uang untuk Batal/Retur", () => {
  it("hijau semua", () => {
    const r = buildCekKecocokan(input());
    expect(["tanpa-pesanan", "penyesuaian", "batal-retur"].map((k) => check(r, k).status)).toEqual(["ok", "ok", "ok"]);
  });
  it("angka manual: tanpa pesanan 2 baris Rp 45.000; penyesuaian 1 baris Rp 7.000; batal/retur 2 baris Rp 33.000", () => {
    const orders = [
      order("A"),
      order("C", { status: "CANCEL" }),
      order("R", { status: "RETUR" }),
      order("M", { status: "RETUR" }),
      order("M", { sku: "SKU-M2" }),
    ];
    const entries = [
      entry("A", 90000),
      entry("HILANG-1", 25000),
      entry("HILANG-2", 20000),
      entry(null, 7000, { adjustmentKind: "Kompensasi" }),
      entry("C", 13000),
      entry("R", 20000),
      entry("R", -20000), // keluar: tidak dihitung
      entry("M", 5000), // M punya baris Selesai -> status wakil Selesai, bukan Retur
    ];
    const r = buildCekKecocokan(input({ orders, entries }));
    expect(check(r, "tanpa-pesanan")).toMatchObject({ status: "warn", count: 2, amount: 45000 });
    expect(check(r, "tanpa-pesanan").rows.map((x) => x.orderSn)).toEqual(["HILANG-1", "HILANG-2"]);
    expect(check(r, "penyesuaian")).toMatchObject({ status: "warn", count: 1, amount: 7000 });
    expect(check(r, "penyesuaian").rows[0].product).toBe("Kompensasi");
    expect(check(r, "batal-retur")).toMatchObject({ status: "warn", count: 2, amount: 33000 });
    expect(check(r, "batal-retur").rows.map((x) => x.status)).toEqual(["Batal", "Retur"]);
    expect(check(r, "uang-cair").detail!.pesananLain).toBe(45000); // (b) memuat uang tanpa pesanan
  });
});

describe("6. baris pesanan dobel", () => {
  it("SKU berbeda dalam satu pesanan -> bukan dobel (Hijau)", () => {
    const r = buildCekKecocokan(input({ orders: [order("A"), order("A", { sku: "SKU-LAIN" })] }));
    expect(check(r, "dobel").status).toBe("ok");
  });
  it("toko + No. Pesanan + produk sama dua kali -> Merah, 1 kelompok, 2 baris di daftar; toko lain bukan dobel", () => {
    const r = buildCekKecocokan(input({ orders: [order("A"), order("A"), order("B"), order("A", { storeId: "s2", storeCode: "T02" })] }));
    expect(check(r, "dobel")).toMatchObject({ status: "bad", count: 1, totalRows: 2 });
  });
});

describe("7. jumlah pesanan per status", () => {
  it("cocok -> Hijau", () => expect(check(buildCekKecocokan(input()), "jumlah").status).toBe("ok"));
  it("baris atau qty tidak menutup total -> Merah", () => {
    const inp = input();
    const r = buildCekKecocokan({ ...inp, orderCounts: { ...inp.orderCounts, total: { rows: 3, qty: 2 } } });
    expect(check(r, "jumlah")).toMatchObject({ status: "bad", detail: { totalBaris: 3, perStatusBaris: 2 } });
    const q = buildCekKecocokan({ ...inp, orderCounts: { ...inp.orderCounts, total: { rows: 2, qty: 5 } } });
    expect(check(q, "jumlah").status).toBe("bad");
  });
});

describe("8/9. tanpa HPP dan omzet aneh", () => {
  it("hijau", () => {
    const r = buildCekKecocokan(input());
    expect(check(r, "tanpa-hpp").status).toBe("ok");
    expect(check(r, "omzet").status).toBe("ok");
  });
  it("Selesai HPP 0 -> Kuning dengan perkiraan Omzet; Batal HPP 0 tidak dihitung; omzet <= 0 -> Kuning", () => {
    const orders = [
      order("A", { hppSnapshot: 0, grossOmzet: 120000 }),
      order("B", { hppSnapshot: 0, grossOmzet: 0 }),
      order("C", { status: "CANCEL", hppSnapshot: 0 }),
      order("D", { grossOmzet: -500 }),
    ];
    const r = buildCekKecocokan(input({ orders }));
    expect(check(r, "tanpa-hpp")).toMatchObject({ status: "warn", count: 2, amount: 120000 });
    expect(check(r, "tanpa-hpp").note).toContain("profit belum akurat");
    expect(check(r, "omzet")).toMatchObject({ status: "warn", count: 2, amount: -500 });
  });
});

describe("10. kelengkapan file berlabel", () => {
  const stores = [{ id: "s1", code: "T01" }, { id: "s2", code: "T02" }];
  it("Utama lengkap -> Hijau; upload tanpa label disebut", () => {
    const r = buildCekKecocokan(
      input({
        stores,
        unlabeledUploads: 3,
        labels: [{ storeId: "s1", kind: "UTAMA", source: "pesanan" }, { storeId: "s1", kind: "UTAMA", source: "uang" }],
      })
    );
    expect(check(r, "kelengkapan").status).toBe("ok");
    expect(check(r, "kelengkapan").note).toContain("3 upload belum berlabel");
  });
  it("Utama tapi Uang Cair Utama belum ada -> Kuning; toko yang hanya On Proses tidak dihitung", () => {
    const r = buildCekKecocokan(
      input({
        stores,
        labels: [
          { storeId: "s1", kind: "UTAMA", source: "pesanan" },
          { storeId: "s2", kind: "ON_PROSES", source: "pesanan" },
        ],
      })
    );
    expect(check(r, "kelengkapan")).toMatchObject({ status: "warn", count: 1 });
    expect(check(r, "kelengkapan").rows[0]).toMatchObject({ store: "T01", product: "File Uang Cair Utama" });
  });
});

describe("daftar dibatasi", () => {
  it(`maks ${LIST_LIMIT} baris, total sebenarnya tetap benar`, () => {
    const entries = Array.from({ length: 73 }, (_, i) => entry(`HILANG-${i}`, 1000));
    const c = check(buildCekKecocokan(input({ entries })), "tanpa-pesanan");
    expect(c.rows).toHaveLength(LIST_LIMIT);
    expect(c).toMatchObject({ totalRows: 73, count: 73, amount: 73000 });
  });
  it("uang cair kosong tidak error", () => {
    expect(check(buildCekKecocokan(input({ entries: [], uangCair: emptyRincian() })), "uang-cair").status).toBe("ok");
  });
});
