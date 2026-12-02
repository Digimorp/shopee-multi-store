import * as XLSX from "xlsx";

/**
 * T-013 batch 15 (bagian A): deteksi jenis file upload dari STRUKTUR-nya (bukan nama file).
 * - Laporan Pesanan (Order.all / On Proses Shopee): satu baris header berisi "No. Pesanan" +
 *   "Status Pesanan" + "Waktu Pesanan Dibuat" -> diproses /api/upload.
 * - Income Report (Saldo Penghasilan / Transaction Report): ada sheet "Transaction Report", atau baris
 *   header berisi "Jumlah" + ("Saldo Akhir" / "Tipe Transaksi" / "Tanggal Transaksi") -> /api/income/import.
 * - Tidak cocok keduanya / kosong -> null + pesan jelas; file TIDAK diproses.
 * Hanya membaca maksimal 40 baris pertama tiap sheet (cepat, di browser).
 */
export type UploadKind = "pesanan" | "income";
export type DetectResult = { kind: UploadKind | null; message: string };

export const UPLOAD_KIND_LABEL: Record<UploadKind, string> = {
  pesanan: "Laporan Pesanan",
  income: "Income Report",
};

const SCAN_ROWS = 40;
const norm = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const ORDER_SN = ["no. pesanan", "no pesanan", "nomor pesanan", "order id", "order sn"];
const ORDER_STATUS = ["status pesanan", "order status"];
const ORDER_CREATED = ["waktu pesanan dibuat", "order creation date", "tanggal pesanan"];
const INCOME_AMOUNT = ["jumlah", "amount"];
const INCOME_MARKERS = ["saldo akhir", "tipe transaksi", "tanggal transaksi", "jenis transaksi"];

const hasAny = (cells: string[], list: string[]) => cells.some((c) => list.includes(c));

export function detectFromSheets(sheets: { name: string; rows: unknown[][] }[]): DetectResult {
  const nonEmpty = sheets.filter((s) => s.rows.some((r) => (r ?? []).some((c) => norm(c) !== "")));
  if (nonEmpty.length === 0) return { kind: null, message: "File kosong: tidak ada baris data." };

  for (const s of nonEmpty) {
    for (const row of s.rows.slice(0, SCAN_ROWS)) {
      const cells = (row ?? []).map(norm);
      if (hasAny(cells, ORDER_SN) && hasAny(cells, ORDER_STATUS) && hasAny(cells, ORDER_CREATED)) {
        return { kind: "pesanan", message: `Terdeteksi: ${UPLOAD_KIND_LABEL.pesanan}` };
      }
    }
  }
  for (const s of nonEmpty) {
    if (norm(s.name) === "transaction report") return { kind: "income", message: `Terdeteksi: ${UPLOAD_KIND_LABEL.income}` };
    for (const row of s.rows.slice(0, SCAN_ROWS)) {
      const cells = (row ?? []).map(norm);
      if (hasAny(cells, INCOME_AMOUNT) && hasAny(cells, INCOME_MARKERS)) {
        return { kind: "income", message: `Terdeteksi: ${UPLOAD_KIND_LABEL.income}` };
      }
    }
  }
  return {
    kind: null,
    message:
      'Format tidak dikenali. Laporan Pesanan harus punya kolom "No. Pesanan", "Status Pesanan", "Waktu Pesanan Dibuat"; ' +
      'Income Report harus punya kolom "Jumlah" dan "Saldo Akhir"/"Tipe Transaksi". File ini tidak diproses.',
  };
}

/** Baca file (xlsx/xls/csv) lalu deteksi. File rusak/tidak terbaca -> kind null. */
export function detectFromBuffer(buf: ArrayBuffer | Uint8Array): DetectResult {
  try {
    const wb = XLSX.read(buf, { type: "array", sheetRows: SCAN_ROWS });
    const sheets = wb.SheetNames.map((name) => ({
      name,
      rows: XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: "" }),
    }));
    return detectFromSheets(sheets);
  } catch {
    return { kind: null, message: "File tidak bisa dibaca (bukan .xlsx/.xls/.csv yang valid). File ini tidak diproses." };
  }
}

// ---------------------------------------------------------------------------
// T-013 batch 25: tanggal-tanggal di file untuk menebak "laporan bulan apa" (hanya saran di form,
// admin boleh mengubah; tidak dipakai hitungan). Pesanan: "Waktu Pesanan Dibuat"; uang: "Tanggal Transaksi".
// ---------------------------------------------------------------------------
const DATE_HEADERS: Record<UploadKind, string[]> = {
  pesanan: ORDER_CREATED,
  income: ["tanggal transaksi", "waktu transaksi", "tanggal", "waktu dana dilepaskan", "tanggal dana dilepaskan"],
};
const YMD_HM = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;
const DMY_HM = /^(\d{2})[/-](\d{2})[/-](\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;

/** Teks tanggal Shopee dibaca sebagai jam dinding WIB; Date (dari xlsx) dipakai apa adanya. */
export function toDateWib(v: unknown): Date | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === "number") {
    const c = XLSX.SSF.parse_date_code(v);
    return c ? new Date(Date.UTC(c.y, c.m - 1, c.d, (c.H || 0) - 7, c.M || 0, c.S || 0)) : null;
  }
  const s = String(v ?? "").trim();
  let m = YMD_HM.exec(s);
  let y: string, mo: string, d: string;
  if (m) [y, mo, d] = [m[1], m[2], m[3]];
  else if ((m = DMY_HM.exec(s))) [d, mo, y] = [m[1], m[2], m[3]];
  else return null;
  const t = new Date(`${y}-${mo}-${d}T${m[4] ?? "12"}:${m[5] ?? "00"}:${m[6] ?? "00"}+07:00`);
  return Number.isNaN(t.getTime()) ? null : t;
}

/** Ambil semua tanggal di kolom tanggal (header dicari di 40 baris pertama tiap sheet). */
export function periodDatesFromSheets(sheets: { name: string; rows: unknown[][] }[], kind: UploadKind): Date[] {
  for (const s of sheets) {
    for (let i = 0; i < Math.min(s.rows.length, SCAN_ROWS); i++) {
      const cells = (s.rows[i] ?? []).map(norm);
      const col = cells.findIndex((c) => DATE_HEADERS[kind].includes(c));
      if (col < 0) continue;
      const out: Date[] = [];
      for (const r of s.rows.slice(i + 1)) {
        const d = toDateWib((r ?? [])[col]);
        if (d) out.push(d);
      }
      if (out.length) return out;
    }
  }
  return [];
}

/** Baca file lengkap lalu ambil tanggal-tanggalnya. File rusak -> []. */
export function periodDatesFromBuffer(buf: ArrayBuffer | Uint8Array, kind: UploadKind): Date[] {
  try {
    const wb = XLSX.read(buf, { type: "array", cellDates: true });
    const sheets = wb.SheetNames.map((name) => ({
      name,
      rows: XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: "" }),
    }));
    return periodDatesFromSheets(sheets, kind);
  } catch {
    return [];
  }
}
