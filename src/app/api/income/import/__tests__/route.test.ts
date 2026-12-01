import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";
import * as XLSX from "xlsx";

// T-013 batch 23: upload uang (Income Report) per baris, idempoten, tidak pernah menimpa file lama.
// DB tiruan di memori yang menerapkan filter yang dipakai route (toko, import aktif, rentang
// releasedAt / null) + kunci per toko (pg_advisory_xact_lock) yang betul-betul menahan transaksi lain.
const { getSessionUser, assertStoreAccess, db, lockCalls } = vi.hoisted(() => ({
  getSessionUser: vi.fn(),
  assertStoreAccess: vi.fn(),
  db: { imports: [] as any[], entries: [] as any[], seq: 0 },
  lockCalls: [] as string[],
}));

vi.mock("@/lib/rbac", () => ({ getSessionUser, assertStoreAccess }));
vi.mock("@/lib/aiAnomalyCheck", () => ({ analyzeUploadAnomalies: vi.fn() }));
vi.mock("@/lib/prisma", () => {
  const locks = new Map<string, Promise<void>>();
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const inRange = (d: Date | null, c: any) => {
    if (c === null) return d === null;
    if (!d) return false;
    return (!c.gte || d >= c.gte) && (!c.lte || d <= c.lte);
  };
  const makeTx = () => {
    const releases: (() => void)[] = [];
    const tx: any = {
      async $executeRaw(_s: TemplateStringsArray, ...vals: any[]) {
        const key = String(vals[0]);
        lockCalls.push(key);
        while (locks.has(key)) await locks.get(key);
        let release!: () => void;
        locks.set(key, new Promise<void>((r) => (release = r)));
        releases.push(() => {
          locks.delete(key);
          release();
        });
        return 0;
      },
      incomeEntry: {
        async findMany({ where }: any) {
          await tick(); // beri kesempatan upload lain menyela (uji kunci)
          return db.entries
            .filter((e) => {
              const imp = db.imports.find((i) => i.id === e.importId);
              if (e.storeId !== where.storeId) return false;
              if (imp.deletedAt !== null || imp.isSuperseded) return false;
              return where.OR.some((o: any) => inRange(e.releasedAt, o.releasedAt));
            })
            .map((e) => ({ raw: e.raw }));
        },
        async createMany({ data }: any) {
          await tick();
          // Prisma menyimpan Json -> sama dengan JSON roundtrip (Date jadi ISO string).
          db.entries.push(...data.map((d: any) => ({ ...d, raw: JSON.parse(JSON.stringify(d.raw)) })));
          return { count: data.length };
        },
      },
      incomeImport: {
        async findFirst({ where }: any) {
          const own = db.imports.filter((i) => i.storeId === where.storeId);
          return own.length ? { version: Math.max(...own.map((i) => i.version)) } : null;
        },
        async create({ data }: any) {
          const imp = { id: `imp${++db.seq}`, deletedAt: null, isSuperseded: false, ...data };
          db.imports.push(imp);
          return imp;
        },
        async updateMany() {
          throw new Error("batch 23: upload tidak boleh lagi menandai import lama kadaluarsa");
        },
      },
    };
    return { tx, release: () => releases.forEach((r) => r()) };
  };
  return {
    prisma: {
      async $transaction(fn: any) {
        const { tx, release } = makeTx();
        try {
          return await fn(tx);
        } finally {
          release();
        }
      },
    },
  };
});

import { POST } from "@/app/api/income/import/route";
import { parseIncomeReportFile } from "@/lib/parseIncomeReport";

