import { prisma } from "@/lib/prisma";
import { chunk } from "@/lib/uploadUpsert";
import { reconcile } from "@/lib/reconciliation";
import { onProsesGroupOf } from "@/lib/onProses";
import { getUangCairPeriode } from "@/lib/uangCairPeriodeDb";
import { getPeriodForMonth, getPeriodMonthForDate } from "@/lib/period";
import { getCutoffDay } from "@/lib/queryFilters";
import { buildCekKecocokan, type CekBelumCair, type CekEntry, type CekInput, type CekLabel } from "@/lib/cekKecocokan";

/**
 * T-013 batch 27: ambil data untuk "Cek Kecocokan" (hanya baca). storeIds WAJIB hasil resolveFilters
 * (hak akses toko). Filter periode = filter Dashboard (orderCreatedAt WIB, deletedAt null).
 */
const ALL_TIME = { from: new Date(Date.UTC(2000, 0, 1)), to: new Date(Date.UTC(2100, 0, 1)) };

export async function loadCekInput(f: { storeIds: string[]; from: Date; to: Date }, now = new Date()): Promise<CekInput> {
  const { storeIds, from, to } = f;
  const stores = await prisma.store.findMany({ where: { id: { in: storeIds } }, select: { id: true, code: true } });
  const codeOf = new Map(stores.map((s) => [s.id, s.code]));
  const periodWhere = { storeId: { in: storeIds }, orderCreatedAt: { gte: from, lte: to }, deletedAt: null };

  // Pesanan periode ini (filter Dashboard).
  const orderRows = await prisma.order.findMany({
    where: periodWhere,
    select: {
      storeId: true,
      orderSn: true,
      sku: true,
      productName: true,
      rawRow: true,
      status: true,
      qty: true,
      grossOmzet: true,
      hppSnapshot: true,
      orderCreatedAt: true,
    },
  });

  // Baris uang aktif periode ini (filter yang sama dengan Uang Cair).
  const entryRows = await prisma.incomeEntry.findMany({
    where: {
      storeId: { in: storeIds },
      import: { isSuperseded: false, deletedAt: null },
      OR: [{ releasedAt: { gte: from, lte: to } }, { releasedAt: null, import: { createdAt: { gte: from, lte: to } } }],
    },
    select: {
      storeId: true,
      type: true,
      orderSn: true,
      amount: true,
      releasedAt: true,
      description: true,
      adjustmentKind: true,
      import: { select: { createdAt: true } },
    },
  });
  const entries: CekEntry[] = entryRows.map((e) => ({
    storeId: e.storeId,
    storeCode: codeOf.get(e.storeId) ?? "-",
    type: e.type,
    orderSn: e.orderSn ?? null,
    amount: Number(e.amount) || 0,
    releasedAt: e.releasedAt ?? null,
    importCreatedAt: e.import?.createdAt ?? new Date(0),
    description: e.description,
    adjustmentKind: e.adjustmentKind,
  }));

  // Status pesanan (semua periode) untuk No. Pesanan yang ada di baris uang.
  const orderStatusBySn = new Map<string, string[]>();
  const sns = [...new Set(entries.filter((e) => e.orderSn).map((e) => e.orderSn as string))];
  for (const part of chunk(sns, 1000)) {
    const rows = await prisma.order.findMany({
      where: { storeId: { in: storeIds }, orderSn: { in: part }, deletedAt: null },
      select: { orderSn: true, status: true },
    });
    for (const r of rows) orderStatusBySn.set(r.orderSn, [...(orderStatusBySn.get(r.orderSn) ?? []), String(r.status)]);
  }

  // Uang Cair periode: fungsi yang sama dengan tab Uang Cair.
  const uangCair = await getUangCairPeriode({ storeIds, from, to });

  // On Proses "Selesai, belum cair" (semua periode): reconcile() apa adanya.
  const recon = await reconcile({ storeIds, ...ALL_TIME });
  const belumItems = recon.items.filter((i) => onProsesGroupOf(i) === "BELUM_CAIR");
  const lineInfo = new Map<string, { omzet: number; completedAt: Date | null }>();
  for (const part of chunk(belumItems.map((i) => i.orderSn), 1000)) {
    const lines = await prisma.order.findMany({
      where: { storeId: { in: storeIds }, orderSn: { in: part }, deletedAt: null },
      select: { orderSn: true, grossOmzet: true, completedAt: true, storeId: true },
    });
    for (const l of lines) {
      const k = `${codeOf.get(l.storeId) ?? "-"}|${l.orderSn}`;
      const cur = lineInfo.get(k) ?? { omzet: 0, completedAt: null };
      cur.omzet += l.grossOmzet;
      if (l.completedAt && (!cur.completedAt || l.completedAt > cur.completedAt)) cur.completedAt = l.completedAt;
      lineInfo.set(k, cur);
    }
  }
  const belumCair: CekBelumCair[] = belumItems
    .filter((i) => i.orderCreatedAt)
    .map((i) => {
      const info = lineInfo.get(`${i.storeCode}|${i.orderSn}`);
      return {
        orderSn: i.orderSn,
        storeCode: i.storeCode,
        productName: i.productName,
        status: String(i.status),
        omzet: info?.omzet ?? 0,
        orderCreatedAt: new Date(i.orderCreatedAt as string),
        completedAt: info?.completedAt ?? null,
      };
    });

  // Pemeriksaan 7: hitungan database (total vs per status).
  const [agg, byStatus] = await Promise.all([
    prisma.order.aggregate({ where: periodWhere, _count: { _all: true }, _sum: { qty: true } }),
    prisma.order.groupBy({ by: ["status"], where: periodWhere, _count: { _all: true }, _sum: { qty: true } }),
  ]);

  // Pemeriksaan 10: label untuk periode terpilih + upload tanpa label (dibuat di rentang periode ini).
  const cutoffDay = await getCutoffDay();
  const periodKey = getPeriodForMonth(getPeriodMonthForDate(to, cutoffDay), cutoffDay).key;
  const [logLabels, impLabels, unlabeledLogs, unlabeledImps] = await Promise.all([
    prisma.uploadLog.findMany({ where: { storeId: { in: storeIds }, periodKey, kind: { not: null } }, select: { storeId: true, kind: true } }),
    prisma.incomeImport.findMany({
      where: { storeId: { in: storeIds }, periodKey, kind: { not: null }, deletedAt: null },
      select: { storeId: true, kind: true },
    }),
    prisma.uploadLog.count({ where: { storeId: { in: storeIds }, kind: null, createdAt: { gte: from, lte: to } } }),
    prisma.incomeImport.count({ where: { storeId: { in: storeIds }, kind: null, deletedAt: null, createdAt: { gte: from, lte: to } } }),
  ]);
  const labels: CekLabel[] = [
    ...logLabels.map((l) => ({ storeId: l.storeId, kind: String(l.kind), source: "pesanan" as const })),
    ...impLabels.map((l) => ({ storeId: l.storeId, kind: String(l.kind), source: "uang" as const })),
  ];

  return {
    from,
    to,
    now,
    orders: orderRows.map((o) => ({ ...o, storeCode: codeOf.get(o.storeId) ?? "-", status: String(o.status) })),
    entries,
    uangCair,
    orderStatusBySn,
    belumCair,
    orderCounts: {
      total: { rows: agg._count._all, qty: agg._sum.qty ?? 0 },
      byStatus: byStatus.map((s) => ({ status: String(s.status), rows: s._count._all, qty: s._sum.qty ?? 0 })),
    },
    labels,
    unlabeledUploads: unlabeledLogs + unlabeledImps,
    stores,
  };
}

export async function getCekKecocokan(f: { storeIds: string[]; from: Date; to: Date }) {
  return buildCekKecocokan(await loadCekInput(f));
}
