import { describe, it, expect, vi, beforeEach } from "vitest";

// T-013 batch 26: GET /api/periods/available -- periode yang sudah ada data, per cakupan toko sesi.
// $queryRaw tiruan: meniru tiga query (tanggal unik WIB / periodKey unik) dari data di memori, memakai
// daftar toko yang benar-benar dikirim route ke query (Prisma.join) -> kebocoran antartoko akan ketahuan.
const { getSessionUser, getAccessibleStoreIds, db, seenStoreIds } = vi.hoisted(() => ({
  getSessionUser: vi.fn(),
  getAccessibleStoreIds: vi.fn(),
  db: { orders: [] as any[], imports: [] as any[], entries: [] as any[], logs: [] as any[], locks: [] as any[], cutoff: 25 },
  seenStoreIds: [] as string[][],
}));

vi.mock("@/lib/rbac", () => ({ getSessionUser, getAccessibleStoreIds }));
vi.mock("@/lib/prisma", () => {
  const wibDay = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
  const uniq = <T,>(xs: T[]) => [...new Set(xs)];
  return {
    prisma: {
      periodSetting: { findFirst: async () => ({ cutoffDay: db.cutoff }) },
      periodLock: {
        findMany: async ({ where }: any) => db.locks.filter((l) => l.locked === where.locked).map((l) => ({ periodKey: l.periodKey })),
      },
      async $queryRaw(strings: TemplateStringsArray, ...vals: any[]) {
        const sql = strings.join("?");
        const idsSql = vals.find((v) => Array.isArray(v?.values) && v.values.length > 0 && v.values.every((x: unknown) => typeof x === "string"));
        const ids: string[] = idsSql.values;
        seenStoreIds.push(ids);
        const imp = (id: string) => db.imports.find((i) => i.id === id);
        if (sql.includes('FROM "orders"'))
          return uniq(db.orders.filter((o) => ids.includes(o.storeId) && !o.deletedAt).map((o) => wibDay(o.orderCreatedAt))).map((day) => ({ day }));
        if (sql.includes('FROM "income_entries"'))
          return uniq(
            db.entries
              .filter((e) => ids.includes(e.storeId) && !imp(e.importId).deletedAt && !imp(e.importId).isSuperseded)
              .map((e) => wibDay(e.releasedAt ?? imp(e.importId).createdAt))
          ).map((day) => ({ day }));
        if (sql.includes('FROM "upload_logs"'))
          return uniq([
            ...db.logs.filter((l) => ids.includes(l.storeId) && l.periodKey).map((l) => l.periodKey),
            ...db.imports.filter((i) => ids.includes(i.storeId) && i.periodKey && !i.deletedAt).map((i) => i.periodKey),
          ]).map((key) => ({ key }));
        throw new Error("query tak dikenal");
      },
    },
  };
});

import { GET } from "@/app/api/periods/available/route";
import { dayToPeriodMonth, periodsFromSources, MAX_AVAILABLE_PERIODS } from "@/lib/availablePeriods";

const wib = (s: string) => new Date(`${s}+07:00`);
const get = async () => {
  const res = await GET();
  return { status: res.status, body: await res.json() };
};
const months = (body: any) => body.periods.map((p: any) => p.month);
const asOwner = () => {
  getSessionUser.mockResolvedValue({ id: "o", role: "OWNER", storeIds: [] });
  getAccessibleStoreIds.mockResolvedValue(["s1", "s2"]);
};
const asAdmin = (store: string) => {
  getSessionUser.mockResolvedValue({ id: `a-${store}`, role: "ADMIN_TOKO", storeIds: [store] });
  getAccessibleStoreIds.mockResolvedValue([store]);
};

beforeEach(() => {
  Object.assign(db, { orders: [], imports: [], entries: [], logs: [], locks: [], cutoff: 25 });
  seenStoreIds.length = 0;
  asOwner();
});

describe("pemetaan tanggal -> periode (fungsi periode cut-off yang sama)", () => {
  it("batas cut-off 25 23:59 WIB vs 26 00:00 WIB, dan lintas tahun Des-Jan", async () => {
    db.orders.push(
      { storeId: "s1", orderCreatedAt: wib("2026-10-25T23:59:00"), deletedAt: null },
      { storeId: "s1", orderCreatedAt: wib("2026-10-26T00:00:00"), deletedAt: null },
      { storeId: "s1", orderCreatedAt: wib("2026-12-31T23:30:00"), deletedAt: null }
    );
    const { body } = await get();
    expect(months(body)).toEqual(["2027-01", "2026-11", "2026-10"]);
    expect(dayToPeriodMonth("2026-12-25")).toBe("2026-12");
    expect(dayToPeriodMonth("2026-12-26")).toBe("2027-01");
    expect(dayToPeriodMonth("2027-01-25")).toBe("2027-01");
    expect(dayToPeriodMonth("bukan")).toBeNull();
  });
  it("cutoff dari PeriodSetting dipakai (cutoff 20)", async () => {
    db.cutoff = 20;
    db.orders.push({ storeId: "s1", orderCreatedAt: wib("2026-10-21T08:00:00"), deletedAt: null });
    const { body } = await get();
    expect(body.periods[0]).toMatchObject({ month: "2026-11", periodKey: "2026-10-21_2026-11-20" });
  });
});

