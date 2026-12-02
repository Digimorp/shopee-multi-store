import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, assertStoreAccess } from "@/lib/rbac";
import { parseIncomeReportFile, type IncomeParsedEntry } from "@/lib/parseIncomeReport";
import { incomeRowKey, countKeys, pickNewRows } from "@/lib/incomeRowKey";
import { chunk } from "@/lib/uploadUpsert";
import { Prisma } from "@prisma/client";
import { readUploadLabel } from "@/lib/uploadLabel";
import { invalidateAlertsCache } from "@/lib/alertsCache";

// Import Income Report / Laporan Pendapatan Shopee — SATU FILE = SATU TOKO.
// T-013 batch 23: uang masuk PER BARIS dan idempoten. Upload TIDAK PERNAH menandai import lama
// kadaluarsa dan TIDAK menghapus baris lama: baris yang sudah ada (kunci baris sama, lihat
// src/lib/incomeRowKey.ts) dilewati, baris baru dimasukkan sebagai satu IncomeImport baru.
// Dengan begitu file yang hanya memuat sebagian rentang (mis. file On Proses) tidak menghilangkan
// baris file sebelumnya. Reconciliation & Uang Cair tetap membaca baris import aktif.
const DAY_MS = 24 * 60 * 60 * 1000;

export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const form = await req.formData();
  const file = form.get("file") as File | null;
  const storeId = form.get("storeId") as string | null;
  if (!file || !storeId) return NextResponse.json({ error: "file dan storeId wajib" }, { status: 400 });

  const storeIds = await assertStoreAccess(user, storeId);
  if (storeIds.length === 0) return NextResponse.json({ error: "Forbidden - toko tidak dikuasakan" }, { status: 403 });

  // T-013 batch 25: label "Utama / On Proses" + periode laporan (opsional; dikirim -> wajib sah).
  // Hanya disimpan di IncomeImport untuk riwayat & kelengkapan; TIDAK mengubah hitungan apa pun.
  const labelRes = await readUploadLabel(
    (k) => form.get(k),
    async () => (await prisma.periodSetting.findFirst())?.cutoffDay ?? 25
  );
  if ("error" in labelRes) return NextResponse.json({ error: labelRes.error }, { status: 400 });
  const label = labelRes.label;

  const buffer = Buffer.from(await file.arrayBuffer());
  const parsed = parseIncomeReportFile(buffer);

  if (parsed.entries.length === 0) {
    return NextResponse.json(
      {
        error:
          parsed.errors[0]?.message ??
          "Tidak ada baris transaksi terbaca dari Income Report. Cek apakah file benar 'Laporan Saldo / Transaction Report' Shopee.",
        details: parsed.errors,
      },
      { status: 400 }
    );
  }

  // AI Anomaly Check DINONAKTIFKAN (T-013): analyzeUploadAnomalies tidak dipanggil lagi.
  // File src/lib/aiAnomalyCheck.ts sengaja dibiarkan (tidak dihapus).

  const keyed = parsed.entries.map((e) => ({ e, key: incomeRowKey(e.raw ?? {}) }));
  const times = parsed.entries.filter((e) => e.releasedAt).map((e) => (e.releasedAt as Date).getTime());
  const minTime = times.length ? Math.min(...times) : null;
  const maxTime = times.length ? Math.max(...times) : null;

  // Satu transaksi + kunci per toko: dua upload bersamaan ke toko yang sama berjalan bergiliran,
  // jadi pembacaan baris lama (di dalam transaksi, SETELAH kunci) selalu melihat hasil upload
  // sebelumnya -> tidak ada baris dobel. Batas waktu dinaikkan untuk file ~1.500 baris.
  const result = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${storeId}))`;

      const dateFilter: Prisma.IncomeEntryWhereInput[] = [{ releasedAt: null }];
      if (minTime != null && maxTime != null) {
        dateFilter.push({ releasedAt: { gte: new Date(minTime - DAY_MS), lte: new Date(maxTime + DAY_MS) } });
      }
      const old = await tx.incomeEntry.findMany({
        where: { storeId, import: { deletedAt: null, isSuperseded: false }, OR: dateFilter },
        select: { raw: true },
      });
      const { fresh, existing } = pickNewRows(keyed, (k) => k.key, countKeys(old.map((o) => o.raw)));
      const newEntries: IncomeParsedEntry[] = fresh.map((k) => k.e);
      if (newEntries.length === 0) return { imp: null, newEntries, existingRows: existing.length };

      let start: Date | null = null;
      let end: Date | null = null;
      for (const e of newEntries) {
        if (!e.releasedAt) continue;
        if (!start || e.releasedAt < start) start = e.releasedAt;
        if (!end || e.releasedAt > end) end = e.releasedAt;
      }
      const last = await tx.incomeImport.findFirst({
        where: { storeId },
        orderBy: { version: "desc" },
        select: { version: true },
      });
      const orderRows = newEntries.filter((e) => e.type === "ORDER").length;

      const imp = await tx.incomeImport.create({
        data: {
          storeId,
          uploadedById: user.id,
          fileName: file.name,
          periodStart: start,
          periodEnd: end,
          totalRows: newEntries.length,
          orderRows,
          adjustmentRows: newEntries.length - orderRows,
          version: (last?.version ?? 0) + 1,
          ...(label ? { kind: label.kind, periodKey: label.periodKey } : {}),
        },
      });

      for (const part of chunk(newEntries, 1000)) {
        await tx.incomeEntry.createMany({
          data: part.map((e) => ({
            importId: imp.id,
            storeId,
            type: e.type,
            orderSn: e.orderSn,
            adjustmentKind: e.adjustmentKind,
            description: e.description,
            releasedAt: e.releasedAt,
            amount: e.amount,
            raw: (e.raw ?? {}) as Prisma.InputJsonValue,
          })),
        });
      }

      return { imp, newEntries, existingRows: existing.length };
    },
    { maxWait: 20_000, timeout: 60_000 }
  );

  const fileRows = parsed.entries.length;
  const newRows = result.newEntries.length;
  const orderRows = result.newEntries.filter((e) => e.type === "ORDER").length;

  invalidateAlertsCache(); // batch 30: peringatan segar setelah data berubah
  return NextResponse.json({
    importId: result.imp?.id ?? null,
    version: result.imp?.version ?? null,
    supersededCount: 0, // tidak pernah lagi menandai import lama kadaluarsa (field dipertahankan untuk UI lama)
    orderRows,
    adjustmentRows: newRows - orderRows,
    totalRows: newRows,
    periodStart: result.imp ? result.imp.periodStart : parsed.periodStart,
    periodEnd: result.imp ? result.imp.periodEnd : parsed.periodEnd,
    parseErrors: parsed.errors.slice(0, 20),
    // Kontrol total: baris valid di file = baru masuk + sudah ada (dilewati). Gagal baca terpisah.
    fileRows,
    newRows,
    existingRows: result.existingRows,
    errorRows: parsed.errors.length,
    controlOk: newRows + result.existingRows === fileRows,
    kind: label?.kind ?? null,
    periodKey: label?.periodKey ?? null,
  });
}