const HEADER = ["Tanggal Transaksi", "Tipe Transaksi", "Deskripsi", "No. Pesanan", "Jenis Transaksi", "Jumlah", "Status", "Saldo Akhir"];
type Row = [Date, string, string, string, string, number, string, number];
const d = (m: number, day: number, h = 9) => new Date(2026, m - 1, day, h, 0, 0);
const row = (date: Date, sn: string, amount: number, saldo: number, status = "Selesai", tipe = "Penghasilan dari Pesanan"): Row => [
  date,
  amount < 0 ? "Biaya" : tipe,
  sn && sn !== "-" ? `Pesanan ${sn}` : "Penyesuaian saldo",
  sn,
  amount < 0 ? "Transaksi Keluar" : "Transaksi Masuk",
  amount,
  status,
  saldo,
];
const xlsx = (rows: Row[]) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([HEADER, ...rows]), "Transaction Report");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
};
const req = (buf: Buffer, storeId = "store-1") =>
  ({
    formData: async () => ({
      get: (k: string) => (k === "file" ? { name: "income.xlsx", arrayBuffer: async () => buf } : k === "storeId" ? storeId : null),
    }),
  }) as unknown as NextRequest;
const upload = async (buf: Buffer, storeId = "store-1") => {
  const res = await POST(req(buf, storeId));
  return { status: res.status, body: await res.json() };
};

// File A: 26 Jun - 25 Jul. Berisi Transaksi Keluar (negatif), Adjustment tanpa No. Pesanan ("" dan "-").
const OVERLAP: Row[] = [
  row(d(7, 2), "SN-J1", 50000, 300000),
  row(d(7, 10), "SN-J2", 70000, 370000),
  row(d(7, 12), "SN-J2", -5000, 365000), // Transaksi Keluar
  row(d(7, 20), "", 1500, 366500, "Selesai", "Penyesuaian"), // Adjustment
];
const A_ONLY: Row[] = [
  row(d(6, 26), "SN-A1", 100000, 100000),
  row(d(6, 28), "SN-A2", 150000, 250000),
  row(d(6, 30), "-", -2500, 247500, "Selesai", "Penarikan"), // keluar tanpa No. Pesanan
];
const B_ONLY: Row[] = [row(d(7, 28), "SN-B1", 80000, 446500, "Sedang Diproses"), row(d(7, 31), "SN-B2", 20000, 466500, "Sedang Diproses")];
// File B (On Proses) memuat baris tumpang tindih yang sama, tapi Status berbeda -> tetap dikenali sama.
const FILE_A = xlsx([...A_ONLY, ...OVERLAP]);
const FILE_B = xlsx([...OVERLAP.map((r) => [...r.slice(0, 6), "Sedang Diproses", r[7]] as Row), ...B_ONLY]);

const activeEntries = (storeId = "store-1") =>
  db.entries.filter((e) => {
    const imp = db.imports.find((i) => i.id === e.importId);
    return e.storeId === storeId && !imp.deletedAt && !imp.isSuperseded;
  });
const total = (rows: { amount: number }[]) => rows.reduce((s, r) => s + r.amount, 0);
const snapshot = () =>
  activeEntries()
    .map((e) => JSON.stringify([e.type, e.orderSn, e.amount, e.releasedAt?.toISOString(), e.raw["Saldo Akhir"]]))
    .sort();

beforeEach(() => {
  Object.assign(db, { imports: [], entries: [], seq: 0 });
  lockCalls.length = 0;
  getSessionUser.mockResolvedValue({ id: "u1", role: "OWNER", storeIds: [] });
  assertStoreAccess.mockImplementation(async (_u: any, s: string) => [s]);
});

