"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import DataTable from "@/components/DataTable";
import SummaryCard from "@/components/SummaryCard";
import ExportButtons from "@/components/ExportButtons";
import StageBadge, { ReconBadge, SettleBadge } from "@/components/StageBadge";
import { formatRupiah, formatDate, formatNumber } from "@/lib/format";
import { allocateLines, diffReconItems } from "@/lib/settlement";
import { UANG_CAIR_LABEL, rincianUangCairSub } from "@/lib/uangCairPeriode";
import Toast, { type ToastMessage } from "@/components/Toast";
import SettlementDetailModal from "@/components/SettlementDetailModal";
import { Icon } from "@/components/icons";
import { filterQuery } from "@/components/navConfig";
import BelumCairList from "./BelumCairList";

type TabKey = "cair" | "pending" | "transit" | "SELISIH" | "BELUM_KETEMU" | "ALL";

const CASHFLOW_TABS: { key: TabKey; label: string }[] = [
  { key: "cair", label: "Uang Cair (Selesai)" },
  { key: "pending", label: "Selesai, belum cair" }, // T-013 batch 29 (dulu "Uang Mengambang (Pending)")
  { key: "transit", label: "Barang di Jalan (Transit)" },
];
const RECON_TABS: { key: TabKey; label: string }[] = [
  { key: "SELISIH", label: "Selisih" },
  { key: "BELUM_KETEMU", label: "Belum Ketemu" },
  { key: "ALL", label: "Semua Order" },
];
const ALL_TABS = [...CASHFLOW_TABS, ...RECON_TABS];
const CASHFLOW_KEYS = new Set<TabKey>(CASHFLOW_TABS.map((t) => t.key));

