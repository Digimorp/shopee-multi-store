"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from "recharts";
import DataTable from "@/components/DataTable";
import ChartTooltip from "@/components/dashboard/ChartTooltip";
import ExportButtons from "@/components/ExportButtons";
import LeaderboardToko from "@/components/LeaderboardToko";
import TanpaHppNote, { sumTanpaHpp } from "@/components/TanpaHppNote";
import { formatAxisShort, formatRupiah, formatNumber } from "@/lib/format";
import { formatRupiahOrDash, shownProfitHpp, shownProfitAgen } from "@/lib/hppDisplay";

export default function PerformaTokoPage() {
  const searchParams = useSearchParams();
  const qs = searchParams.toString();
  const [rows, setRows] = useState<any[]>([]);

  useEffect(() => {
    fetch(`/api/reports/store-performance?${qs}`)
      .then((r) => r.json())
      .then((d) => setRows(d.rows ?? []));
  }, [qs]);

  const chartData = rows.slice(0, 14).map((r) => ({
    toko: r.toko.split(" - ")[0],
    Omzet: Math.round(r.omzet),
    // T-013 temuan QA 2: profit tidak diketahui -> tanpa batang (null), tooltip "-".
    "Profit HPP": (() => {
      const v = shownProfitHpp(r);
      return typeof v === "string" ? null : Math.round(v);
    })(),
  }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold text-ink">Per Toko</h2>
        <ExportButtons report="performa-toko" />
      </div>
      <p className="text-sm text-muted">
        Perbandingan omzet, uang cair, dan profit per toko pada periode terpilih. Untuk melihat tren harian satu toko,
        pilih toko itu di filter atas lalu buka Dashboard.
      </p>

      <LeaderboardToko rows={rows} />

      <div className="card p-5 sm:p-6">
        <h3 className="mb-3 text-base font-bold text-ink">Omzet &amp; Profit per Toko</h3>
        {chartData.length === 0 ? (
          <div className="flex h-64 items-center justify-center text-sm text-muted">Belum ada data pada periode ini.</div>
        ) : (
          <ResponsiveContainer width="100%" height={300} debounce={150}>
            <BarChart data={chartData} barGap={4} barCategoryGap={18}>
              <CartesianGrid strokeDasharray="3 4" stroke="#667180" strokeOpacity={0.25} vertical={false} />
              <XAxis dataKey="toko" tick={{ fontSize: 13, fill: "#667180" }} tickLine={false} axisLine={false} />
              <YAxis
                tick={{ fontSize: 13, fill: "#667180" }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v) => formatAxisShort(v)}
              />
              {/* T-013 batch 18: tooltip gelap (sama dengan Dashboard), batang teal/ungu, teks legenda #667180. */}
              <Tooltip content={<ChartTooltip />} cursor={{ fill: "rgba(16,20,26,0.05)" }} />
              <Legend
                iconType="circle"
                wrapperStyle={{ fontSize: 13 }}
                formatter={(v: string) => <span style={{ color: "#667180" }}>{v}</span>}
              />
              <Bar isAnimationActive={false} dataKey="Omzet" fill="#17A398" radius={[6, 6, 0, 0]} />
              <Bar isAnimationActive={false} dataKey="Profit HPP" fill="#8B7CF6" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>

      <DataTable
        rowKey={(r: any) => r.toko}
        rows={rows}
        columns={[
          { header: "Toko", render: (r) => r.toko },
          { header: "Order", render: (r) => formatNumber(r.order) },
          { header: "Unit Keluar", render: (r) => formatNumber(r.unitKeluar) },
          { header: "Omzet Pesanan", render: (r) => formatRupiah(r.omzet) },
          // T-013 batch 13: per toko tetap berbasis pesanan periode ini (basis profit), label diperjelas.
          { header: "Uang Cair Pesanan Periode Ini", render: (r) => formatRupiah(r.uangCair) },
          // T-013 batch 29: fungsi bersama "Selesai, belum cair" (estimasi, belum masuk Uang Cair).
          {
            header: "Belum cair",
            render: (r) => (
              <span title="Estimasi, belum masuk Uang Cair">
                {formatRupiah(r.belumCair)}
                <span className="block text-xs text-muted">{formatNumber(r.belumCairCount)} pesanan</span>
              </span>
            ),
          },
          // T-013 temuan QA 2: toko yang HPP-nya seluruhnya tidak diketahui -> "-" (bukan "Rp 0").
          { header: "Profit HPP", render: (r) => formatRupiahOrDash(shownProfitHpp(r)) },
          { header: "Profit Agen", render: (r) => formatRupiahOrDash(shownProfitAgen(r)) },
        ]}
      />
      <TanpaHppNote tanpaHpp={sumTanpaHpp(rows)} />
    </div>
  );
}