describe("POST /api/income/import — per baris, idempoten (batch 23)", () => {
  it("file yang sama 2x: kedua kali newRows = 0, jumlah baris DB tidak berubah", async () => {
    const r1 = await upload(FILE_A);
    expect(r1.body).toMatchObject({ fileRows: 7, newRows: 7, existingRows: 0, errorRows: 0, controlOk: true, supersededCount: 0 });
    expect(r1.body.orderRows + r1.body.adjustmentRows).toBe(7);
    const count = db.entries.length;
    const r2 = await upload(FILE_A);
    expect(r2.body).toMatchObject({ fileRows: 7, newRows: 0, existingRows: 7, controlOk: true, importId: null, totalRows: 0 });
    const r3 = await upload(FILE_A);
    expect(r3.body.newRows).toBe(0);
    expect(db.entries.length).toBe(count);
    expect(db.imports).toHaveLength(1); // 0 baru -> tidak membuat import kosong
  });

  it("A (26 Jun-25 Jul) lalu B sebagian (1-31 Jul): baris A di luar B tetap ada; Uang Cair = gabungan unik", async () => {
    await upload(FILE_A);
    const rB = await upload(FILE_B);
    expect(rB.body).toMatchObject({ fileRows: 6, newRows: 2, existingRows: 4, controlOk: true });
    const imp = db.imports.find((i) => i.id === rB.body.importId);
    expect(imp).toMatchObject({ totalRows: 2, orderRows: 2, adjustmentRows: 0 });
    expect(db.imports.every((i) => !i.isSuperseded)).toBe(true);
    const sns = activeEntries().map((e) => e.orderSn);
    expect(sns).toEqual(expect.arrayContaining(["SN-A1", "SN-A2", "SN-B1", "SN-B2"]));
    // hitungan independen: gabungan unik baris A dan B (tanpa Status)
    const unique = new Map<string, number>();
    for (const r of [...A_ONLY, ...OVERLAP, ...B_ONLY]) unique.set(JSON.stringify([r[0].getTime(), r[3], r[5], r[7]]), r[5]);
    const expected = [...unique.values()].reduce((s, v) => s + v, 0);
    expect(activeEntries()).toHaveLength(unique.size);
    expect(total(activeEntries())).toBe(expected);
    expect(expected).toBe(100000 + 150000 - 2500 + 50000 + 70000 - 5000 + 1500 + 80000 + 20000);
  });

  it("urutan terbalik (B dulu lalu A) -> hasil akhir sama persis", async () => {
    await upload(FILE_A);
    await upload(FILE_B);
    const ab = snapshot();
    Object.assign(db, { imports: [], entries: [], seq: 0 });
    await upload(FILE_B);
    const rA = await upload(FILE_A);
    expect(rA.body).toMatchObject({ fileRows: 7, newRows: 3, existingRows: 4, controlOk: true });
    expect(snapshot()).toEqual(ab);
  });

  it("baris kembar persis dalam satu file masuk dua kali; upload ulang tidak menambah; DB 1 + file 2 -> masuk 1", async () => {
    const dup = row(d(7, 5), "SN-D", 12000, 12000);
    const one = await upload(xlsx([dup]));
    expect(one.body.newRows).toBe(1);
    const two = await upload(xlsx([dup, dup, row(d(7, 6), "SN-E", 1000, 13000)]));
    expect(two.body).toMatchObject({ fileRows: 3, newRows: 2, existingRows: 1, controlOk: true });
    expect(activeEntries().filter((e) => e.orderSn === "SN-D")).toHaveLength(2);
    const again = await upload(xlsx([dup, dup, row(d(7, 6), "SN-E", 1000, 13000)]));
    expect(again.body.newRows).toBe(0);
    expect(activeEntries()).toHaveLength(3);
  });

  it("baris legacy (jalur lama, raw JSON di DB) dikenali tanpa migrasi: upload ulang -> newRows = 0", async () => {
    // Tiru import lama sebelum batch 23: parser -> createMany apa adanya (Prisma menyimpan raw sebagai JSON).
    const parsed = parseIncomeReportFile(FILE_A);
    db.imports.push({ id: "legacy", storeId: "store-1", version: 3, deletedAt: null, isSuperseded: false });
    for (const e of parsed.entries)
      db.entries.push({ importId: "legacy", storeId: "store-1", type: e.type, orderSn: e.orderSn, releasedAt: e.releasedAt, amount: e.amount, raw: JSON.parse(JSON.stringify(e.raw)) });
    const r = await upload(FILE_A);
    expect(r.body).toMatchObject({ fileRows: 7, newRows: 0, existingRows: 7, controlOk: true });
    expect(db.entries).toHaveLength(7);
    const rB = await upload(FILE_B);
    expect(rB.body.newRows).toBe(2);
    expect(db.imports.find((i) => i.id === rB.body.importId).version).toBe(4);
  });

  it("import lama yang SUDAH isSuperseded tidak dihidupkan lagi; hapus import hanya mengeluarkan baris upload itu", async () => {
    await upload(FILE_A);
    db.imports[0].isSuperseded = true;
    const r = await upload(FILE_A);
    expect(r.body.newRows).toBe(7);
    expect(db.imports[0].isSuperseded).toBe(true);
    const rB = await upload(FILE_B); // 2 baru
    const before = total(activeEntries());
    db.imports.find((i) => i.id === rB.body.importId).deletedAt = new Date();
    expect(total(activeEntries())).toBe(before - 100000);
    expect(activeEntries()).toHaveLength(7);
  });

  it("batch 24: baris sama dengan Saldo Akhir berbeda di file B -> tidak masuk lagi; kembar persis tetap dua", async () => {
    const dup = row(d(7, 5), "SN-D", 12000, 12000);
    const a = await upload(xlsx([...OVERLAP, dup, dup]));
    expect(a.body).toMatchObject({ fileRows: 6, newRows: 6 });
    const bRows = [...OVERLAP, dup, dup].map((r) => [...r.slice(0, 7), r[7] + 999] as Row);
    const b = await upload(xlsx(bRows));
    expect(b.body).toMatchObject({ fileRows: 6, newRows: 0, existingRows: 6, controlOk: true });
    expect(activeEntries()).toHaveLength(6);
    expect(activeEntries().filter((e) => e.orderSn === "SN-D")).toHaveLength(2);
  });

  it("Transaksi Keluar (negatif) dan Adjustment tanpa No. Pesanan diperlakukan sama", async () => {
    const r1 = await upload(xlsx([...A_ONLY, ...OVERLAP]));
    expect(r1.body).toMatchObject({ orderRows: 5, adjustmentRows: 2 });
    const r2 = await upload(xlsx([A_ONLY[2], OVERLAP[2], OVERLAP[3]]));
    expect(r2.body).toMatchObject({ fileRows: 3, newRows: 0, existingRows: 3 });
    expect(activeEntries().filter((e) => e.amount < 0)).toHaveLength(2);
    expect(activeEntries().filter((e) => e.type === "ADJUSTMENT")).toHaveLength(2);
  });

  it("dua upload bersamaan ke toko yang sama: tidak ada baris dobel (kunci per toko)", async () => {
    const [x, y] = await Promise.all([upload(FILE_A), upload(FILE_A)]);
    expect([x.body.newRows, y.body.newRows].sort()).toEqual([0, 7]);
    expect(db.entries).toHaveLength(7);
    expect(lockCalls).toEqual(["store-1", "store-1"]);
    const [p, q] = await Promise.all([upload(FILE_B), upload(FILE_B)]);
    expect(p.body.newRows + q.body.newRows).toBe(2);
    expect(db.entries).toHaveLength(9);
  });

  it("toko lain tidak pernah ikut terbandingkan", async () => {
    await upload(FILE_A, "store-2");
    const r = await upload(FILE_A, "store-1");
    expect(r.body).toMatchObject({ newRows: 7, existingRows: 0 });
    expect(lockCalls).toEqual(["store-2", "store-1"]);
    expect(activeEntries("store-2")).toHaveLength(7);
  });

  it("Admin tanpa akses toko -> 403 (aturan lama), tidak menyentuh DB", async () => {
    getSessionUser.mockResolvedValue({ id: "u2", role: "ADMIN_TOKO", storeIds: ["store-9"] });
    assertStoreAccess.mockResolvedValue([]);
    const r = await upload(FILE_A);
    expect(r.status).toBe(403);
    expect(db.entries).toHaveLength(0);
    expect(lockCalls).toHaveLength(0);
  });
});
