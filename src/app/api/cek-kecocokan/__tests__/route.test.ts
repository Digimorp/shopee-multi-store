import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";

// T-013 batch 27: GET /api/cek-kecocokan -- akses & filter (aturan akses ASLI dari rbac.ts / resolveFilters).
const { getSessionUser, getCek } = vi.hoisted(() => ({ getSessionUser: vi.fn(), getCek: vi.fn() }));

vi.mock("@/lib/rbac", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/rbac")>()), getSessionUser }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    store: { findMany: async () => [{ id: "s1" }, { id: "s2" }] },
    periodSetting: { findFirst: async () => ({ cutoffDay: 25 }) },
  },
}));
vi.mock("@/lib/cekKecocokanDb", () => ({ getCekKecocokan: getCek }));

import { GET } from "@/app/api/cek-kecocokan/route";

const req = (qs: string) => ({ url: `http://x/api/cek-kecocokan?${qs}` }) as unknown as NextRequest;
const call = async (qs: string) => {
  const res = await GET(req(qs));
  return { status: res.status, body: await res.json() };
};
const ADMIN_A = { id: "a", role: "ADMIN_TOKO", storeIds: ["s1"] };
const ADMIN_B = { id: "b", role: "ADMIN_TOKO", storeIds: ["s2"] };

beforeEach(() => {
  getCek.mockReset();
  getCek.mockResolvedValue({ empty: false, summary: { status: "ok", problems: 0 }, checks: [] });
});

describe("GET /api/cek-kecocokan", () => {
  it("tanpa login -> 401", async () => {
    getSessionUser.mockResolvedValue(null);
    expect((await call("period=2026-10")).status).toBe(401);
    expect(getCek).not.toHaveBeenCalled();
  });
  it("Owner: semua toko; filter toko bekerja; periode = rentang cut-off WIB (sama dengan Dashboard)", async () => {
    getSessionUser.mockResolvedValue({ id: "o", role: "OWNER", storeIds: [] });
    await call("period=2026-10");
    expect(getCek.mock.calls[0][0].storeIds).toEqual(["s1", "s2"]);
    expect(getCek.mock.calls[0][0].from.toISOString()).toBe("2026-09-25T17:00:00.000Z");
    expect(getCek.mock.calls[0][0].to.toISOString()).toBe("2026-10-25T16:59:59.999Z");
    await call("period=2026-10&storeId=s2");
    expect(getCek.mock.calls[1][0].storeIds).toEqual(["s2"]);
  });
  it("Admin A hanya tokonya; minta toko Admin B -> 403 (fail-closed), data B tidak pernah dibaca", async () => {
    getSessionUser.mockResolvedValue(ADMIN_A);
    await call("period=2026-10");
    expect(getCek.mock.calls[0][0].storeIds).toEqual(["s1"]);
    const r = await call("period=2026-10&storeId=s2");
    expect(r.status).toBe(403);
    expect(getCek).toHaveBeenCalledTimes(1);
    getSessionUser.mockResolvedValue(ADMIN_B);
    await call("period=2026-10&storeId=all");
    expect(getCek.mock.calls[1][0].storeIds).toEqual(["s2"]);
  });
  it("period ngawur -> 400", async () => {
    getSessionUser.mockResolvedValue({ id: "o", role: "OWNER", storeIds: [] });
    expect((await call("period=2026-13")).status).toBe(400);
  });
});
