import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";
import * as XLSX from "xlsx";

// T-013 batch 25: label upload (kind = UTAMA/ON_PROSES, periodKey) di /api/upload dan /api/income/import,
// plus /api/uploads & /api/income/imports mengembalikan field baru. Label TIDAK mengubah hitungan.
const { getSessionUser, assertStoreAccess, getAccessibleStoreIds, db } = vi.hoisted(() => ({
  getSessionUser: vi.fn(),
  assertStoreAccess: vi.fn(),
  getAccessibleStoreIds: vi.fn(),
  db: { logs: [] as any[], orders: [] as any[], imports: [] as any[], entries: [] as any[], seq: 0, findArgs: [] as any[] },
}));

vi.mock("@/lib/rbac", () => ({ getSessionUser, assertStoreAccess, getAccessibleStoreIds }));
vi.mock("@/lib/aiAnomalyCheck", () => ({ analyzeUploadAnomalies: vi.fn() }));
vi.mock("@/lib/prisma", () => {
  const prisma: any = {
    periodSetting: { findFirst: async () => ({ cutoffDay: 25 }) },
    statusMapping: { findMany: async () => [] },
    product: { findMany: async () => [] },
    periodLock: { findUnique: async () => null },
    uploadLog: {
      create: async ({ data }: any) => {
        const log = { id: `log${++db.seq}`, kind: null, periodKey: null, createdAt: new Date(), ...data };
        db.logs.push(log);
        return log;
      },
      update: async () => ({}),
      findMany: async (args: any) => {
        db.findArgs.push(args);
        return db.logs
          .filter((l) => args.where.storeId.in.includes(l.storeId))
          .map((l) => ({ ...l, store: { code: "T", name: "Toko" }, admin: { name: "A" } }));
      },
    },
    order: {
      findMany: async () => [],
      create: async ({ data }: any) => db.orders.push(data),
      update: async () => ({}),
    },
    incomeImport: {
      findFirst: async () => null,
      create: async ({ data }: any) => {
        const imp = { id: `imp${++db.seq}`, deletedAt: null, isSuperseded: false, kind: null, periodKey: null, createdAt: new Date(), ...data };
        db.imports.push(imp);
        return imp;
      },
      findMany: async (args: any) =>
        db.imports
          .filter((i) => args.where.storeId.in.includes(i.storeId))
          .map((i) => ({ ...i, store: { code: "T" }, uploadedBy: { name: "A" } })),
    },
    incomeEntry: {
      findMany: async () => [],
      createMany: async ({ data }: any) => db.entries.push(...data),
    },
    $executeRaw: async () => 0,
  };
  prisma.$transaction = (fn: any) => fn(prisma);
  return { prisma };
});

import { POST as uploadPesanan } from "@/app/api/upload/route";
import { POST as importIncome } from "@/app/api/income/import/route";
import { GET as listUploads } from "@/app/api/uploads/route";
import { GET as listImports } from "@/app/api/income/imports/route";

const xlsx = (rows: unknown[][], sheet: string) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), sheet);
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
};
const PESANAN = xlsx(
  [
    ["No. Pesanan", "Status Pesanan", "Nomor Referensi SKU", "Nama Produk", "Jumlah", "Harga Setelah Diskon", "Subtotal Pesanan", "Total Pembayaran", "Waktu Pesanan Dibuat"],
    ["SN-1", "Selesai", "A", "Produk A", 1, 50000, 50000, 50000, "2026-10-01 10:00"],
  ],
  "orders"
);
const INCOME = xlsx(
  [
    ["Tanggal Transaksi", "Tipe Transaksi", "Deskripsi", "No. Pesanan", "Jenis Transaksi", "Jumlah", "Status", "Saldo Akhir"],
    ["2026-10-10 09:00", "Penghasilan dari Pesanan", "", "SN-1", "Transaksi Masuk", 47000, "Selesai", 47000],
  ],
  "Transaction Report"
);
const KEY = "2026-09-26_2026-10-25";
const req = (buf: Buffer, fields: Record<string, string> = {}, storeId = "store-1") =>
  ({
    formData: async () => ({
      get: (k: string) =>
        k === "file" ? { name: "f.xlsx", arrayBuffer: async () => buf } : k === "storeId" ? storeId : (fields[k] ?? null),
    }),
  }) as unknown as NextRequest;
const getReq = (url: string) => ({ url }) as unknown as NextRequest;

