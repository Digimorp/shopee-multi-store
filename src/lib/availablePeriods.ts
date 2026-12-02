import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCurrentPeriodMonth, getPeriodForMonth, getPeriodMonthForDate } from "@/lib/period";
import { periodKeyMonth } from "@/lib/uploadLabel";

/**
 * T-013 batch 26: periode yang SUDAH ADA DATA untuk toko-toko dalam cakupan sesi.
 * Sumber (cukup salah satu):
 *  1. pesanan aktif -- tanggal pesanan dibuat (WIB), sama dengan filter Dashboard (orderCreatedAt, deletedAt null);
 *  2. baris uang aktif (import tidak dihapus & tidak superseded) -- tanggal uang masuk, tanpa tanggal = tanggal
 *     import (sama dengan Uang Cair, src/lib/uangCairPeriodeDb.ts);
 *  3. upload berlabel (batch 25) -- UploadLog.periodKey / IncomeImport.periodKey (import dihapus tidak dihitung).
 * Database hanya mengembalikan TANGGAL unik per hari (WIB); pemetaan ke periode cut-off memakai
 * getPeriodMonthForDate (fungsi yang sama dengan hitungan). Batas periode jatuh di pergantian hari WIB,
 * jadi tanggal per hari sudah cukup.
 */
export const MAX_AVAILABLE_PERIODS = 120; // 10 tahun -- batas ukuran respons

export type AvailablePeriod = { month: string; periodKey: string; locked: boolean };
export type AvailableSources = { orderDays: string[]; incomeDays: string[]; labelKeys: string[] };

/** "YYYY-MM-DD" (tanggal WIB) -> bulan periode "YYYY-MM". Dibaca jam 12:00 WIB supaya aman dari zona server. */
export function dayToPeriodMonth(day: string, cutoffDay = 25): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const d = new Date(`${day}T12:00:00+07:00`);
  return Number.isNaN(d.getTime()) ? null : getPeriodMonthForDate(d, cutoffDay);
}

/** Gabung semua sumber jadi daftar periode unik, terbaru di atas, dengan status kunci. */
export function periodsFromSources(
  src: AvailableSources,
  cutoffDay: number,
  lockedKeys: Set<string>,
  limit = MAX_AVAILABLE_PERIODS
): AvailablePeriod[] {
  const months = new Set<string>();
  for (const d of [...src.orderDays, ...src.incomeDays]) {
    const m = dayToPeriodMonth(d, cutoffDay);
    if (m) months.add(m);
  }
  for (const k of src.labelKeys) {
    const m = k ? periodKeyMonth(k) : null;
    if (m) months.add(m);
  }
  return [...months]
    .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
    .slice(0, limit)
    .map((month) => {
      const periodKey = getPeriodForMonth(month, cutoffDay).key;
      return { month, periodKey, locked: lockedKeys.has(periodKey) };
    });
}

const WIB = Prisma.sql`interval '7 hours'`;

/** Satu query ringkas per sumber: tanggal unik (WIB) / periodKey unik. storeIds WAJIB hasil helper akses. */
export async function loadAvailableSources(storeIds: string[]): Promise<AvailableSources> {
  if (storeIds.length === 0) return { orderDays: [], incomeDays: [], labelKeys: [] };
  const ids = Prisma.join(storeIds);
  const [orders, income, labels] = await Promise.all([
    prisma.$queryRaw<{ day: string }[]>`
      SELECT DISTINCT to_char(o."orderCreatedAt" + ${WIB}, 'YYYY-MM-DD') AS day
      FROM "orders" o
      WHERE o."storeId" IN (${ids}) AND o."deletedAt" IS NULL`,
    prisma.$queryRaw<{ day: string }[]>`
      SELECT DISTINCT to_char(COALESCE(e."releasedAt", i."createdAt") + ${WIB}, 'YYYY-MM-DD') AS day
      FROM "income_entries" e
      JOIN "income_imports" i ON i."id" = e."importId"
      WHERE e."storeId" IN (${ids}) AND i."deletedAt" IS NULL AND i."isSuperseded" = false`,
    prisma.$queryRaw<{ key: string }[]>`
      SELECT l."periodKey" AS key FROM "upload_logs" l
      WHERE l."storeId" IN (${ids}) AND l."periodKey" IS NOT NULL
      UNION
      SELECT i."periodKey" AS key FROM "income_imports" i
      WHERE i."storeId" IN (${ids}) AND i."periodKey" IS NOT NULL AND i."deletedAt" IS NULL`,
  ]);
  return {
    orderDays: orders.map((r) => r.day),
    incomeDays: income.map((r) => r.day),
    labelKeys: labels.map((r) => r.key),
  };
}

export async function getAvailablePeriods(storeIds: string[], now = new Date()) {
  const cutoffDay = (await prisma.periodSetting.findFirst())?.cutoffDay ?? 25;
  const [src, locks] = await Promise.all([
    loadAvailableSources(storeIds),
    prisma.periodLock.findMany({ where: { locked: true }, select: { periodKey: true } }),
  ]);
  return {
    current: getCurrentPeriodMonth(cutoffDay, now),
    periods: periodsFromSources(src, cutoffDay, new Set(locks.map((l) => l.periodKey))),
  };
}
