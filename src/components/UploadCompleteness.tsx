import type { CompletenessCell, CompletenessRow } from "@/lib/uploadHistory";
import { UPLOAD_LABEL_TEXT, periodKeyLabel, type UploadLabelKind } from "@/lib/uploadLabel";

/**
 * T-013 batch 25 C: ringkasan "Kelengkapan" per periode berlabel (Utama / On Proses x Pesanan / Uang Cair).
 * Pengingat file yang terlewat saja; tidak mengubah hitungan apa pun.
 */
function Mark({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${
        ok ? "bg-success-bg text-success-text" : "bg-amber-50 text-amber-700"
      }`}
    >
      {label} {ok ? "✓" : "belum"}
    </span>
  );
}

function Line({ kind, cell }: { kind: UploadLabelKind; cell: CompletenessCell }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-20 shrink-0 text-xs font-semibold text-muted">{UPLOAD_LABEL_TEXT[kind]}</span>
      <Mark ok={cell.pesanan} label="Pesanan" />
      <Mark ok={cell.uang} label="Uang Cair" />
    </div>
  );
}

export default function UploadCompleteness({ rows, showStore }: { rows: CompletenessRow[]; showStore: boolean }) {
  if (rows.length === 0) return null;
  return (
    <div className="mb-3" data-upload-completeness>
      <h3 className="mb-2 text-xs font-semibold text-muted">Kelengkapan (dari upload yang diberi label)</h3>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((r) => (
          <div key={`${r.periodKey}|${r.storeId}`} className="rounded-2xl border border-ink/10 bg-white/80 px-3 py-2">
            <p className="mb-1.5 text-sm font-semibold text-ink">
              {periodKeyLabel(r.periodKey)}
              {showStore ? <span className="font-normal text-muted"> · {r.store}</span> : null}
            </p>
            <div className="space-y-1">
              <Line kind="UTAMA" cell={r.UTAMA} />
              <Line kind="ON_PROSES" cell={r.ON_PROSES} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