describe("sumber data", () => {
  it("pesanan saja (pesanan terhapus tidak dihitung)", async () => {
    db.orders.push(
      { storeId: "s1", orderCreatedAt: wib("2026-09-01T10:00:00"), deletedAt: null },
      { storeId: "s1", orderCreatedAt: wib("2026-05-01T10:00:00"), deletedAt: new Date() }
    );
    expect(months((await get()).body)).toEqual(["2026-09"]);
  });
  it("uang saja; tanpa tanggal pakai tanggal import; import dihapus / superseded tidak dihitung", async () => {
    db.imports.push(
      { id: "i1", storeId: "s1", createdAt: wib("2026-08-03T10:00:00"), deletedAt: null, isSuperseded: false },
      { id: "i2", storeId: "s1", createdAt: wib("2026-04-03T10:00:00"), deletedAt: new Date(), isSuperseded: false },
      { id: "i3", storeId: "s1", createdAt: wib("2026-03-03T10:00:00"), deletedAt: null, isSuperseded: true }
    );
    db.entries.push(
      { importId: "i1", storeId: "s1", releasedAt: wib("2026-07-10T10:00:00") },
      { importId: "i1", storeId: "s1", releasedAt: null }, // -> 3 Agu (tanggal import)
      { importId: "i2", storeId: "s1", releasedAt: wib("2026-04-10T10:00:00") },
      { importId: "i3", storeId: "s1", releasedAt: wib("2026-03-10T10:00:00") }
    );
    expect(months((await get()).body)).toEqual(["2026-08", "2026-07"]);
  });
  it("label saja (UploadLog & IncomeImport); import berlabel yang dihapus tidak dihitung", async () => {
    db.logs.push({ storeId: "s1", periodKey: "2026-05-26_2026-06-25" });
    db.imports.push(
      { id: "i1", storeId: "s2", periodKey: "2026-01-26_2026-02-25", deletedAt: null, isSuperseded: false, createdAt: new Date() },
      { id: "i2", storeId: "s2", periodKey: "2025-12-26_2026-01-25", deletedAt: new Date(), isSuperseded: false, createdAt: new Date() }
    );
    expect(months((await get()).body)).toEqual(["2026-06", "2026-02"]);
  });
});

describe("cakupan toko", () => {
  beforeEach(() => {
    db.orders.push(
      { storeId: "s1", orderCreatedAt: wib("2026-09-10T10:00:00"), deletedAt: null },
      { storeId: "s2", orderCreatedAt: wib("2026-06-10T10:00:00"), deletedAt: null }
    );
    db.logs.push({ storeId: "s2", periodKey: "2026-02-26_2026-03-25" });
  });
  it("2 admin, 2 toko: masing-masing hanya periode tokonya sendiri (tidak ada kebocoran)", async () => {
    asAdmin("s1");
    const a = await get();
    expect(months(a.body)).toEqual(["2026-09"]);
    asAdmin("s2");
    const b = await get();
    expect(months(b.body)).toEqual(["2026-06", "2026-03"]);
    expect(seenStoreIds.slice(0, 3).every((ids) => ids.length === 1 && ids[0] === "s1")).toBe(true);
    expect(seenStoreIds.slice(3).every((ids) => ids.length === 1 && ids[0] === "s2")).toBe(true);
  });
  it("Owner: semua toko", async () => {
    expect(months((await get()).body)).toEqual(["2026-09", "2026-06", "2026-03"]);
  });
  it("tanpa login -> 401, tidak ada query", async () => {
    getSessionUser.mockResolvedValue(null);
    const r = await get();
    expect(r.status).toBe(401);
    expect(seenStoreIds).toHaveLength(0);
  });
  it("admin tanpa toko -> daftar kosong tanpa query, current tetap dikirim", async () => {
    getSessionUser.mockResolvedValue({ id: "a", role: "ADMIN_TOKO", storeIds: [] });
    getAccessibleStoreIds.mockResolvedValue([]);
    const r = await get();
    expect(r.body.periods).toEqual([]);
    expect(r.body.current).toMatch(/^\d{4}-\d{2}$/);
    expect(seenStoreIds).toHaveLength(0);
  });
});

describe("bentuk respons", () => {
  it("kosong total tetap mengembalikan current", async () => {
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ current: expect.stringMatching(/^\d{4}-\d{2}$/), periods: [] });
  });
  it("terbaru di atas, tanpa duplikat antar-sumber, locked dari PeriodLock (locked=false tidak dihitung)", async () => {
    db.orders.push({ storeId: "s1", orderCreatedAt: wib("2026-08-01T10:00:00"), deletedAt: null });
    db.logs.push({ storeId: "s1", periodKey: "2026-07-26_2026-08-25" }, { storeId: "s1", periodKey: "2026-10-26_2026-11-25" });
    db.locks.push({ periodKey: "2026-07-26_2026-08-25", locked: true }, { periodKey: "2026-10-26_2026-11-25", locked: false });
    const { body } = await get();
    expect(body.periods).toEqual([
      { month: "2026-11", periodKey: "2026-10-26_2026-11-25", locked: false },
      { month: "2026-08", periodKey: "2026-07-26_2026-08-25", locked: true },
    ]);
  });
  it("dibatasi ukuran wajar", () => {
    const days = Array.from({ length: 200 }, (_, i) => `${2000 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-10`);
    const out = periodsFromSources({ orderDays: days, incomeDays: [], labelKeys: [] }, 25, new Set());
    expect(out).toHaveLength(MAX_AVAILABLE_PERIODS);
    expect(out[0].month).toBe("2016-08");
  });
});
