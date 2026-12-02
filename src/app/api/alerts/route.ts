import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/rbac";
import { resolveFilters } from "@/lib/queryFilters";
import { withPeriodError } from "@/lib/periodError";
import { OrderStatus } from "@prisma/client";
import { reconcile } from "@/lib/reconciliation";
import { summarizeBelumCair } from "@/lib/onProses";
import { STALE_DAYS, staleBelumCairAlert } from "@/lib/cekKecocokan";
import { alertsCacheKey, cachedAlerts } from "@/lib/alertsCache";

// T-013 batch 29: peringatan = pesanan "Selesai, belum cair" yang umurnya > STALE_DAYS sejak
// Waktu Pesanan Selesai. Cakupan = SEMUA periode toko terpilih (sama dengan Cek Kecocokan pemeriksaan 2).
// T-013 batch 30: hasil di-cache 120 detik per (pengguna + storeIds terurut + periode), lihat alertsCache.ts.
// Satu reconcile() per hitungan.
const ALL_TIME = { from: new Date(Date.UTC(2000, 0, 1)), to: new Date(Date.UTC(2100, 0, 1)) };

export type AlertItem = { level: "warning" | "info"; title: string; detail: string };

export const GET = withPeriodError(async (req: NextRequest) => {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { storeIds, from, to } = await resolveFilters(req, user);
  if (storeIds.length === 0) return NextResponse.json({ items: [], count: 0 });

  const result = await cachedAlerts(alertsCacheKey(user.id, storeIds, from, to), async () => {
    const where = { storeId: { in: storeIds }, orderCreatedAt: { gte: from, lte: to }, deletedAt: null };

    const [returBelum, returTotal, recon] = await Promise.all([
      prisma.order.count({ where: { ...where, status: OrderStatus.RETUR, returCondition: null } }),
      prisma.order.count({ where: { ...where, status: OrderStatus.RETUR } }),
      reconcile({ storeIds, ...ALL_TIME }),
    ]);

    const items: AlertItem[] = [];

    if (returBelum > 0) {
      items.push({
        level: "warning",
        title: `${returBelum} retur belum diklasifikasi`,
        detail: "Tandai Bagus / Rusak di halaman Retur & Pembatalan agar kerugian HPP akurat.",
      });
    } else if (returTotal > 0) {
      items.push({
        level: "info",
        title: `${returTotal} pesanan retur pada periode ini`,
        detail: "Semua sudah diklasifikasi.",
      });
    }

    const stale = staleBelumCairAlert(summarizeBelumCair(recon.items, { staleDays: STALE_DAYS }).stale);
    if (stale) items.push(stale);

    return { items, count: items.filter((i) => i.level === "warning").length };
  });
  return NextResponse.json(result);
});
