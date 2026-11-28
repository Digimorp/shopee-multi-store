import Link from "next/link";

// T-013 batch 22: keadaan kosong untuk Admin Toko tanpa toko -- Admin kini bisa menambah toko sendiri,
// jadi arahkan ke Pengaturan > Toko (bukan "Hubungi Owner"). Owner tetap memakai pesan masing-masing halaman.
export const NO_STORE_ADMIN_TEXT = "Belum ada toko. Tambah toko pertamamu di Pengaturan > Toko.";
export const NO_STORE_HREF = "/pengaturan?tab=toko";

export default function NoStoreNotice({ variant = "card" }: { variant?: "card" | "banner" | "plain" }) {
  const button = (
    <Link href={NO_STORE_HREF} className="btn-primary">
      Tambah toko
    </Link>
  );
  if (variant === "banner") {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
        <span>{NO_STORE_ADMIN_TEXT}</span>
        {button}
      </div>
    );
  }
  if (variant === "plain") {
    return (
      <div className="flex flex-col items-start gap-4">
        <p className="text-base text-ink">{NO_STORE_ADMIN_TEXT}</p>
        {button}
      </div>
    );
  }
  return (
    <div className="card flex flex-col items-start gap-4 p-6 text-sm text-ink">
      <p>{NO_STORE_ADMIN_TEXT}</p>
      {button}
    </div>
  );
}
