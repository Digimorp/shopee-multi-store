import { formatPeriodRangeLabel, getPeriodForMonth, getPeriodMonthForDate } from "@/lib/period";

/**
 * T-013 batch 25: label upload "Utama / On Proses" + "laporan bulan apa" (periodKey).
 * HANYA pengelompokan & pengingat kelengkapan. Hitungan TIDAK memakai label ini
 * (periode pesanan tetap dari tanggal dibuat, uang dari tanggal uang masuk).
 */
export type UploadLabelKind = "UTAMA" | "ON_PROSES";
export const UPLOAD_LABEL_KINDS: UploadLabelKind[] = ["UTAMA", "ON_PROSES"];
export const UPLOAD_LABEL_TEXT: Record<UploadLabelKind, string> = { UTAMA: "Utama", ON_PROSES: "On Proses" };

export const isUploadLabelKind = (v: unknown): v is UploadLabelKind =>
  typeof v === "string" && (UPLOAD_LABEL_KINDS as string[]).includes(v);

const KEY_RE = /^(\d{4})-(\d{2})-(\d{2})_(\d{4})-(\d{2})-(\d{2})$/;

/** Bulan periode "YYYY-MM" (= bulan AKHIR) dari periodKey "YYYY-MM-DD_YYYY-MM-DD"; null bila format salah. */
export function periodKeyMonth(key: string): string | null {
  const m = KEY_RE.exec(key);
  return m ? `${m[4]}-${m[5]}` : null;
}

/** periodKey sah = persis key periode cut-off aplikasi untuk bulannya (helper periode yang sama dengan PeriodLock). */
export function isValidPeriodKey(key: unknown, cutoffDay = 25): key is string {
  if (typeof key !== "string") return false;
  const month = periodKeyMonth(key);
  if (!month) return false;
  try {
    return getPeriodForMonth(month, cutoffDay).key === key;
  } catch {
    return false;
  }
}

export const periodKeyForMonth = (month: string, cutoffDay = 25) => getPeriodForMonth(month, cutoffDay).key;

/** "26 Sep - 25 Okt 2026"; "-" bila kosong / rusak. */
export function periodKeyLabel(key: string | null | undefined): string {
  if (!key) return "-";
  try {
    return formatPeriodRangeLabel({ key });
  } catch {
    return "-";
  }
}

export type UploadLabel = { kind: UploadLabelKind; periodKey: string };

/**
 * Baca field form `kind` + `periodKey`. Tidak dikirim keduanya -> label null (diterima, disimpan NULL).
 * Salah satu dikirim -> keduanya wajib sah, kalau tidak { error } (HTTP 400).
 */
export async function readUploadLabel(
  get: (k: string) => unknown,
  cutoffDay: () => Promise<number>
): Promise<{ label: UploadLabel | null } | { error: string }> {
  const rawKind = get("kind");
  const rawKey = get("periodKey");
  const empty = (v: unknown) => v == null || (typeof v === "string" && v.trim() === "");
  if (empty(rawKind) && empty(rawKey)) return { label: null };
  const kind = typeof rawKind === "string" ? rawKind.trim() : rawKind;
  const periodKey = typeof rawKey === "string" ? rawKey.trim() : rawKey;
  if (!isUploadLabelKind(kind)) return { error: 'Jenis upload wajib "UTAMA" atau "ON_PROSES".' };
  if (!isValidPeriodKey(periodKey, await cutoffDay()))
    return { error: "Periode laporan tidak valid. Pilih periode dari daftar." };
  return { label: { kind, periodKey } };
}

/** Bulan periode yang paling banyak muncul dari daftar tanggal (seri: yang terbaru). */
export function dominantPeriodMonth(dates: (Date | null | undefined)[], cutoffDay = 25): string | null {
  const count = new Map<string, number>();
  for (const d of dates) {
    if (!d || Number.isNaN(d.getTime())) continue;
    const m = getPeriodMonthForDate(d, cutoffDay);
    count.set(m, (count.get(m) ?? 0) + 1);
  }
  let best: string | null = null;
  let n = 0;
  for (const [m, c] of count) if (c > n || (c === n && best != null && m > best)) [best, n] = [m, c];
  return best;
}

/** Bulan "YYYY-MM" digeser sejauh `delta` bulan. */
export function shiftPeriodMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const t = y * 12 + (m - 1) + delta;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** Pilihan dropdown: `count` periode terbaru (terbaru di atas) + periode terdeteksi bila di luar daftar. */
export function periodMonthOptions(current: string, count: number, extra: (string | null)[] = []): string[] {
  const list = Array.from({ length: count }, (_, i) => shiftPeriodMonth(current, -i));
  for (const e of extra) if (e && !list.includes(e)) list.push(e);
  return list.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}

/** Peringatan: Utama + periode file (terdeteksi) beda dengan pilihan. On Proses boleh lintas periode. */
export function utamaPeriodMismatch(kind: UploadLabelKind | "" | null, detectedMonth: string | null, chosenMonth: string | null): boolean {
  return kind === "UTAMA" && !!detectedMonth && !!chosenMonth && detectedMonth !== chosenMonth;
}

// ---------------------------------------------------------------------------
// Logika form upload (batch 25 B) -- murni, supaya bisa diuji tanpa browser.
// ---------------------------------------------------------------------------

export type LabelFileInfo = { name: string; detectedMonth: string | null };
export type LabelFormInput = {
  kind: UploadLabelKind | "";
  month: string; // "" = belum dipilih
  files: LabelFileInfo[];
  ack: boolean; // "Tetap lanjut" sudah diklik
};

/** Periode awal dari isi file: periode terdeteksi file pertama yang punya (urutan file seperti dipilih). */
export function autoPeriodMonth(files: LabelFileInfo[]): string | null {
  return files.find((f) => f.detectedMonth)?.detectedMonth ?? null;
}

/** Status form label: file Utama yang periodenya beda + boleh kirim atau belum. */
export function labelFormState(s: LabelFormInput) {
  const mismatches = s.files.filter((f) => utamaPeriodMismatch(s.kind, f.detectedMonth, s.month || null));
  const chosen = !!s.kind && !!s.month;
  return { chosen, mismatches, needsAck: mismatches.length > 0 && !s.ack, ok: chosen && (mismatches.length === 0 || s.ack) };
}

/** Field form untuk SATU file. Semua file dalam satu klik memakai pasangan (kind, periodKey) yang sama. */
export function uploadFields(storeId: string, kind: UploadLabelKind, month: string, cutoffDay = 25): [string, string][] {
  return [
    ["storeId", storeId],
    ["kind", kind],
    ["periodKey", periodKeyForMonth(month, cutoffDay)],
  ];
}

/** "Utama · 26 Sep - 25 Okt 2026" untuk ringkasan hasil upload & riwayat. */
export function uploadLabelSummary(kind: string | null | undefined, periodKey: string | null | undefined): string | null {
  if (!isUploadLabelKind(kind)) return null;
  return `${UPLOAD_LABEL_TEXT[kind]} · ${periodKeyLabel(periodKey)}`;
}
