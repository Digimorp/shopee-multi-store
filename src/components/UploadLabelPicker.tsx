"use client";

import { formatPeriodRange } from "@/lib/periodPicker";
import { UPLOAD_LABEL_KINDS, UPLOAD_LABEL_TEXT, type LabelFileInfo, type UploadLabelKind } from "@/lib/uploadLabel";

/**
 * T-013 batch 25 B: dua pilihan wajib di form upload -- "Laporan bulan apa" + "Jenis" (Utama / On Proses).
 * Label hanya untuk pengelompokan & pengingat kelengkapan; TIDAK mengubah hitungan.
 * Jenis sengaja tanpa pilihan bawaan. Peringatan kuning bila Jenis = Utama dan periode isi file beda.
 */
export default function UploadLabelPicker({
  kind,
  month,
  options,
  cutoffDay,
  mismatches,
  ack,
  disabled,
  onKind,
  onMonth,
  onAck,
}: {
  kind: UploadLabelKind | "";
  month: string;
  options: string[];
  cutoffDay: number;
  mismatches: LabelFileInfo[];
  ack: boolean;
  disabled?: boolean;
  onKind: (k: UploadLabelKind) => void;
  onMonth: (m: string) => void;
  onAck: () => void;
}) {
  const range = (m: string) => formatPeriodRange(m, cutoffDay);
  return (
    <div className="mb-3 space-y-3" data-upload-label>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="upload-period" className="mb-1 block text-xs font-semibold text-muted">
            Laporan bulan apa
          </label>
          <select
            id="upload-period"
            value={month}
            disabled={disabled}
            onChange={(e) => onMonth(e.target.value)}
            className="min-h-11 w-full rounded-full border border-ink/10 bg-white px-4 text-sm text-ink"
          >
            <option value="">-- pilih periode --</option>
            {options.map((m) => (
              <option key={m} value={m}>
                {range(m)}
              </option>
            ))}
          </select>
        </div>
        <fieldset>
          <legend className="mb-1 block text-xs font-semibold text-muted">Jenis</legend>
          <div className="flex gap-2" role="radiogroup" aria-label="Jenis">
            {UPLOAD_LABEL_KINDS.map((k) => (
              <label
                key={k}
                className={`inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-full border px-4 text-sm font-semibold transition focus-within:outline focus-within:outline-[3px] focus-within:outline-offset-2 focus-within:outline-accent ${
                  kind === k ? "border-transparent bg-pill text-white" : "border-ink/10 bg-white text-ink hover:border-brand-300"
                }`}
              >
                <input
                  type="radio"
                  name="upload-label-kind"
                  value={k}
                  checked={kind === k}
                  disabled={disabled}
                  onChange={() => onKind(k)}
                  className="sr-only"
                />
                {UPLOAD_LABEL_TEXT[k]}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      {!kind || !month ? (
        <p className="text-xs text-muted">
          Pilih periode dan jenis dulu. Utama = laporan lengkap periode itu; On Proses = pesanan/uang yang masih berjalan.
        </p>
      ) : null}
      {mismatches.length > 0 && !ack && month ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700" role="alert" data-upload-warning>
          {mismatches.map((f) => (
            <p key={f.name} className="break-words">
              {mismatches.length > 1 ? <span className="font-semibold">{f.name}: </span> : null}
              File ini isinya tanggal {range(f.detectedMonth as string)}, tapi kamu pilih periode {range(month)}.
            </p>
          ))}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={onAck} className="btn-chip min-h-11">
              Tetap lanjut
            </button>
            <button type="button" onClick={() => document.getElementById("upload-period")?.focus()} className="btn-chip min-h-11">
              Ubah pilihan
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