export default function RekonsiliasiPage() {
  const searchParams = useSearchParams();
  // T-013 batch 15: hanya filter Toko/Periode yang diteruskan ke API. URL /bulanan membawa tab=uang-cair;
  // kalau ikut, API cashflow membaca tab itu dan sub-tab Pending/Transit jadi salah.
  const qs = filterQuery(searchParams).toString();
  // Bukan param "tab": qs diteruskan ke API cashflow, yang membaca nilai "tab" pertama di URL.
  const [tab, setTab] = useState<TabKey>(() => {
    const fromUrl = searchParams.get("reconTab");
    return ALL_TABS.find((t) => t.key === fromUrl)?.key ?? "cair";
  });

  const [recon, setRecon] = useState<any>(null);
  const [reconLoading, setReconLoading] = useState(true);
  const [cashflow, setCashflow] = useState<any>({ orders: [], summary: {} });
  const [cashflowLoading, setCashflowLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncNonce, setSyncNonce] = useState(0); // dinaikkan saat Sync ulang -> tabel cashflow ikut dimuat ulang
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const closeToast = useCallback(() => setToast(null), []);
  const [detailSn, setDetailSn] = useState<string | null>(null); // No. Pesanan yang popup Settlement Details-nya terbuka
  const closeDetail = useCallback(() => setDetailSn(null), []);

  const isCashflowTab = CASHFLOW_KEYS.has(tab);

  useEffect(() => {
    setReconLoading(true);
    fetch(`/api/reconciliation?${qs}`)
      .then((r) => r.json())
      .then(setRecon)
      .catch(() => setRecon(null))
      .finally(() => setReconLoading(false));
  }, [qs]);

  useEffect(() => {
    // batch 29: sub-tab "Selesai, belum cair" memakai hasil reconcile() yang sudah dimuat (tanpa API cashflow).
    if (!isCashflowTab || tab === "pending") return;
    setCashflowLoading(true);
    fetch(`/api/reports/cashflow?${qs}&tab=${tab}`, { cache: "no-store" })
      .then((r) => r.json())
      .then(setCashflow)
      .finally(() => setCashflowLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qs, tab, syncNonce]);

  // "Sync ulang" = jalankan ulang matching Order vs Income Report dari data yang SUDAH ada
  // di DB (reconcile() dihitung tiap request, tidak ada status tersimpan). Tidak menarik
  // data dari Shopee. Hasil dibandingkan dengan yang sedang tampil -> jumlah order berubah.
  async function handleSync() {
    setSyncing(true);
    try {
      const res = await fetch(`/api/reconciliation?${qs}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const next = await res.json();
      const d = diffReconItems(recon?.items ?? [], next.items ?? []);
      setRecon(next);
      setSyncNonce((n) => n + 1);
      const parts = [`${formatNumber(d.changed)} order berubah status`];
      if (d.added) parts.push(`${formatNumber(d.added)} order baru`);
      if (d.removed) parts.push(`${formatNumber(d.removed)} order hilang`);
      setToast({
        title: d.changed + d.added + d.removed > 0 ? "Sync selesai — ada perubahan" : "Sync selesai — tidak ada perubahan",
        detail: `${parts.join(", ")} dari ${formatNumber(d.total)} order dicek ulang.`,
      });
    } catch {
      setToast({ tone: "error", title: "Sync gagal", detail: "Tidak bisa menghitung ulang rekonsiliasi. Coba lagi." });
    } finally {
      setSyncing(false);
    }
  }

  const rate = recon?.rate ?? { match: 0, selisih: 0, belumKetemu: 0, total: 0, matchPct: 0 };
  const totals = recon?.totals ?? { estimasi: 0, aktual: 0, selisih: 0, adjustment: 0, aktualPesanan: 0, incomeTanpaPesanan: 0 };
  // T-013 butir 9: Total Aktual = Uang Cair pesanan periode ini (MATCH + SELISIH), sama dengan Dashboard & Laporan Profit.
  const aktualPesanan: number = totals.aktualPesanan ?? totals.aktual;
  const items: any[] = recon?.items ?? [];
  const incomeTanpaPesananCount = items.filter((i) => i.side === "income").length;
  const adjustments: any[] = recon?.adjustments ?? [];
  const cfg = recon?.config ?? { toleransiRp: 5, finalLockDays: 14, stuckDays: 7, payoutRatio: 1 };
  const payoutRatio = cfg.payoutRatio ?? 1;

  // Map No. Pesanan -> hasil rekonsiliasi (dipakai kolom Aktual/Tahap di tab Cair/Pending/Transit)
  const reconMap = useMemo(() => {
    const m = new Map<string, any>();
    for (const it of items) m.set(it.orderSn, it);
    return m;
  }, [items]);

  // Tab cashflow = 1 baris per SKU, tapi payout Shopee per No. Pesanan. Aktual per baris =
  // alokasi proporsional payout order, supaya order multi-SKU tidak terhitung dobel.
  const cashflowRows: any[] = cashflow.orders ?? [];
  const lineAlloc = useMemo(() => allocateLines(cashflowRows, reconMap), [cashflowRows, reconMap]);
  const lineAktual = useMemo(
    () => new Map(cashflowRows.map((r, i) => [r.id, lineAlloc.perLine[i]] as const)),
    [cashflowRows, lineAlloc]
  );
  const aktualTotal = lineAlloc.total;
  const nMatched = lineAlloc.matchedOrders;
  const multiLineOrders = useMemo(() => {
    const n = new Map<string, number>();
    for (const r of cashflowRows) n.set(r.orderSn, (n.get(r.orderSn) ?? 0) + 1);
    return n;
  }, [cashflowRows]);

  const problemRows = useMemo(() => {
    if (tab === "ALL") return items;
    if (tab === "SELISIH" || tab === "BELUM_KETEMU") return items.filter((i) => i.category === tab);
    return [];
  }, [items, tab]);

  const pct = (n: number) => (rate.total ? ((n / rate.total) * 100).toFixed(1) : "0.0");

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold text-ink">Uang Cair</h2>
          {/* T-013: ditulis sesuai perilaku kode saat ini — reconcile() memfilter Order.orderCreatedAt,
              bukan tanggal dana dilepas. Lihat src/lib/reconciliation.ts. */}
          <p className="my-1 inline-block rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs text-sky-800">
            <strong>Dasar tanggal: tanggal pesanan dibuat</strong> (filter memilih pesanan yang dibuat dalam rentang
            itu), BUKAN tanggal dana dilepas. Kolom &quot;Tanggal&quot; di tabel pesanan = tanggal pesanan dibuat; di
            tabel Adjustment = tanggal dana dilepas, dan Adjustment tampil semua tanpa filter tanggal.
          </p>
          <p className="text-sm text-muted">
            Bandingkan <strong>estimasi</strong> (nilai kotor pesanan) vs <strong>aktual</strong> (Income Report Shopee),
            key = No. Pesanan. Status &quot;Cair Final&quot; terkunci setelah H+{cfg.finalLockDays}.
            {payoutRatio < 0.98 && (
              <>
                {" "}
                Rasio pencairan khas toko ini <strong>{Math.round(payoutRatio * 100)}%</strong> dari nilai kotor (sisanya
                potongan biaya Shopee) — <strong>CAIR</strong> = cair dalam rentang wajar rasio itu, <strong>SELISIH</strong>{" "}
                = meleset jauh (perlu dicek).
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={handleSync}
            disabled={syncing || reconLoading}
            title="Hitung ulang matching Order vs Income Report dari data yang sudah di-upload"
            className="btn-ghost disabled:opacity-50"
          >
            <Icon name="refresh" size={16} strokeWidth={2} className={syncing ? "animate-spin" : ""} />
            {syncing ? "Menghitung ulang…" : "Sync ulang"}
          </button>
          {isCashflowTab && <ExportButtons report="cashflow" params={{ tab }} />}
        </div>
      </div>

      {/* Reconciliation Rate */}
      <div className="card p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold text-ink">Reconciliation Rate</p>
          <p className="text-sm text-muted">
            {reconLoading ? "…" : `${(rate.matchPct * 100).toFixed(1)}% cair`} dari {formatNumber(rate.total)} order
          </p>
        </div>
        <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-gray-100">
          <div className="bg-success" style={{ width: `${pct(rate.match)}%` }} />
          <div className="bg-amber-500" style={{ width: `${pct(rate.selisih)}%` }} />
          <div className="bg-rose-500" style={{ width: `${pct(rate.belumKetemu)}%` }} />
        </div>
        <div className="mt-3 grid grid-cols-3 gap-3 text-center">
          <div>
            <p className="text-lg font-bold text-success-text">{formatNumber(rate.match)}</p>
            <p className="text-xs text-muted">CAIR ({pct(rate.match)}%)</p>
          </div>
          <div>
            <p className="text-lg font-bold text-amber-700">{formatNumber(rate.selisih)}</p>
            <p className="text-xs text-muted">SELISIH ({pct(rate.selisih)}%)</p>
          </div>
          <div>
            <p className="text-lg font-bold text-danger-text">{formatNumber(rate.belumKetemu)}</p>
            <p className="text-xs text-muted">BELUM KETEMU ({pct(rate.belumKetemu)}%)</p>
          </div>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
        {/* T-013 batch 13 (tugas X): semua saldo masuk periode ini + rincian (a)/(b)/(c). */}
        <SummaryCard
          tone="success"
          label={UANG_CAIR_LABEL}
          value={formatRupiah(recon?.uangCairPeriode?.total ?? 0)}
          sub={rincianUangCairSub(recon?.uangCairPeriode)}
        />
        <SummaryCard label="Total Estimasi (Pesanan)" value={formatRupiah(totals.estimasi)} />
        <SummaryCard
          tone="success"
          label="Total Aktual (Income Report)"
          value={formatRupiah(aktualPesanan)}
          sub="Uang cair pesanan periode ini (MATCH + SELISIH), basis profit"
        />
        <SummaryCard
          label="Selisih Aktual − Estimasi"
          value={formatRupiah(totals.selisih)}
          negative={totals.selisih < 0}
        />
        <SummaryCard
          label="Income tanpa pesanan"
          value={formatRupiah(totals.incomeTanpaPesanan ?? 0)}
          sub={`${incomeTanpaPesananCount} entri, dana dilepas di periode ini`}
        />
        <SummaryCard
          label="Adjustment Shopee"
          value={formatRupiah(totals.adjustment)}
          sub={`${adjustments.length} entri, dana dilepas di periode ini`}
        />
      </div>

      {/* Tab gabungan: cashflow (Cair/Pending/Transit) + rekonsiliasi (Selisih/Belum Ketemu/Semua Order) */}
      <div>
        <div className="seg mb-3" role="group" aria-label="Jenis daftar">
          {ALL_TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`tab-pill ${tab === t.key ? "tab-pill-active" : "tab-pill-idle"}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === "pending" ? (
          <BelumCairList items={items} loading={reconLoading} />
        ) : isCashflowTab ? (
          <>
            <div className="mb-4 grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
              <SummaryCard label="Jumlah Transaksi" value={String(cashflow.summary?.count ?? 0)} />
              <SummaryCard label="Total Omzet Pesanan" value={formatRupiah(cashflow.summary?.totalGross ?? 0)} />
              <SummaryCard label="Total Nilai — ESTIMASI" value={formatRupiah(cashflow.summary?.totalNet ?? 0)} />
              <SummaryCard
                tone="success"
                label={`Total Nilai — AKTUAL (${nMatched} matched)`}
                value={formatRupiah(aktualTotal)}
              />
            </div>
            {tab === "cair" && (
              <p className="mb-3 text-xs text-muted">
                Kolom <strong>Estimasi</strong> = hitungan dari data Pesanan. <strong>Aktual</strong> = dari Income
                Report yang sudah di-match. Baris kuning = &quot;Sampai&quot; &gt; 7 hari belum cair, kemungkinan retur
                pending.
              </p>
            )}
            <DataTable
              rowKey={(r: any) => r.id}
              rows={cashflowRows}
              emptyText={cashflowLoading ? "Memuat…" : "Tidak ada order pada tab ini."}
              columns={[
                { header: "Tanggal", render: (r) => formatDate(r.orderCreatedAt) },
                { header: "Toko", render: (r) => r.store.code },
                {
                  header: "No. Pesanan",
                  render: (r) => {
                    const rc = reconMap.get(r.orderSn);
                    const stuck = rc?.flags?.includes("SAMPAI_7H_BELUM_CAIR");
                    return (
                      <button
                        onClick={() => setDetailSn(r.orderSn)}
                        disabled={!rc}
                        title="Lihat Settlement Details"
                        className={`underline decoration-dotted underline-offset-2 hover:text-brand-600 disabled:no-underline ${
                          stuck ? "font-semibold text-amber-700" : ""
                        }`}
                      >
                        {r.orderSn}
                      </button>
                    );
                  },
                },
                { header: "SKU", render: (r) => r.sku },
                { header: "Produk", render: (r) => <span className="cell-wrap">{r.productName}</span> },
                { header: "Qty", render: (r) => r.qty },
                { header: "Estimasi", render: (r) => formatRupiah(r.netSettlement) },
                {
                  header: "Aktual",
                  render: (r) => {
                    const a = lineAktual.get(r.id);
                    if (a == null) return <span className="text-muted">— belum</span>;
                    const order = reconMap.get(r.orderSn);
                    // Order multi-SKU: tampilkan porsi baris ini + payout order utuh sebagai konteks.
                    return (multiLineOrders.get(r.orderSn) ?? 1) > 1 ? (
                      <span title={`Alokasi proporsional dari payout order ${formatRupiah(order?.aktual ?? 0)}`}>
                        {formatRupiah(a)}
                        <span className="block text-xs text-muted">dari {formatRupiah(order?.aktual ?? 0)}</span>
                      </span>
                    ) : (
                      formatRupiah(a)
                    );
                  },
                },
                {
                  header: "Status Cair",
                  render: (r) => {
                    const rc = reconMap.get(r.orderSn);
                    return rc ? <SettleBadge status={rc.settleStatus} /> : <span className="text-muted">—</span>;
                  },
                },
                {
                  header: "Tahap",
                  render: (r) => {
                    const rc = reconMap.get(r.orderSn);
                    return rc ? <StageBadge stage={rc.stage} /> : <span className="text-muted">—</span>;
                  },
                },
              ]}
            />
          </>
        ) : (
          <DataTable
            rowKey={(r: any, i) => r.orderSn + i}
            rows={problemRows}
            emptyText={reconLoading ? "Memuat…" : "Tidak ada order pada kategori ini."}
            columns={[
              {
                header: "No. Pesanan",
                render: (r) =>
                  r.side === "income" ? (
                    <span className="font-medium">{r.orderSn}</span> // order tidak ada di DB -> tak ada baris SKU
                  ) : (
                    <button
                      onClick={() => setDetailSn(r.orderSn)}
                      title="Lihat Settlement Details"
                      className="font-medium underline decoration-dotted underline-offset-2 hover:text-brand-600"
                    >
                      {r.orderSn}
                    </button>
                  ),
              },
              { header: "Toko", render: (r) => r.storeCode },
              { header: "Produk", render: (r) => <span className="cell-wrap">{r.productName}</span> },
              { header: "Estimasi", render: (r) => formatRupiah(r.estimasi) },
              { header: "Aktual", render: (r) => (r.aktual == null ? <span className="text-muted">—</span> : formatRupiah(r.aktual)) },
              {
                header: "Selisih",
                render: (r) =>
                  r.selisih == null ? (
                    <span className="text-muted">—</span>
                  ) : (
                    <span className={r.selisih < 0 ? "text-danger-text" : r.selisih > 0 ? "text-success-text" : "text-muted"}>
                      {formatRupiah(r.selisih)}
                    </span>
                  ),
              },
              { header: "Kategori", render: (r) => <ReconBadge category={r.category} /> },
              { header: "Status Cair", render: (r) => <SettleBadge status={r.settleStatus} /> },
              { header: "Tahap", render: (r) => <StageBadge stage={r.stage} /> },
              {
                header: "Catatan",
                render: (r) =>
                  r.flags?.length ? (
                    <span className="text-xs text-amber-700">{r.flags.join(", ")}</span>
                  ) : (
                    <span className="text-muted">—</span>
                  ),
              },
            ]}
          />
        )}
      </div>

      {/* Adjustment Shopee (non-order) — selalu tampil terlepas dari tab yang aktif */}
      <div>
        <h2 className="mb-1 text-sm font-semibold text-ink">Adjustment Shopee (non-order)</h2>
        <p className="mb-2 text-xs text-muted">
          Kompensasi / sengketa / reimbursement promo — tidak dipaksa match ke No. Pesanan.
        </p>
        <DataTable
          rowKey={(r: any, i) => r.kind + i}
          rows={adjustments}
          emptyText={reconLoading ? "Memuat…" : "Tidak ada adjustment pada Income Report aktif."}
          columns={[
            { header: "Tanggal", render: (r) => (r.releasedAt ? formatDate(r.releasedAt) : "—") },
            { header: "Jenis", render: (r) => r.kind },
            { header: "Deskripsi", render: (r) => r.description ?? "—" },
            {
              header: "Jumlah",
              render: (r) => (
                <span className={r.amount < 0 ? "text-danger-text" : "text-success-text"}>{formatRupiah(r.amount)}</span>
              ),
            },
          ]}
        />
      </div>

      {detailSn && reconMap.get(detailSn) && (
        <SettlementDetailModal order={reconMap.get(detailSn)} qs={qs} onClose={closeDetail} />
      )}
      <Toast toast={toast} onClose={closeToast} />
    </div>
  );
}
