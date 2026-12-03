import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RECON_FIXTURE } from "./belumCairFixture";

// T-013 batch 29: SATU fixture hasil reconcile() -> jumlah "Selesai, belum cair" IDENTIK di Dashboard,
// sub-tab Uang Cair (+ ekspor), Per Toko (jumlah semua toko), On Proses, dan Cek Kecocokan.
// Hanya reconcile() + I/O Prisma yang di-mock; rbac/resolveFilters/fungsi bersama ASLI.
const { getSessionUser, reconcile } = vi.hoisted(() => ({ getSessionUser: vi.fn(), reconcile: vi.fn() }));
vi.mock("@/lib/rbac", async (orig) => ({ ...(await orig<typeof import("@/lib/rbac")>()), getSessionUser }));
vi.mock("@/lib/reconciliation", async (orig) => ({ ...(await orig<typeof import("@/lib/reconciliation")>()), reconcile }));
vi.mock("@/lib/uangCairPeriodeDb", async () => {
  const { emptyRincian } = await import("@/lib/uangCairPeriode");
  return { getUangCairPeriode: async () => ({ ...emptyRincian(), byStore: new Map() }) };
});
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
const STORES = [
  { id: "s1", code: "T01", name: "Toko Satu" },
  { id: "s2", code: "T02", name: "Toko Dua" },
];
vi.mock("@/lib/prisma", () => ({
  prisma: {
    store: { findMany: async (a: any) => STORES.filter((s) => !a?.where?.id?.in || a.where.id.in.includes(s.id)) },
    periodSetting: { findFirst: async () => ({ cutoffDay: 25 }) },
    order: {
      // batch 30: baris Order milik No. Pesanan yang diminta (dipakai /api/reports/cashflow?tab=pending).
      findMany: async (a: any) =>
        a?.where?.orderSn?.in
          ? RECON_FIXTURE.filter((i) => i.side !== "income" && a.where.orderSn.in.includes(i.orderSn)).map((i) => ({
              orderSn: i.orderSn,
              grossOmzet: i.estimasi,
              netSettlement: i.estimasi,
              adminFee: 0,
              orderCreatedAt: new Date(i.orderCreatedAt as string),
              store: { code: i.storeCode, name: i.storeCode },
            }))
          : [],
      aggregate: async () => ({ _sum: { grossOmzet: 0, netSettlement: 0, qty: 0 }, _count: { _all: 0 } }),
      groupBy: async () => [],
      count: async () => 0,
    },
    incomeEntry: { findMany: async () => [] },
    uploadLog: { findMany: async () => [], count: async () => 0 },
    incomeImport: { findMany: async () => [], count: async () => 0 },
  },
}));

import { GET as summaryGET } from "@/app/api/dashboard/summary/route";
import { GET as perTokoGET } from "@/app/api/reports/store-performance/route";
import { GET as reconGET } from "@/app/api/reconciliation/route";
import { GET as onProsesGET } from "@/app/api/on-proses/route";
import { GET as cekGET } from "@/app/api/cek-kecocokan/route";
import { GET as alertsGET } from "@/app/api/alerts/route";
import { GET as cashflowGET } from "@/app/api/reports/cashflow/route";
import { invalidateAlertsCache } from "@/lib/alertsCache";
import { datasetCashflow } from "@/lib/reports";
import BelumCairList from "@/app/(protected)/bulanan/_tabs/BelumCairList";
import { belumCairRows } from "@/lib/onProses";

const OWNER = { id: "o", role: "OWNER", storeIds: [] };
const ADMIN_A = { id: "a", role: "ADMIN_TOKO", storeIds: ["s1"] };
const req = (path: string, qs = "period=2026-10") => ({ url: `http://x${path}?${qs}` }) as unknown as NextRequest;
const json = async (p: Promise<Response>) => (await p).json();

beforeEach(() => {
  reconcile.mockReset();
  reconcile.mockResolvedValue({ items: RECON_FIXTURE, adjustments: [], totals: {}, rate: {}, payoutRatio: 1 });
  getSessionUser.mockResolvedValue(OWNER);
});

