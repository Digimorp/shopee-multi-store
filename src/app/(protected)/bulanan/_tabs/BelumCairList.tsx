"use client";

import DataTable from "@/components/DataTable";
import SummaryCard from "@/components/SummaryCard";
import { formatDate, formatNumber, formatRupiah } from "@/lib/format";
import { BELUM_CAIR_ESTIMASI_NOTE, belumCairRows, type BelumCairLike } from "@/lib/onProses";

/**
 * T-013 batch 29: sub-tab Uang Cair "Selesai, belum cair" (pengganti "Uang Mengambang (Pending)").
 * Data = fungsi bersama belumCairRows() atas hasil reconcile() periode + toko terpilih (sudah dimuat tab).
 */
export default function BelumCairList({
  items,
  loading,
  now,
}: {
  items: (BelumCairLike & { productName: string })[];
  loading: boolean;
  now?: Date;
}) {
  const rows = belumCairRows(items, now);
  const total = rows.reduce((s, r) => s + r.estimasi, 0);
  return (
    <>
      <div className="mb-4 grid gap-4 sm:grid-cols-2">
        <SummaryCard label="Selesai, belum cair" value={`${formatNumber(rows.length)} pesanan`} />
        <SummaryCard label={`Total estimasi — ${BELUM_CAIR_ESTIMASI_NOTE}`} value={formatRupiah(total)} />
      </div>
      <p className="mb-3 text-xs text-muted">
        Pesanan Selesai (termasuk status lama &quot;Belum Cair&quot;) yang belum punya baris di file Uang Cair. Hanya
        periode terpilih. Semua periode ada di menu On Proses.
      </p>
      <DataTable
        rowKey={(r: any) => `${r.storeCode}|${r.orderSn}`}
        rows={rows}
        emptyText={loading ? "Memuat…" : "Tidak ada pesanan Selesai yang belum cair."}
        columns={[
          { header: "No. Pesanan", render: (r) => <span className="font-mono">{r.orderSn}</span> },
          { header: "Toko", render: (r) => r.storeCode },
          { header: "Produk", render: (r) => <span className="cell-wrap">{r.productName}</span> },
          { header: "Estimasi", render: (r) => formatRupiah(r.estimasi) },
          { header: "Umur (hari)", render: (r) => formatNumber(r.ageDays) },
          { header: "Tanggal Pesanan", render: (r) => (r.orderCreatedAt ? formatDate(r.orderCreatedAt) : "-") },
        ]}
      />
    </>
  );
}
