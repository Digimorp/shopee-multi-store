"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { refreshStores } from "@/components/StoreChips";
import DataTable from "@/components/DataTable";
import ConfirmDialog from "@/components/ConfirmDialog";

// T-013 batch 21/22: Admin Toko melihat toko miliknya saja (API sudah menyaring), boleh MENAMBAH toko (batch 22)
// dan mengubah NAMA TAMPILAN -- tanpa nonaktifkan, hapus, atau ubah kode toko.
export default function SettingsStoresPage({ role = "OWNER" }: { role?: "OWNER" | "ADMIN_TOKO" }) {
  const isOwner = role === "OWNER";
  const router = useRouter();
  const [stores, setStores] = useState<any[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [form, setForm] = useState({ code: "", name: "" });
  const [editing, setEditing] = useState<any | null>(null);
  const [editForm, setEditForm] = useState({ code: "", name: "" });
  const [editErr, setEditErr] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  const [deactivating, setDeactivating] = useState<any | null>(null);
  const [deactivateBusy, setDeactivateBusy] = useState(false);
  const [formErr, setFormErr] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [addErr, setAddErr] = useState("");
  const [addSaving, setAddSaving] = useState(false);

  // T-013 batch 28 C: setelah toko disimpan, pemilih toko di halaman lain ikut memuat nama/status baru.
  function storesChanged() {
    refreshStores();
    router.refresh();
  }

  function load() {
    fetch("/api/stores")
      .then((r) => r.json())
      .then((d) => setStores(d.stores ?? []))
      .catch(() => setStores([]))
      .finally(() => setLoaded(true));
  }
  useEffect(load, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormErr("");
    const res = await fetch("/api/stores", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setFormErr(d.error ?? "Gagal menambah toko.");
      return;
    }
    setForm({ code: "", name: "" });
    load();
    storesChanged();
  }

  // T-013 batch 22: Admin Toko menambah toko sendiri (cukup nama; kode dibuat server).
  function openAdd() {
    setAddName("");
    setAddErr("");
    setAddOpen(true);
  }

  async function saveAdd(e: React.FormEvent) {
    e.preventDefault();
    if (addSaving) return;
    const name = addName.trim();
    if (name.length < 2) return setAddErr("Nama toko minimal 2 karakter");
    setAddSaving(true);
    setAddErr("");
    try {
      const res = await fetch("/api/stores", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setAddErr(d.error ?? "Gagal menambah toko.");
        setAddSaving(false);
        return;
      }
      // Muat ulang halaman supaya pemilih toko (Dashboard/Upload/Produk) & sesi langsung memuat toko baru.
      window.location.reload();
    } catch {
      setAddErr("Terjadi kesalahan, coba lagi.");
      setAddSaving(false);
    }
  }

  async function toggleActive(s: any) {
    await fetch("/api/stores", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: s.id, name: s.name, code: s.code, isActive: !s.isActive }),
    });
    load();
    storesChanged();
  }

  function openEdit(s: any) {
    setEditing(s);
    setEditForm({ code: s.code, name: s.name });
    setEditErr("");
  }

  async function saveEdit() {
    if (!editing) return;
    setEditSaving(true);
    setEditErr("");
    const res = await fetch("/api/stores", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        isOwner ? { id: editing.id, name: editForm.name, code: editForm.code, isActive: editing.isActive } : { id: editing.id, name: editForm.name }
      ),
    });
    setEditSaving(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setEditErr(d.error ?? "Gagal menyimpan perubahan.");
      return;
    }
    setEditing(null);
    load();
    storesChanged();
  }

  async function confirmDeactivate() {
    if (!deactivating) return;
    setDeactivateBusy(true);
    await toggleActive(deactivating);
    setDeactivateBusy(false);
    setDeactivating(null);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold text-ink">Toko</h2>
        {!isOwner && loaded && stores.length > 0 && (
          <button type="button" onClick={openAdd} className="btn-primary">
            Tambah toko
          </button>
        )}
      </div>
      <p className="text-sm text-muted">
        {isOwner
          ? "Kelola daftar toko Shopee yang dikelola perusahaan."
          : "Toko milik akun ini. Kamu bisa menambah toko dan mengubah nama tampilannya."}
      </p>

      {!isOwner && loaded && stores.length === 0 ? (
        <div className="card flex flex-col items-start gap-4 p-6 text-sm text-ink">
          <p>Belum ada toko. Tambah toko pertamamu di sini.</p>
          <button type="button" onClick={openAdd} className="btn-primary">
            Tambah toko
          </button>
        </div>
      ) : (
      <>
      {isOwner && formErr && <p className="rounded-xl bg-danger-bg px-3 py-2 text-sm text-danger-text">{formErr}</p>}
      {isOwner && (
      <form onSubmit={handleSubmit} className="flex flex-wrap gap-2 card p-6">
        <input required placeholder="Kode (mis. TOKO15)" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="rounded-xl border border-gray-200 px-3 py-2 text-sm" />
        <input required placeholder="Nama Toko" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="flex-1 rounded-xl border border-gray-200 px-3 py-2 text-sm" />
        <button type="submit" className="btn-primary">
          Tambah Toko
        </button>
      </form>
      )}

      <DataTable
        rowKey={(r: any) => r.id}
        rows={stores}
        emptyText={isOwner ? "Belum ada toko. Tambahkan toko pertama lewat form di atas." : "Memuat…"}
        columns={[
          { header: "Kode", render: (r) => r.code },
          { header: "Nama Toko", render: (r) => r.name },
          { header: "Status", render: (r) => (r.isActive ? "Aktif" : "Nonaktif") },
          {
            header: "Aksi",
            render: (r) => (
              <div className="flex gap-1.5">
                <button onClick={() => openEdit(r)} className="btn-chip" aria-label={`Ubah ${r.name}`}>
                  {isOwner ? "Edit" : "Ubah nama"}
                </button>
                {isOwner && (
                  <button
                    onClick={() => (r.isActive ? setDeactivating(r) : toggleActive(r))}
                    className={`btn-chip ${r.isActive ? "btn-chip-danger" : ""}`}
                  >
                    {r.isActive ? "Nonaktifkan" : "Aktifkan"}
                  </button>
                )}
              </div>
            ),
          },
        ]}
      />
      </>
      )}

      {editing && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/30 p-4" onMouseDown={() => setEditing(null)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-card-lg" onMouseDown={(e) => e.stopPropagation()}>
            <p className="text-sm font-semibold text-ink">{isOwner ? "Edit Toko" : `Ubah nama toko ${editing.code}`}</p>
            {editErr && <p className="mt-2 text-sm text-danger-text">{editErr}</p>}
            <div className="mt-3 grid gap-3">
              {isOwner && (
                <input
                  placeholder="Kode"
                  value={editForm.code}
                  onChange={(e) => setEditForm({ ...editForm, code: e.target.value })}
                  className="rounded-xl border border-gray-200 px-3 py-2 text-sm"
                />
              )}
              <input
                placeholder="Nama Toko"
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                className="rounded-xl border border-gray-200 px-3 py-2 text-sm"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setEditing(null)} className="btn-ghost" disabled={editSaving}>
                Batal
              </button>
              <button onClick={saveEdit} disabled={editSaving} className="btn-primary disabled:opacity-50">
                {editSaving ? "Menyimpan…" : "Simpan Perubahan"}
              </button>
            </div>
          </div>
        </div>
      )}

      {addOpen && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/30 p-4" onMouseDown={() => !addSaving && setAddOpen(false)}>
          <form
            onSubmit={saveAdd}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-card-lg"
            onMouseDown={(e) => e.stopPropagation()}
            aria-label="Tambah toko"
          >
            <p className="text-sm font-semibold text-ink">Tambah toko</p>
            {addErr && <p className="mt-2 text-sm text-danger-text" role="alert">{addErr}</p>}
            <label className="mt-3 grid gap-1.5 text-sm text-ink">
              Nama toko
              <input
                autoFocus
                maxLength={60}
                placeholder="mis. Toko Buku Ceria"
                value={addName}
                onChange={(e) => setAddName(e.target.value)}
                className="rounded-xl border border-gray-200 px-3 py-2 text-sm"
              />
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setAddOpen(false)} className="btn-ghost" disabled={addSaving}>
                Batal
              </button>
              <button type="submit" disabled={addSaving} className="btn-primary disabled:opacity-50">
                {addSaving ? "Menyimpan…" : "Simpan"}
              </button>
            </div>
          </form>
        </div>
      )}

      {deactivating && (
        <ConfirmDialog
          title={`Nonaktifkan toko ${deactivating.code}?`}
          message="Yakin nonaktifkan toko ini? Aksi ini bisa dibatalkan lewat log admin (toko disembunyikan dari daftar aktif, bukan dihapus permanen) — data pesanan & laporan toko ini tetap tersimpan."
          confirmLabel="Ya, Nonaktifkan"
          busy={deactivateBusy}
          onConfirm={confirmDeactivate}
          onCancel={() => setDeactivating(null)}
        />
      )}
    </div>
  );
}
