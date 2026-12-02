import { describe, it, expect, vi, beforeEach } from "vitest";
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
