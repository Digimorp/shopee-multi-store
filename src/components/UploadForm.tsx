"use client";

import { emitAppEvent, PERIODS_CHANGED, uploadChangedPeriods } from "@/lib/appEvents";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import type { StoreOption } from "@/types";
import AiAnomalyPanel from "@/components/AiAnomalyPanel";
import HppUnknownBanner from "@/components/HppUnknownBanner";
import { Icon } from "@/components/icons";
import NoStoreNotice from "@/components/NoStoreNotice";
import { detectFromBuffer, periodDatesFromBuffer, UPLOAD_KIND_LABEL, type UploadKind } from "@/lib/detectUploadFile";
import UploadLabelPicker from "@/components/UploadLabelPicker";
import { useCutoffDay } from "@/components/StoreChips";
import { getCurrentPeriodMonth } from "@/lib/period";
import { PERIOD_OPTIONS } from "@/lib/periodPicker";
import {
  autoPeriodMonth,
  dominantPeriodMonth,
  labelFormState,
  periodMonthOptions,
  uploadFields,
  uploadLabelSummary,
  type UploadLabelKind,
} from "@/lib/uploadLabel";

/**
 * T-013 batch 15 (bagian A): SATU form upload. Toko dipilih sekali, 1-2 file sekaligus, jenis file
 * dideteksi dari strukturnya (src/lib/detectUploadFile.ts) dan bisa diganti manual. Backend TETAP dua
 * endpoint lama: Laporan Pesanan -> /api/upload, Income Report -> /api/income/import.
 * Urutan proses: pesanan dulu, lalu income. Urutan tidak mengubah hasil laporan (kedua endpoint tidak
 * saling membaca tabel; Uang Cair/rekonsiliasi dihitung saat laporan dibuka).
 */
const ENDPOINT: Record<UploadKind, string> = { pesanan: "/api/upload", income: "/api/income/import" };
const MAX_FILES = 2;

type Item = {
  file: File;
  detected: UploadKind | null;
  kind: UploadKind | null; // hasil deteksi, atau pilihan manual
  message: string;
  status: "siap" | "proses" | "berhasil" | "gagal" | "dilewati";
  resultText?: string;
  resultBad?: boolean; // kontrol total tidak cocok -> tampil merah
  dates?: Date[]; // batch 25: tanggal di file (untuk menebak periode laporan)
  labelText?: string | null; // batch 25: "Utama · 26 Sep - 25 Okt 2026" pada ringkasan hasil
  result?: any;
  error?: string;
};

// T-013 batch 12: upload pesanan idempoten -> hitungan baru / diperbarui / tidak berubah / dilewati.
// T-013 batch 23: kontrol total -- semua hitungan harus menutup jumlah baris file; kalau tidak, merah.
const MISMATCH = " TIDAK COCOK, jangan dipakai dulu, hubungi Owner.";

/** true = hitungan tidak menutup total baris file (hanya untuk respons yang punya hitungan baru). */
export const resultMismatch = (kind: UploadKind, d: any): boolean => {
  if (kind === "income") return typeof d?.fileRows === "number" && d.controlOk !== true;
  if (typeof d?.created !== "number" || typeof d?.fileRows !== "number") return false;
  return d.created + (d.updated ?? 0) + (d.unchanged ?? 0) + (d.skippedLocked ?? 0) !== d.fileRows;
};

export const pesananResultText = (d: any) => {
  if (typeof d.created !== "number")
    return (
      `Berhasil: ${d.success ?? 0} dari ${d.totalRows ?? 0} baris diproses.` +
      (d.skippedOrFailed > 0 ? ` ${d.skippedOrFailed} baris dilewati/gagal.` : "")
    );
  const kept = d.statusKept > 0 ? ` ${d.statusKept} baris membawa status lebih lama dari data tersimpan; status tidak diturunkan.` : "";
  if (typeof d.fileRows !== "number")
    return (
      `Dari ${d.totalRows ?? 0} baris: ${d.created} baru, ${d.updated ?? 0} diperbarui, ${d.unchanged ?? 0} tidak berubah, ${d.skippedLocked ?? 0} dilewati (periode terkunci).` +
      kept +
      (d.parseErrors?.length ? ` ${d.parseErrors.length} baris tidak terbaca.` : "")
    );
  const errorRows = d.errorRows ?? 0;
  const ignored = Math.max(0, (d.totalRows ?? 0) - d.fileRows - errorRows); // baris tanpa No. Pesanan
  return (
    `${d.fileRows + errorRows + ignored} baris di file: ${d.created} baru, ${d.updated ?? 0} diperbarui, ${d.unchanged ?? 0} tidak berubah, ${d.skippedLocked ?? 0} dilewati (periode terkunci), ${errorRows} gagal dibaca` +
    (ignored > 0 ? `, ${ignored} tanpa No. Pesanan (diabaikan)` : "") +
    "." +
    (resultMismatch("pesanan", d) ? MISMATCH : " Cocok.") +
    kept
  );
};

