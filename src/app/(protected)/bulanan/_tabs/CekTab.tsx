"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Icon } from "@/components/icons";
import { filterQuery } from "@/components/navConfig";
import { formatDate, formatNumber, formatRupiah } from "@/lib/format";
import type { CekItem, CekResult, CekRow, CekStatus } from "@/lib/cekKecocokan";

// T-013 batch 27: Bulanan > Cek Kecocokan. Hanya membaca GET /api/cek-kecocokan (filter Periode + Toko TopBar).
const TONE: Record<CekStatus, { box: string; text: string; icon: string; label: string }> = {
  ok: { box: "border-success-bg bg-success-bg", text: "text-success-text", icon: "check", label: "Cocok" },
  warn: { box: "border-amber-200 bg-amber-50", text: "text-amber-700", icon: "bell", label: "Perlu dicek" },
  bad: { box: "border-danger-bg bg-danger-bg", text: "text-danger-text", icon: "x", label: "Tidak cocok" },
};
// Pemeriksaan yang nilainya jumlah baris/kelompok, bukan Rupiah.
const NO_RP = new Set(["dobel", "jumlah", "kelengkapan"]);

const csvCell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** Tanggal kalender WIB (UTC+7) dari ISO. */
const wibDay = (iso: string) => new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(0, 10);
/** CSV daftar satu pemeriksaan (baris yang ditampilkan, maks 50). */
export function cekRowsToCsv(rows: CekRow[]): string {
  const head = ["No. Pesanan", "Toko", "Produk/SKU", "Status", "Nilai", "Tanggal", "Umur (hari)"];
  const body = rows.map((r) =>
    [r.orderSn ?? "", r.store, r.product, r.status, r.amount, r.date ? wibDay(r.date) : "", r.ageDays ?? ""].map(csvCell).join(",")
  );
  return [head.join(","), ...body].join("\n");
}

function downloadCsv(name: string, rows: CekRow[]) {
  const blob = new Blob(["﻿" + cekRowsToCsv(rows)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `cek-kecocokan-${name}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function CekBanner({ result }: { result: CekResult }) {
  const t = TONE[result.summary.status];
  return (
    <div className={`flex items-center gap-2 rounded-2xl border px-4 py-3 text-sm font-semibold ${t.box} ${t.text}`} role="status">
      <Icon name={t.icon} size={18} />
      {result.summary.problems === 0 ? "Semua pemeriksaan cocok" : `${result.summary.problems} hal perlu dicek`}
    </div>
  );
}

export function CekCard({ item, open, onToggle }: { item: CekItem; open: boolean; onToggle: () => void }) {
  const t = TONE[item.status];
  const rp = item.amount != null && !NO_RP.has(item.key);
  return (
    <div className="glass min-w-0 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold ${t.box} ${t.text}`}>
            <Icon name={t.icon} size={14} />
            {t.label}
          </span>
          <h3 className="mt-2 text-sm font-semibold text-ink">{item.title}</h3>
        </div>
        <div className="text-right">
          <div className="text-lg font-bold text-ink">{formatNumber(item.count)}</div>
          {rp && <div className="text-xs text-muted">{formatRupiah(item.amount as number)}</div>}
        </div>
      </div>
      <p className="mt-2 break-words text-xs text-muted">{item.note}</p>
      {item.detail?.selisih != null && item.detail.selisih !== 0 && (
        <p className="mt-1 text-xs font-semibold text-danger-text">Selisih {formatRupiah(item.detail.selisih)}</p>
      )}
      {item.totalRows > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={onToggle} className="rounded-full border border-black/10 px-3 py-1 text-xs font-semibold text-ink hover:bg-black/5">
            {open ? "Tutup daftar" : "Lihat daftar"}
          </button>
          {open && (
            <button
              type="button"
              onClick={() => downloadCsv(item.key, item.rows)}
              className="inline-flex items-center gap-1 rounded-full border border-black/10 px-3 py-1 text-xs font-semibold text-ink hover:bg-black/5"
            >
              <Icon name="download" size={14} /> CSV
            </button>
          )}
        </div>
      )}
      {open && item.totalRows > 0 && (
        <div className="mt-3 max-h-80 overflow-auto rounded-xl border border-black/5">
          <table className="w-full min-w-[560px] text-left text-xs">
            <thead className="sticky top-0 bg-white/90 text-muted">
              <tr>
                <th className="px-2 py-1.5">No. Pesanan</th>
                <th className="px-2 py-1.5">Produk/SKU</th>
                <th className="px-2 py-1.5">Status</th>
                <th className="px-2 py-1.5 text-right">Nilai</th>
                <th className="px-2 py-1.5">Tanggal</th>
              </tr>
            </thead>
            <tbody>
              {item.rows.map((r, i) => (
                <tr key={i} className="border-t border-black/5">
                  <td className="px-2 py-1.5 font-mono">{r.orderSn ?? "-"}</td>
                  <td className="max-w-[220px] truncate px-2 py-1.5" title={r.product}>
                    {r.store !== "-" ? `${r.store} · ` : ""}
                    {r.product}
                  </td>
                  <td className="px-2 py-1.5">{r.status}</td>
                  <td className="px-2 py-1.5 text-right">{NO_RP.has(item.key) ? formatNumber(r.amount) : formatRupiah(r.amount)}</td>
                  <td className="whitespace-nowrap px-2 py-1.5">
                    {r.date ? formatDate(r.date) : "-"}
                    {r.ageDays != null ? ` (${r.ageDays} hari)` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {item.totalRows > item.rows.length && (
            <p className="px-2 py-1.5 text-xs text-muted">
              Menampilkan {formatNumber(item.rows.length)} dari {formatNumber(item.totalRows)} baris.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function CekView({ result }: { result: CekResult }) {
  const [open, setOpen] = useState<string | null>(null);
  if (result.empty) return <div className="glass p-6 text-center text-sm text-muted">Belum ada data di periode ini.</div>;
  return (
    <div className="space-y-4">
      <CekBanner result={result} />
      <div className="grid gap-4 lg:grid-cols-2">
        {result.checks.map((c) => (
          <CekCard key={c.key} item={c} open={open === c.key} onToggle={() => setOpen(open === c.key ? null : c.key)} />
        ))}
      </div>
    </div>
  );
}

export default function CekTab() {
  const searchParams = useSearchParams();
  const qs = filterQuery(searchParams).toString();
  const [result, setResult] = useState<CekResult | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    setResult(null);
    setError("");
    fetch(`/api/cek-kecocokan?${qs}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!alive) return;
        if (!r.ok) setError(d.error ?? "Gagal memuat pemeriksaan.");
        else setResult(d);
      })
      .catch(() => alive && setError("Gagal memuat pemeriksaan."));
    return () => {
      alive = false;
    };
  }, [qs]);

  return (
    <div className="space-y-4">
      <h2 className="text-xl font-bold text-ink">Cek Kecocokan</h2>
      {error ? (
        <div className="glass p-4 text-sm text-danger-text">{error}</div>
      ) : result ? (
        <CekView result={result} />
      ) : (
        <div className="glass p-6 text-center text-sm text-muted">Memeriksa data...</div>
      )}
    </div>
  );
}
