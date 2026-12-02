import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { NextRequest } from "next/server";

// T-013 batch 29: /api/alerts -- peringatan belum cair > STALE_DAYS, akses asli (rbac + resolveFilters).
const { getSessionUser, reconcile } = vi.hoisted(() => ({ getSessionUser: vi.fn(), reconcile: vi.fn() }));
vi.mock("@/lib/rbac", async (orig) => ({ ...(await orig<typeof import("@/lib/rbac")>()), getSessionUser }));
vi.mock("@/lib/reconciliation", () => ({ reconcile }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    store: { findMany: async () => [{ id: "s1" }, { id: "s2" }] },
    periodSetting: { findFirst: async () => ({ cutoffDay: 25 }) },
    order: { count: async () => 0 },
  },
}));
import { GET } from "@/app/api/alerts/route";
import { ALERTS_CACHE_TTL_MS, invalidateAlertsCache } from "@/lib/alertsCache";

const call = async (qs = "period=2026-10") => {
  const r = await GET({ url: `http://x/api/alerts?${qs}` } as unknown as NextRequest);
  return { status: r.status, body: await r.json() };
};
const old = {
  orderSn: "A1",
  storeCode: "T01",
  status: "SELESAI",
  category: "BELUM_KETEMU",
  side: "order",
  estimasi: 100000,
  orderCreatedAt: "2020-01-01T00:00:00.000Z",
  completedAt: "2020-01-02T00:00:00.000Z",
};

beforeEach(() => {
  invalidateAlertsCache(); // batch 30: cache server dibuang antar tes
  reconcile.mockReset();
  reconcile.mockResolvedValue({ items: [old] });
});

describe("GET /api/alerts", () => {
  it("tanpa login 401", async () => {
    getSessionUser.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
  });
  it("peringatan belum cair lama (semua periode toko terpilih); tidak ada ambang Rp 5 juta lagi", async () => {
    getSessionUser.mockResolvedValue({ id: "o", role: "OWNER", storeIds: [] });
    const { body } = await call();
    expect(body.items).toEqual([
      expect.objectContaining({ level: "warning", title: "1 pesanan Selesai lebih dari 45 hari belum ada uangnya" }),
    ]);
    expect(body.count).toBe(1);
    expect(reconcile.mock.calls[0][0].storeIds).toEqual(["s1", "s2"]);
    expect(reconcile.mock.calls[0][0].from.getUTCFullYear()).toBe(2000);
  });
  it("Admin hanya tokonya; minta toko lain -> kosong (fail-closed, perilaku lama route ini), data toko lain tidak dibaca", async () => {
    getSessionUser.mockResolvedValue({ id: "a", role: "ADMIN_TOKO", storeIds: ["s1"] });
    await call();
    expect(reconcile.mock.calls[0][0].storeIds).toEqual(["s1"]);
    const other = await call("period=2026-10&storeId=s2");
    expect(other.body).toEqual({ items: [], count: 0 });
    expect(reconcile).toHaveBeenCalledTimes(1);
  });
  it("tidak ada pesanan lama -> tidak ada peringatan", async () => {
    getSessionUser.mockResolvedValue({ id: "o", role: "OWNER", storeIds: [] });
    reconcile.mockResolvedValue({ items: [] });
    expect((await call()).body).toEqual({ items: [], count: 0 });
  });
});

// T-013 batch 30: cache 120 detik per (pengguna + storeIds terurut + periode).
describe("GET /api/alerts -- cache server", () => {
  const OWNER = { id: "o", role: "OWNER", storeIds: [] };
  const NOW = new Date("2026-12-02T05:00:00.000Z");
  const DAY = 86_400_000;
  const aged = (days: number) => ({ ...old, completedAt: new Date(NOW.getTime() - days * DAY).toISOString() });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("permintaan kedua dalam 120 detik tidak menjalankan reconcile() lagi; hasil identik", async () => {
    getSessionUser.mockResolvedValue(OWNER);
    const a = await call();
    vi.setSystemTime(NOW.getTime() + ALERTS_CACHE_TTL_MS - 1);
    const b = await call();
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(b.body).toEqual(a.body);
  });
  it("kedaluwarsa setelah 120 detik -> dihitung ulang", async () => {
    getSessionUser.mockResolvedValue(OWNER);
    await call();
    vi.setSystemTime(NOW.getTime() + ALERTS_CACHE_TTL_MS);
    await call();
    expect(reconcile).toHaveBeenCalledTimes(2);
  });
  it("toko berbeda tidak berbagi cache (Owner pilih s1 lalu s2)", async () => {
    getSessionUser.mockResolvedValue(OWNER);
    reconcile.mockImplementation(async (f: any) => ({ items: f.storeIds.includes("s1") ? [old] : [] }));
    const s1 = await call("period=2026-10&storeId=s1");
    const s2 = await call("period=2026-10&storeId=s2");
    expect(reconcile).toHaveBeenCalledTimes(2);
    expect(reconcile.mock.calls.map((c) => c[0].storeIds)).toEqual([["s1"], ["s2"]]);
    expect(s1.body.count).toBe(1);
    expect(s2.body).toEqual({ items: [], count: 0 });
  });
  it("pengguna berbeda tidak berbagi cache; Admin tidak menerima hasil Owner", async () => {
    reconcile.mockImplementation(async (f: any) => ({ items: f.storeIds.length > 1 ? [old] : [] }));
    getSessionUser.mockResolvedValue(OWNER);
    expect((await call()).body.count).toBe(1);
    getSessionUser.mockResolvedValue({ id: "a", role: "ADMIN_TOKO", storeIds: ["s1"] });
    expect((await call()).body).toEqual({ items: [], count: 0 });
    getSessionUser.mockResolvedValue({ id: "o2", role: "OWNER", storeIds: [] });
    await call();
    expect(reconcile).toHaveBeenCalledTimes(3);
    expect(reconcile.mock.calls[1][0].storeIds).toEqual(["s1"]);
  });
  it("invalidateAlertsCache() (dipanggil upload/import/ubah pesanan) memaksa hitung ulang", async () => {
    getSessionUser.mockResolvedValue(OWNER);
    await call();
    invalidateAlertsCache();
    await call();
    expect(reconcile).toHaveBeenCalledTimes(2);
  });
  it.each([
    [45, 0],
    [46, 1],
  ])("umur %i hari -> %i peringatan, sama sebelum dan sesudah cache", async (days, n) => {
    getSessionUser.mockResolvedValue(OWNER);
    reconcile.mockResolvedValue({ items: [aged(days)] });
    const first = await call();
    const cached = await call();
    expect(first.body.count).toBe(n);
    expect(cached.body).toEqual(first.body);
    expect(reconcile).toHaveBeenCalledTimes(1);
  });
});
