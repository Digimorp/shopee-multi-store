import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/rbac";
import { resolveFilters } from "@/lib/queryFilters";
import { withPeriodError } from "@/lib/periodError";
import { OrderStatus } from "@prisma/client";
import { reconcile } from "@/lib/reconciliation";
import { belumCairRows } from "@/lib/onProses";
import { chunk } from "@/lib/uploadUpsert";

const TAB_STATUS: Record<string, OrderStatus> = {
  cair: OrderStatus.SELESAI,
  transit: OrderStatus.TRANSIT,
};

const ORDER_INCLUDE = { store: { select: { code: true, name: true } } } as const;

/**
 * T-013 batch 30: tab "pending" = "Selesai, belum cair" -- definisi bersama batch 29 (belumCairRows atas
 * reconcile() periode + toko, sama dengan sub-tab Uang Cair dan ekspor datasetBelumCair), BUKAN lagi
 * status PENDING_SETTLEMENT saja. Bentuk respons dipertahankan: baris Order (per SKU) milik pesanan itu.
 * totalNet = jumlah estimasi pesanan belum cair; summary.orderCount = jumlah pesanan (No. Pesanan).
 */
async function belumCairOrders(storeIds: string[], from: Date, to: Date) {
  const rows = belumCairRows((await reconcile({ storeIds, from, to })).items);
  const keys = new Set(rows.map((r) => `${r.storeCode}|${r.orderSn}`));
  const sns = [...new Set(rows.map((r) => r.orderSn))];
  const lines = [];
  for (const part of chunk(sns, 1000)) {
    const found = await prisma.order.findMany({
      where: { storeId: { in: storeIds }, orderSn: { in: part }, orderCreatedAt: { gte: from, lte: to }, deletedAt: null },
      include: ORDER_INCLUDE,
      orderBy: { orderCreatedAt: "desc" },
    });
    lines.push(...found.filter((o) => keys.has(`${o.store.code}|${o.orderSn}`)));
  }
  lines.sort((a, b) => b.orderCreatedAt.getTime() - a.orderCreatedAt.getTime());
  return { lines, orderCount: rows.length };
}

export const GET = withPeriodError(async (req: NextRequest) => {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { storeIds, from, to } = await resolveFilters(req, user);
  if (storeIds.length === 0 && user.role !== "OWNER") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { searchParams } = new URL(req.url);
  const tab = searchParams.get("tab") ?? "cair";
  let orders;
  let orderCount: number | undefined;
  if (tab === "pending") {
    const r = await belumCairOrders(storeIds, from, to);
    orders = r.lines;
    orderCount = r.orderCount;
  } else {
    const status = TAB_STATUS[tab] ?? OrderStatus.SELESAI;
    orders = await prisma.order.findMany({
      where: { storeId: { in: storeIds }, orderCreatedAt: { gte: from, lte: to }, status, deletedAt: null },
      include: ORDER_INCLUDE,
      orderBy: { orderCreatedAt: "desc" },
    });
  }

  const totalGross = orders.reduce((s, o) => s + o.grossOmzet, 0);
  const totalNet = orders.reduce((s, o) => s + o.netSettlement, 0);
  const totalFee = orders.reduce((s, o) => s + o.adminFee, 0);

  return NextResponse.json({ orders, summary: { totalGross, totalNet, totalFee, count: orders.length, ...(orderCount != null ? { orderCount } : {}) } });
});
