import { entryDate, type UangCairEntry, type UangCairRincian } from "@/lib/uangCairPeriode";
import { ageDays } from "@/lib/onProses";
import { lineKey, variationFromRawRow } from "@/lib/uploadUpsert";

/**
 * T-013 batch 27: tab Bulanan > "Cek Kecocokan". HANYA MEMBACA dan memeriksa; tidak ada rumus baru
 * untuk Omzet / Uang Cair / Profit. File ini MURNI (tanpa Prisma) -- data diambil di cekKecocokanDb.ts.
 * Pemeriksaan yang memakai fungsi lama:
 *  1 Uang Cair     -> getUangCairPeriode / summarizeUangCair (sama dengan tab Uang Cair)
 *  2 Belum cair    -> reconcile() + belumCairItems (fungsi bersama batch 29 = On Proses "Selesai, belum cair"), ageDays
 *  3/4 (b)/(c)     -> aturan rincian (a)/(b)/(c) di uangCairPeriode.ts (entryDate, amount > 0, type ORDER)
 *  6 Baris dobel   -> lineKey + variationFromRawRow (identitas baris yang sama dengan upload idempoten)
 */
export const STALE_DAYS = 45; // Selesai belum ada uangnya lebih lama dari ini -> Merah
export const LIST_LIMIT = 50; // baris daftar per pemeriksaan (total sebenarnya tetap dikirim)
/** T-013 batch 29: peringatan lonceng -- pesanan Selesai belum cair > STALE_DAYS (dipakai /api/alerts). */
export function staleBelumCairAlert(stale: { count: number; estimasi: number }): { level: "warning"; title: string; detail: string } | null {
  if (stale.count <= 0) return null;
  return {
    level: "warning",
    title: `${stale.count.toLocaleString("id-ID")} pesanan Selesai lebih dari ${STALE_DAYS} hari belum ada uangnya`,
    detail: `Estimasi Rp ${Math.round(stale.estimasi).toLocaleString("id-ID")}, belum masuk Uang Cair. Cek di tab Bulanan > Cek Kecocokan.`,
  };
}

export type CekStatus = "ok" | "warn" | "bad";
export type CekRow = {
  orderSn: string | null;
  store: string;
  product: string;
  status: string;
  amount: number;
  date: string | null;
  ageDays?: number;
};
export type CekItem = {
  key: string;
  title: string;
  status: CekStatus;
  count: number;
  amount: number | null;
  note: string;
  rows: CekRow[];
  totalRows: number;
  detail?: Record<string, number>;
};
export type CekResult = {
  empty: boolean;
  summary: { status: CekStatus; problems: number };
  checks: CekItem[];
};

export type CekOrder = {
  storeId: string;
  storeCode: string;
  orderSn: string;
  sku: string;
  productName: string;
  rawRow: string | null;
  status: string;
  qty: number;
  grossOmzet: number;
  hppSnapshot: number;
  orderCreatedAt: Date;
};
export type CekEntry = UangCairEntry & { storeCode: string; description?: string | null; adjustmentKind?: string | null };
export type CekBelumCair = {
  orderSn: string;
  storeCode: string;
  productName: string;
  status: string;
  omzet: number;
  orderCreatedAt: Date;
  completedAt: Date | null;
};
export type CekLabel = { storeId: string; kind: string; source: "pesanan" | "uang" };

export type CekInput = {
  from: Date;
  to: Date;
  now: Date;
  /** pesanan aktif toko terpilih (boleh lebih luas; disaring ke periode di sini) */
  orders: CekOrder[];
  /** baris uang aktif toko terpilih (boleh lebih luas; disaring ke periode di sini) */
  entries: CekEntry[];
  /** hasil getUangCairPeriode (fungsi tab Uang Cair) untuk periode + toko yang sama */
  uangCair: UangCairRincian;
  /** No. Pesanan yang ADA di database (toko terpilih, semua periode, tidak dihapus) -> status barisnya */
  orderStatusBySn: Map<string, string[]>;
  /** On Proses kelompok "Selesai, belum cair" (semua periode) */
  belumCair: CekBelumCair[];
  /** hitungan DB untuk pemeriksaan 7: total dan per status (periode + toko) */
  orderCounts: { total: { rows: number; qty: number }; byStatus: { status: string; rows: number; qty: number }[] };
  /** label upload untuk periode terpilih + jumlah upload tanpa label */
  labels: CekLabel[];
  unlabeledUploads: number;
  /** toko dalam cakupan (untuk kelengkapan per toko) */
  stores: { id: string; code: string }[];
};