beforeEach(() => {
  Object.assign(db, { logs: [], orders: [], imports: [], entries: [], seq: 0, findArgs: [] });
  getSessionUser.mockResolvedValue({ id: "u1", role: "OWNER", storeIds: [] });
  assertStoreAccess.mockImplementation(async (_u: any, s: string) => [s]);
  getAccessibleStoreIds.mockResolvedValue(["store-1"]);
});

describe("label upload: simpan, validasi, tanpa field", () => {
  it("kind & periodKey tersimpan di UploadLog pesanan dan IncomeImport uang", async () => {
    const a = await uploadPesanan(req(PESANAN, { kind: "UTAMA", periodKey: KEY }));
    expect(a.status).toBe(200);
    expect(db.logs[0]).toMatchObject({ kind: "UTAMA", periodKey: KEY });
    expect(await a.json()).toMatchObject({ kind: "UTAMA", periodKey: KEY });
    const b = await importIncome(req(INCOME, { kind: "ON_PROSES", periodKey: KEY }));
    expect(b.status).toBe(200);
    expect(db.imports[0]).toMatchObject({ kind: "ON_PROSES", periodKey: KEY });
  });

  it.each([
    [{ kind: "UTAMA" }],
    [{ periodKey: KEY }],
    [{ kind: "utama", periodKey: KEY }],
    [{ kind: "LAINNYA", periodKey: KEY }],
    [{ kind: "UTAMA", periodKey: "2026-10" }],
    [{ kind: "UTAMA", periodKey: "2026-09-01_2026-09-30" }], // bukan periode cut-off aplikasi
    [{ kind: "UTAMA", periodKey: "2026-13-26_2027-13-25" }],
    [{ kind: "UTAMA", periodKey: "x; DROP TABLE" }],
  ])("nilai ngawur %j -> 400, tidak ada yang disimpan", async (fields) => {
    const a = await uploadPesanan(req(PESANAN, fields as any));
    const b = await importIncome(req(INCOME, fields as any));
    expect(a.status).toBe(400);
    expect(b.status).toBe(400);
    expect(db.logs).toHaveLength(0);
    expect(db.orders).toHaveLength(0);
    expect(db.imports).toHaveLength(0);
  });

  it("tanpa field -> tetap diterima, disimpan NULL; hasil hitung sama dengan yang berlabel", async () => {
    const a = await uploadPesanan(req(PESANAN));
    const b = await importIncome(req(INCOME));
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(db.logs[0]).toMatchObject({ kind: null, periodKey: null });
    expect(db.imports[0]).toMatchObject({ kind: null, periodKey: null });
    const strip = (rows: any[], k: string) => JSON.stringify(rows.map((r) => ({ ...r, [k]: undefined })));
    const plainOrders = strip(db.orders, "uploadLogId");
    const plainEntries = strip(db.entries, "importId");
    Object.assign(db, { logs: [], orders: [], imports: [], entries: [] });
    await uploadPesanan(req(PESANAN, { kind: "ON_PROSES", periodKey: KEY }));
    await importIncome(req(INCOME, { kind: "UTAMA", periodKey: KEY }));
    expect(strip(db.orders, "uploadLogId")).toBe(plainOrders);
    expect(strip(db.entries, "importId")).toBe(plainEntries);
  });

  it("akses toko tidak berubah: tanpa akses -> 403", async () => {
    assertStoreAccess.mockResolvedValue([]);
    const a = await uploadPesanan(req(PESANAN, { kind: "UTAMA", periodKey: KEY }));
    const b = await importIncome(req(INCOME, { kind: "UTAMA", periodKey: KEY }));
    expect(a.status).toBe(403);
    expect(b.status).toBe(403);
  });
});

describe("daftar riwayat mengembalikan kind & periodKey", () => {
  it("/api/uploads dan /api/income/imports: field baru ada, data lama = null, filter toko tetap", async () => {
    await uploadPesanan(req(PESANAN, { kind: "UTAMA", periodKey: KEY }));
    await uploadPesanan(req(PESANAN));
    await uploadPesanan(req(PESANAN, { kind: "UTAMA", periodKey: KEY }, "store-2"));
    await importIncome(req(INCOME, { kind: "ON_PROSES", periodKey: KEY }));
    const logs = (await (await listUploads(getReq("http://x/api/uploads"))).json()).logs;
    expect(logs).toHaveLength(2);
    expect(logs.map((l: any) => [l.kind, l.periodKey])).toEqual([["UTAMA", KEY], [null, null]]);
    expect(db.findArgs[0].where.storeId.in).toEqual(["store-1"]);
    const imports = (await (await listImports(getReq("http://x/api/income/imports"))).json()).imports;
    expect(imports[0]).toMatchObject({ kind: "ON_PROSES", periodKey: KEY });
  });
});