describe("jumlah belum cair identik di semua titik (fixture: 3 pesanan, Rp 165.000)", () => {
  it("Dashboard, sub-tab Uang Cair, ekspor, Per Toko, On Proses, Cek Kecocokan", async () => {
    const dash = await json(summaryGET(req("/api/dashboard/summary")));
    expect(dash.belumCairCount).toBe(3);
    expect(dash.belumCair).toBe(165000);
    expect(dash.uangMengambang).toBe(165000);

    // Sub-tab Uang Cair: sumber = /api/reconciliation (periode + toko), dirender BelumCairList.
    const recon = await json(reconGET(req("/api/reconciliation")));
    const html = renderToStaticMarkup(createElement(BelumCairList, { items: recon.items, loading: false }));
    expect(html).toContain("3 pesanan");
    expect(html).toContain("Rp 165.000");
    expect(html).toContain("Semua periode ada di menu On Proses");
    expect((html.match(/font-mono/g) ?? []).length).toBe(3);

    const ds = await datasetCashflow({ storeIds: ["s1", "s2"], from: new Date(0), to: new Date() }, "pending");
    expect(ds.title).toBe("Cashflow - Selesai, belum cair");
    expect(ds.rows.map((r: any) => r.noPesanan).sort()).toEqual(["A1", "A2", "B1"]);

    // batch 30: /api/reports/cashflow?tab=pending = definisi bersama (dulu status PENDING_SETTLEMENT saja).
    const cf = await json(cashflowGET(req("/api/reports/cashflow", "period=2026-10&tab=pending")));
    expect(cf.summary.orderCount).toBe(3);
    expect(cf.summary.totalNet).toBe(165000);
    expect([...new Set(cf.orders.map((o: any) => o.orderSn))].sort()).toEqual(["A1", "A2", "B1"]);

    const perToko = await json(perTokoGET(req("/api/reports/store-performance")));
    const byCode = Object.fromEntries(perToko.rows.map((r: any) => [r.toko.slice(0, 3), [r.belumCairCount, r.belumCair]]));
    expect(byCode).toEqual({ T01: [2, 125000], T02: [1, 40000] });
    expect(perToko.rows.reduce((n: number, r: any) => n + r.belumCairCount, 0)).toBe(dash.belumCairCount);
    expect(perToko.rows.reduce((n: number, r: any) => n + r.belumCair, 0)).toBe(dash.belumCair);

    const op = await json(onProsesGET(req("/api/on-proses", "")));
    expect(op.rows.filter((r: any) => r.group === "BELUM_CAIR").length).toBe(3);

    const cek = await json(cekGET(req("/api/cek-kecocokan")));
    expect(cek.checks.find((c: any) => c.key === "belum-cair").count).toBe(3);
  });
});

describe("akses: Admin hanya tokonya di semua titik; tanpa login 401", () => {
  const points: [string, (r: NextRequest) => Promise<Response>, string][] = [
    ["/api/dashboard/summary", summaryGET, "period=2026-10"],
    ["/api/reports/store-performance", perTokoGET, "period=2026-10"],
    ["/api/reconciliation", reconGET, "period=2026-10"],
    ["/api/on-proses", onProsesGET, ""],
    ["/api/cek-kecocokan", cekGET, "period=2026-10"],
    ["/api/reports/cashflow", cashflowGET, "period=2026-10&tab=pending"],
  ];
  it.each(points)("%s", async (path, GET, qs) => {
    getSessionUser.mockResolvedValue(null);
    expect((await GET(req(path, qs))).status).toBe(401);
    getSessionUser.mockResolvedValue(ADMIN_A);
    reconcile.mockClear();
    await GET(req(path, qs));
    expect(reconcile).toHaveBeenCalled();
    for (const c of reconcile.mock.calls) expect(c[0].storeIds).toEqual(["s1"]);
  });
});

// T-013 batch 30: satu reconcile() per permintaan di setiap titik "belum cair".
describe("satu reconcile() per permintaan", () => {
  const points: [string, (r: NextRequest) => Promise<Response>][] = [
    ["/api/alerts", alertsGET],
    ["/api/cek-kecocokan", cekGET],
    ["/api/dashboard/summary", summaryGET],
    ["/api/reconciliation (sub-tab Selesai, belum cair)", reconGET],
  ];
  it.each(points)("%s", async (_p, GET) => {
    invalidateAlertsCache();
    reconcile.mockClear();
    expect((await GET(req("/x"))).status).toBe(200);
    expect(reconcile).toHaveBeenCalledTimes(1);
  });
});

// T-013 batch 31: umur pesanan "Selesai, belum cair" sama di On Proses, sub-tab Uang Cair, dan Cek Kecocokan.
describe("umur belum cair identik di On Proses, sub-tab, Cek Kecocokan", () => {
  it("per No. Pesanan", async () => {
    const op = await json(onProsesGET(req("/api/on-proses", "")));
    const cek = await json(cekGET(req("/api/cek-kecocokan")));
    const recon = await json(reconGET(req("/api/reconciliation")));
    const sub = Object.fromEntries(belumCairRows(recon.items).map((r) => [r.orderSn, r.ageDays]));
    const opAge = Object.fromEntries(op.rows.filter((r: any) => r.group === "BELUM_CAIR").map((r: any) => [r.orderSn, r.ageDays]));
    const cekAge = Object.fromEntries(cek.checks.find((c: any) => c.key === "belum-cair").rows.map((r: any) => [r.orderSn, r.ageDays]));
    expect(Object.keys(sub).sort()).toEqual(["A1", "A2", "B1"]);
    expect(opAge).toEqual(sub);
    expect(cekAge).toEqual(sub);
  });
});