const STATUS_TEXT: Record<string, string> = {
  SELESAI: "Selesai",
  PENDING_SETTLEMENT: "Pending",
  TRANSIT: "Transit/On Proses",
  RETUR: "Retur",
  CANCEL: "Batal",
};
export const statusText = (s: string) => STATUS_TEXT[s] ?? s;
const RANK: Record<string, number> = { SELESAI: 5, PENDING_SETTLEMENT: 4, TRANSIT: 3, RETUR: 2, CANCEL: 1 };
/** Status wakil satu No. Pesanan multi-baris (urutan sama dengan reconcile()). */
export const representativeStatus = (list: string[]) =>
  list.reduce((best, s) => ((RANK[s] ?? 0) > (RANK[best] ?? 0) ? s : best), list[0] ?? "");

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
const round2 = (n: number) => Math.round(n * 100) / 100;
const n = (x: number) => x.toLocaleString("id-ID");

function item(
  key: string,
  title: string,
  status: CekStatus,
  note: string,
  rows: CekRow[],
  amount: number | null,
  count = rows.length
): CekItem {
  return { key, title, status, count, amount, note, rows: rows.slice(0, LIST_LIMIT), totalRows: rows.length };
}

export function buildCekKecocokan(inp: CekInput): CekResult {
  const inRange = (d: Date) => d >= inp.from && d <= inp.to;
  const orders = inp.orders.filter((o) => inRange(o.orderCreatedAt));
  const entries = inp.entries.filter((e) => inRange(entryDate(e)));
  const positive = entries.filter((e) => e.amount > 0);
  const checks: CekItem[] = [];

  // 1. Uang Cair cocok: total fungsi tab Uang Cair = (a)+(b)+(c) = jumlah baris uang masuk periode ini.
  {
    const u = inp.uangCair;
    const parts = u.pesananPeriodeIni + u.pesananLain + u.penyesuaian;
    const rawSum = sum(positive.map((e) => e.amount));
    const diff = round2(Math.max(Math.abs(u.total - parts), Math.abs(u.total - rawSum)));
    const c = item(
      "uang-cair",
      "Uang Cair cocok",
      diff === 0 ? "ok" : "bad",
      diff === 0
        ? "Total Uang Cair sama dengan (a) pesanan periode ini + (b) pesanan lain/belum diupload + (c) penyesuaian, dan sama dengan jumlah baris uang masuk."
        : "Total Uang Cair tidak sama dengan rinciannya atau dengan jumlah baris uang masuk. Lihat selisih.",
      [],
      u.total,
      positive.length
    );
    c.detail = { pesananPeriodeIni: u.pesananPeriodeIni, pesananLain: u.pesananLain, penyesuaian: u.penyesuaian, jumlahBaris: rawSum, selisih: diff };
    checks.push(c);
  }

  // 2. Pesanan Selesai belum ada uangnya (On Proses "Selesai, belum cair", semua periode).
  {
    const rows = inp.belumCair
      .map((b) => ({
        orderSn: b.orderSn,
        store: b.storeCode,
        product: b.productName,
        status: statusText(b.status),
        amount: b.omzet,
        date: iso(b.completedAt ?? b.orderCreatedAt),
        ageDays: ageDays(b.completedAt ?? b.orderCreatedAt, inp.now),
      }))
      .sort((a, b) => b.ageDays - a.ageDays || a.orderSn.localeCompare(b.orderSn));
    const stale = rows.filter((r) => r.ageDays > STALE_DAYS).length;
    checks.push(
      item(
        "belum-cair",
        "Pesanan Selesai belum ada uangnya",
        stale > 0 ? "bad" : rows.length > 0 ? "warn" : "ok",
        rows.length === 0
          ? "Semua pesanan Selesai sudah punya baris uang."
          : (stale > 0
              ? `${n(stale)} pesanan sudah lebih dari ${STALE_DAYS} hari sejak Selesai: kemungkinan file uang belum diupload atau ada masalah. `
              : "") + "Nilai = perkiraan Omzet, semua periode (sama dengan On Proses).",
        rows,
        sum(rows.map((r) => r.amount))
      )
    );
  }

  // 3. Uang masuk tanpa pesanan di sistem (bagian dari rincian (b)).
  {
    const rows = positive
      .filter((e) => e.type === "ORDER" && e.orderSn && !inp.orderStatusBySn.has(e.orderSn))
      .map((e) => ({ orderSn: e.orderSn, store: e.storeCode, product: "-", status: "Tidak ada di data pesanan", amount: e.amount, date: iso(entryDate(e)) }));
    checks.push(
      item(
        "tanpa-pesanan",
        "Uang masuk tanpa pesanan di sistem",
        rows.length ? "warn" : "ok",
        rows.length
          ? "No. Pesanan ini ada di file uang tapi tidak ada di data pesanan: kemungkinan file pesanan periode lama belum diupload."
          : "Semua uang masuk pesanan punya pesanan di sistem.",
        rows,
        sum(rows.map((r) => r.amount))
      )
    );
  }

  // 4. Penyesuaian tanpa pesanan (rincian (c)) -- informasi.
  {
    const rows = positive
      .filter((e) => !(e.type === "ORDER" && e.orderSn))
      .map((e) => ({ orderSn: null, store: e.storeCode, product: e.adjustmentKind || e.description || "Penyesuaian", status: "Penyesuaian", amount: e.amount, date: iso(entryDate(e)) }));
    checks.push(
      item(
        "penyesuaian",
        "Penyesuaian tanpa pesanan",
        rows.length ? "warn" : "ok",
        rows.length
          ? "Informasi: uang dari Shopee yang bukan untuk pesanan tertentu (kompensasi, penyesuaian). Sudah ikut Uang Cair bagian (c)."
          : "Tidak ada penyesuaian di periode ini.",
        rows,
        sum(rows.map((r) => r.amount))
      )
    );
  }

  // 5. Uang masuk untuk pesanan Batal/Retur.
  {
    const rows = positive
      .filter((e) => e.type === "ORDER" && e.orderSn && inp.orderStatusBySn.has(e.orderSn))
      .map((e) => ({ e, st: representativeStatus(inp.orderStatusBySn.get(e.orderSn as string) as string[]) }))
      .filter((x) => x.st === "CANCEL" || x.st === "RETUR")
      .map(({ e, st }) => ({ orderSn: e.orderSn, store: e.storeCode, product: "-", status: statusText(st), amount: e.amount, date: iso(entryDate(e)) }));
    checks.push(
      item(
        "batal-retur",
        "Uang masuk untuk pesanan Batal/Retur",
        rows.length ? "warn" : "ok",
        rows.length
          ? "Pesanan ini berstatus Batal/Retur tapi ada uang masuk: cek apakah status pesanan sudah terbaru atau uangnya refund sebagian."
          : "Tidak ada uang masuk untuk pesanan Batal/Retur.",
        rows,
        sum(rows.map((r) => r.amount))
      )
    );
  }

  // 6. Baris pesanan dobel (toko + No. Pesanan + kunci produk, identitas yang sama dengan upload).
  {
    const groups = new Map<string, CekOrder[]>();
    for (const o of orders) {
      const k = `${o.storeId}|${o.orderSn}|${lineKey(o.sku, o.productName, variationFromRawRow(o.rawRow))}`;
      const g = groups.get(k);
      if (g) g.push(o);
      else groups.set(k, [o]);
    }
    const dup = [...groups.values()].filter((g) => g.length > 1);
    const rows = dup.flatMap((g) =>
      g.map((o) => ({ orderSn: o.orderSn, store: o.storeCode, product: o.sku || o.productName, status: statusText(o.status), amount: o.grossOmzet, date: iso(o.orderCreatedAt) }))
    );
    checks.push(
      item(
        "dobel",
        "Baris pesanan dobel",
        dup.length ? "bad" : "ok",
        dup.length
          ? `${n(dup.length)} kelompok (toko + No. Pesanan + produk) punya lebih dari satu baris: omzet bisa terhitung dua kali.`
          : "Tidak ada baris pesanan dobel (dicek aplikasi; database tidak punya index unik untuk ini).",
        rows,
        null,
        dup.length
      )
    );
  }

  // 7. Selisih jumlah pesanan: total = jumlah per status (baris dan qty), dari hitungan database.
  {
    const c = inp.orderCounts;
    const rowsSum = sum(c.byStatus.map((s) => s.rows));
    const qtySum = sum(c.byStatus.map((s) => s.qty));
    const ok = rowsSum === c.total.rows && qtySum === c.total.qty;
    const rows = c.byStatus.map((s) => ({
      orderSn: null,
      store: "-",
      product: `${n(s.rows)} baris, ${n(s.qty)} unit`,
      status: statusText(s.status),
      amount: s.rows,
      date: null,
    }));
    const it = item(
      "jumlah",
      "Jumlah pesanan per status",
      ok ? "ok" : "bad",
      ok
        ? `${n(c.total.rows)} baris (${n(c.total.qty)} unit) = jumlah Selesai + Batal + Retur + Transit + Pending.`
        : `Total ${n(c.total.rows)} baris / ${n(c.total.qty)} unit, tapi jumlah per status ${n(rowsSum)} baris / ${n(qtySum)} unit.`,
      rows,
      null,
      c.total.rows
    );
    it.detail = { totalBaris: c.total.rows, totalQty: c.total.qty, perStatusBaris: rowsSum, perStatusQty: qtySum };
    checks.push(it);
  }

  // 8. Pesanan Selesai tanpa HPP (hppSnapshot 0 = produk tidak ketemu di Master Produk toko itu atau HPP kosong).
  const selesai = orders.filter((o) => o.status === "SELESAI");
  {
    const rows = selesai
      .filter((o) => !(o.hppSnapshot > 0))
      .map((o) => ({ orderSn: o.orderSn, store: o.storeCode, product: o.sku || o.productName, status: "Selesai", amount: o.grossOmzet, date: iso(o.orderCreatedAt) }));
    checks.push(
      item(
        "tanpa-hpp",
        "Pesanan Selesai tanpa HPP",
        rows.length ? "warn" : "ok",
        rows.length
          ? "Produk tidak ketemu di Master Produk toko itu atau HPP-nya 0: profit belum akurat untuk baris ini. Nilai = perkiraan Omzet."
          : "Semua pesanan Selesai punya HPP.",
        rows,
        sum(rows.map((r) => r.amount))
      )
    );
  }

  // 9. Omzet aneh: Selesai dengan omzet <= 0.
  {
    const rows = selesai
      .filter((o) => !(o.grossOmzet > 0))
      .map((o) => ({ orderSn: o.orderSn, store: o.storeCode, product: o.sku || o.productName, status: "Selesai", amount: o.grossOmzet, date: iso(o.orderCreatedAt) }));
    checks.push(
      item(
        "omzet",
        "Omzet aneh (Selesai, omzet 0 atau minus)",
        rows.length ? "warn" : "ok",
        rows.length ? "Pesanan Selesai seharusnya punya omzet di atas 0: cek file pesanan." : "Semua pesanan Selesai punya omzet di atas 0.",
        rows,
        sum(rows.map((r) => r.amount))
      )
    );
  }

  // 10. Kelengkapan file berlabel (Utama) untuk periode terpilih, per toko.
  {
    const rows: CekRow[] = [];
    for (const s of inp.stores) {
      const utama = inp.labels.filter((l) => l.storeId === s.id && l.kind === "UTAMA");
      if (utama.length === 0) continue;
      if (!utama.some((l) => l.source === "pesanan"))
        rows.push({ orderSn: null, store: s.code, product: "File Pesanan Utama", status: "belum ada", amount: 0, date: null });
      if (!utama.some((l) => l.source === "uang"))
        rows.push({ orderSn: null, store: s.code, product: "File Uang Cair Utama", status: "belum ada", amount: 0, date: null });
    }
    const anyUtama = inp.labels.some((l) => l.kind === "UTAMA");
    const unl = inp.unlabeledUploads > 0 ? ` ${n(inp.unlabeledUploads)} upload belum berlabel (tidak dihitung).` : "";
    checks.push(
      item(
        "kelengkapan",
        "Kelengkapan file berlabel",
        rows.length ? "warn" : "ok",
        (rows.length
          ? "Periode ini sudah berlabel Utama, tapi ada jenis file Utama yang belum diupload."
          : anyUtama
            ? "Pesanan Utama dan Uang Cair Utama sudah ada."
            : "Belum ada upload berlabel Utama untuk periode ini.") + unl,
        rows,
        null
      )
    );
  }

  const problems = checks.filter((c) => c.status !== "ok").length;
  return {
    empty: orders.length === 0 && entries.length === 0 && inp.orderCounts.total.rows === 0,
    summary: { status: checks.some((c) => c.status === "bad") ? "bad" : problems ? "warn" : "ok", problems },
    checks,
  };
}