export const incomeResultText = (d: any) => {
  if (typeof d.fileRows !== "number")
    return (
      `Berhasil: ${d.orderRows} baris order + ${d.adjustmentRows} adjustment.` +
      (d.parseErrors?.length ? ` ${d.parseErrors.length} baris error.` : "")
    );
  const errorRows = d.errorRows ?? 0;
  const gagal = errorRows > 0 ? ` ${errorRows} baris gagal dibaca.` : "";
  if (d.newRows === 0 && d.controlOk === true) return `Semua ${d.fileRows} baris sudah ada. Tidak ada yang berubah.` + gagal;
  return (
    `${d.fileRows + errorRows} baris di file: ${d.newRows} baru masuk, ${d.existingRows} sudah ada (dilewati), ${errorRows} gagal dibaca.` +
    (d.controlOk === true ? " Cocok." : MISMATCH)
  );
};

const KIND_ORDER: Record<UploadKind, number> = { pesanan: 0, income: 1 };

export default function UploadForm({ stores, onDone }: { stores: StoreOption[]; onDone?: () => void }) {
  const searchParams = useSearchParams();
  const currentStoreId = searchParams.get("storeId");
  const { data: session } = useSession();
  const isOwner = (session?.user as any)?.role === "OWNER";
  // Akun nonaktif / terhapus: jangan tampilkan pesan "belum dihubungkan" (InvalidSessionGuard akan signOut).
  const sessionInvalid = (session?.user as any)?.invalid === true;

  const [storeId, setStoreId] = useState(currentStoreId && currentStoreId !== "all" ? currentStoreId : stores[0]?.id ?? "");
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  // T-013 batch 25: satu pasang pilihan (periode + jenis) untuk semua file dalam satu klik.
  const cutoff = useCutoffDay() ?? 25;
  const [labelKind, setLabelKind] = useState<UploadLabelKind | "">(""); // sengaja tanpa bawaan
  const [labelMonth, setLabelMonth] = useState("");
  const [monthTouched, setMonthTouched] = useState(false);
  const [ack, setAck] = useState(false);

  const fileInfos = items
    .filter((it) => it.kind && it.status === "siap")
    .map((it) => ({ name: it.file.name, detectedMonth: dominantPeriodMonth(it.dates ?? [], cutoff) }));
  const label = labelFormState({ kind: labelKind, month: labelMonth, files: fileInfos, ack });
  const detectedKey = fileInfos.map((f) => f.detectedMonth ?? "").join("|");
  const monthOptions = periodMonthOptions(
    getCurrentPeriodMonth(cutoff),
    PERIOD_OPTIONS,
    [...fileInfos.map((f) => f.detectedMonth), labelMonth || null]
  );

  // Periode otomatis dari isi file (admin tetap boleh mengubah; setelah diubah tidak ditimpa lagi).
  useEffect(() => {
    if (monthTouched) return;
    const auto = autoPeriodMonth(fileInfos);
    if (auto) setLabelMonth(auto);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detectedKey, monthTouched]);

  async function onPick(list: FileList | null) {
    setError(null);
    const files = Array.from(list ?? []);
    if (files.length > MAX_FILES) {
      setError(`Maksimal ${MAX_FILES} file sekaligus.`);
      setItems([]);
      setInputKey((k) => k + 1);
      return;
    }
    const next: Item[] = [];
    for (const file of files) {
      const buf = new Uint8Array(await file.arrayBuffer());
      const det = detectFromBuffer(buf);
      const dates = det.kind ? periodDatesFromBuffer(buf, det.kind) : [];
      next.push({ file, detected: det.kind, kind: det.kind, message: det.message, status: "siap", dates });
    }
    setItems(next);
    setAck(false);
  }

  const setKind = async (i: number, kind: UploadKind) => {
    setItems((prev) => prev.map((it, j) => (j === i ? { ...it, kind } : it)));
    // Jenis file diganti manual -> kolom tanggal untuk menebak periode ikut berganti.
    const file = items[i]?.file;
    if (!file) return;
    const dates = periodDatesFromBuffer(new Uint8Array(await file.arrayBuffer()), kind);
    setItems((prev) => prev.map((it, j) => (j === i && it.kind === kind ? { ...it, dates } : it)));
    setAck(false);
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!storeId) return setError("Pilih toko dulu.");
    const runnable = items.filter((it) => it.kind && it.status === "siap");
    if (runnable.length === 0) return setError(items.length ? "Tidak ada file yang bisa diproses." : "Pilih file dulu.");
    if (!labelKind || !labelMonth) return setError("Pilih periode laporan dan jenis (Utama / On Proses) dulu.");
    if (!label.ok) return setError("Periode isi file beda dengan pilihan. Klik Tetap lanjut atau ubah pilihan.");
    setLoading(true);
    setError(null);

    const order = items.map((it, i) => i).sort((a, b) => {
      const ka = items[a].kind, kb = items[b].kind;
      return (ka ? KIND_ORDER[ka] : 9) - (kb ? KIND_ORDER[kb] : 9);
    });
    const done = [...items];
    for (const i of order) {
      const it = done[i];
      if (it.status !== "siap") continue; // sudah diproses di klik sebelumnya
      if (!it.kind) {
        done[i] = { ...it, status: "dilewati" };
        continue;
      }
      done[i] = { ...it, status: "proses" };
      setItems([...done]);
      const fd = new FormData();
      fd.append("file", it.file);
      // batch 25: pasangan (jenis, periode) yang sama untuk semua file dalam satu klik.
      for (const [k, v] of uploadFields(storeId, labelKind, labelMonth, cutoff)) fd.append(k, v);
      try {
        const res = await fetch(ENDPOINT[it.kind], { method: "POST", body: fd });
        const data = await res.json().catch(() => ({}));
        done[i] = res.ok
          ? {
              ...it,
              status: "berhasil",
              result: data,
              resultText: it.kind === "pesanan" ? pesananResultText(data) : incomeResultText(data),
              resultBad: resultMismatch(it.kind, data),
              labelText: uploadLabelSummary(data.kind, data.periodKey),
            }
          : { ...it, status: "gagal", error: data.error ?? "Upload gagal." };
      } catch {
        done[i] = { ...it, status: "gagal", error: "Terjadi kesalahan saat upload." };
      }
      setItems([...done]);
    }
    setLoading(false);
    setInputKey((k) => k + 1); // pilih file lagi (termasuk file yang sama) untuk upload berikutnya
    if (uploadChangedPeriods(done)) emitAppEvent(PERIODS_CHANGED); // batch 28 A: sekali per klik
    onDone?.();
  }

  if (stores.length === 0) {
    return (
      <div className="card flex flex-col items-start gap-4 p-6 sm:p-8">
        {isOwner ? (
          <>
            <p className="text-base text-ink">Belum ada toko. Tambahkan toko dulu sebelum upload.</p>
            <a href="/pengaturan?tab=toko" className="btn-primary">
              Tambah toko
            </a>
          </>
        ) : sessionInvalid ? null : (
          <NoStoreNotice variant="plain" />
        )}
      </div>
    );
  }

  const hasRunnable = items.some((it) => it.kind && it.status === "siap");
  const canSubmit = !loading && !!storeId && hasRunnable && label.ok;

  return (
    <form onSubmit={handleSubmit} className="card p-5 sm:p-6">
      <h2 className="mb-1 text-base font-bold text-ink">Unggah file</h2>
      <p className="mb-4 text-xs text-muted">
        Laporan Pesanan = Order.all dari Shopee (termasuk file On Proses). Income Report = Saldo Penghasilan. Boleh
        pilih 1-2 file sekaligus; jenis file dikenali otomatis.
      </p>
      <div className="mb-4 space-y-4">
        <div className="max-w-sm">
          <label htmlFor="upload-store" className="mb-1 block text-xs font-semibold text-muted">Toko</label>
          <select
            id="upload-store"
            value={storeId}
            onChange={(e) => setStoreId(e.target.value)}
            className="min-h-11 w-full rounded-full border border-ink/10 bg-white px-4 text-sm text-ink"
          >
            <option value="">-- pilih toko --</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} - {s.name}
              </option>
            ))}
          </select>
        </div>
        {/* T-013 batch 18: kotak taruh-file bergaris putus-putus (klik untuk memilih, atau tarik file ke sini). */}
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            if (!loading) onPick(e.dataTransfer.files);
          }}
          className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-glass border-2 border-dashed px-4 py-8 text-center transition focus-within:outline focus-within:outline-[3px] focus-within:outline-offset-2 focus-within:outline-accent ${
            dragOver ? "border-accent bg-accent-soft" : "border-ink/20 bg-white/60 hover:bg-white/80"
          }`}
        >
          <span aria-hidden="true" className="grid h-11 w-11 place-items-center rounded-full bg-white text-accent-text shadow-glass">
            <Icon name="upload" size={20} />
          </span>
          <span className="text-sm font-semibold text-ink">Tarik file ke sini atau klik untuk memilih</span>
          <span className="text-xs text-muted">.xlsx / .xls / .csv, maksimal 2 file</span>
          <input
            key={inputKey}
            type="file"
            multiple
            accept=".xlsx,.xls,.csv"
            onChange={(e) => onPick(e.target.files)}
            className="sr-only"
          />
        </label>
      </div>

      {items.length > 0 && (
        <ul className="mb-3 space-y-2">
          {items.map((it, i) => (
            <li key={i} className="rounded-2xl border border-ink/10 bg-white/80 px-4 py-3 text-sm" data-upload-file>
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-medium text-ink">{it.file.name}</span>
                {it.detected ? (
                  <label className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-success-bg pl-3 pr-1 text-xs font-semibold text-success-text">
                    {it.kind === it.detected ? "Terdeteksi:" : "Dipilih manual:"}
                    <select
                      value={it.kind ?? ""}
                      disabled={loading || it.status !== "siap"}
                      onChange={(e) => setKind(i, e.target.value as UploadKind)}
                      className="min-h-9 rounded-full border-0 bg-white/80 px-2 text-xs font-semibold text-success-text"
                    >
                      <option value="pesanan">{UPLOAD_KIND_LABEL.pesanan}</option>
                      <option value="income">{UPLOAD_KIND_LABEL.income}</option>
                    </select>
                  </label>
                ) : (
                  <span className="inline-flex items-center rounded-full bg-danger-bg px-3 py-1 text-xs font-semibold text-danger-text">Tidak dikenali</span>
                )}
              </div>
              {!it.detected && <p className="mt-1 text-xs text-danger-text">{it.message}</p>}
              {it.status === "proses" && <p className="mt-1 text-xs text-muted">Memproses…</p>}
              {it.status === "berhasil" && (
                <p
                  className={`mt-1 rounded-lg px-2 py-1 text-xs ${
                    it.resultBad ? "bg-danger-bg font-semibold text-danger-text" : "bg-success-bg text-success-text"
                  }`}
                >
                  {it.labelText ? (
                    <span className="mr-1.5 inline-flex rounded-full bg-white/80 px-2 py-0.5 font-semibold text-ink">{it.labelText}</span>
                  ) : null}
                  {it.resultText}
                </p>
              )}
              {it.status === "gagal" && <p className="mt-1 rounded-lg bg-danger-bg px-2 py-1 text-xs text-danger-text">{it.error}</p>}
              {it.status === "berhasil" && it.kind === "pesanan" && (
                <>
                  <HppUnknownBanner hppUnknown={it.result?.hppUnknown} />
                  <AiAnomalyPanel
                    anomalies={it.result?.aiAnomalies ?? []}
                    summary={it.result?.aiSummary}
                    aiCheckSkipped={it.result?.aiCheckSkipped}
                  />
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {hasRunnable && (
        <UploadLabelPicker
          kind={labelKind}
          month={labelMonth}
          options={monthOptions}
          cutoffDay={cutoff}
          mismatches={label.mismatches}
          ack={ack}
          disabled={loading}
          onKind={(k) => {
            setLabelKind(k);
            setAck(false);
          }}
          onMonth={(m) => {
            setLabelMonth(m);
            setMonthTouched(true);
            setAck(false);
          }}
          onAck={() => setAck(true)}
        />
      )}

      <button type="submit" disabled={!canSubmit} className="btn-primary disabled:opacity-50">
        {loading ? "Memproses..." : "Upload & Proses"}
      </button>
      {error && <p className="mt-3 rounded-xl bg-danger-bg px-3 py-2 text-sm text-danger-text">{error}</p>}
    </form>
  );
}
