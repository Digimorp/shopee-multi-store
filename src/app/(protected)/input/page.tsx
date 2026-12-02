"use client";

import { emitAppEvent, PERIODS_CHANGED } from "@/lib/appEvents";
import { useEffect, useState } from "react";
import PageHeader from "@/components/PageHeader";
import UploadForm from "@/components/UploadForm";
import DataTable from "@/components/DataTable";
import ConfirmDialog from "@/components/ConfirmDialog";
import { formatDate } from "@/lib/format";
import UploadCompleteness from "@/components/UploadCompleteness";
import { mergeUploadHistory, uploadCompleteness, type HistoryRow } from "@/lib/uploadHistory";
import { UPLOAD_LABEL_TEXT, periodKeyLabel } from "@/lib/uploadLabel";
import type { StoreOption } from "@/types";

export default function InputPage() {
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [incomeImports, setIncomeImports] = useState<any[]>([]);
  const [deleting, setDeleting] = useState<any | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [needsReason, setNeedsReason] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  function loadLogs() {
    fetch("/api/uploads")
      .then((r) => r.json())
      .then((d) => setLogs(d.logs ?? []));
    fetch("/api/income/imports")
      .then((r) => r.json())
      .then((d) => setIncomeImports(d.imports ?? []));
  }

  useEffect(() => {
    fetch("/api/stores").then((r) => r.json()).then((d) => setStores(d.stores ?? []));
    loadLogs();
  }, []);

  const history = mergeUploadHistory(logs, incomeImports);
  const completeness = uploadCompleteness(history);

  async function confirmDeleteImport(reason?: string) {
    if (!deleting) return;
    setDeleteBusy(true);
    setDeleteError("");
    const res = await fetch(`/api/income/imports/${deleting.id}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    });
    setDeleteBusy(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setDeleteError(d.error ?? "Gagal menghapus import.");
      if (d.inUse) setNeedsReason(true);
      return;
    }
    setDeleting(null);
    setNeedsReason(false);
    loadLogs();
    emitAppEvent(PERIODS_CHANGED); // batch 28 A: daftar periode TopBar ikut segar
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Upload Data" sub="Unggah file pesanan atau Income Report. Jenis file dideteksi otomatis." />

      {/* T-013 batch 15 (bagian A): satu form, satu tombol; jenis file dideteksi otomatis. */}
      <UploadForm stores={stores} onDone={loadLogs} />

      {/* T-013 batch 25 C: SATU Riwayat Upload (Laporan Pesanan + Income Report), terbaru di atas. */}
      <div>
        <h2 className="mb-2 text-sm font-semibold text-ink">Riwayat Upload</h2>
        <UploadCompleteness rows={completeness} showStore={new Set(completeness.map((c) => c.storeId)).size > 1} />
        <DataTable
          rowKey={(r: HistoryRow) => r.id}
          rows={history}
          emptyText="Belum ada file yang diunggah."
          columns={[
            { header: "Tanggal", render: (r) => formatDate(r.createdAt) },
            { header: "Toko", render: (r) => r.store },
            {
              header: "Jenis",
              render: (r) =>
                r.kind ? (
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                      r.kind === "UTAMA" ? "bg-accent-soft text-accent-text" : "bg-amber-50 text-amber-700"
                    }`}
                  >
                    {UPLOAD_LABEL_TEXT[r.kind]}
                  </span>
                ) : (
                  "-"
                ),
            },
            { header: "Periode", render: (r) => periodKeyLabel(r.periodKey) },
            { header: "Isi", render: (r) => (r.source === "pesanan" ? "Pesanan" : "Uang Cair") },
            {
              header: "Nama File",
              className: "max-w-[14rem] truncate",
              render: (r) => <span title={r.fileName}>{r.fileName}</span>,
            },
            { header: "Baris", render: (r) => r.rowsText },
            { header: "Admin", render: (r) => r.admin },
            {
              header: "Aksi",
              render: (r) =>
                r.source !== "uang" ? (
                  <span className="text-muted">—</span>
                ) : r.isDeleted ? (
                  <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs text-danger-text">dihapus</span>
                ) : (
                  <button
                    onClick={() => {
                      setDeleting(r.importRef);
                      setDeleteError("");
                      setNeedsReason(false);
                    }}
                    className="btn-chip btn-chip-danger"
                  >
                    Hapus
                  </button>
                ),
            },
          ]}
        />
      </div>

      {deleting && (
        <ConfirmDialog
          title={`Hapus import "${deleting.fileName}"?`}
          message="Aksi ini bisa dibatalkan lewat log admin (import tidak dihapus permanen dari database, hanya disembunyikan dan tidak lagi dipakai Rekonsiliasi)."
          strongWarning={deleteError || undefined}
          requireReason={needsReason}
          busy={deleteBusy}
          onConfirm={confirmDeleteImport}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  );
}
