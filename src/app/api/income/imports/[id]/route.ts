import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, assertStoreAccess } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { invalidateAlertsCache } from "@/lib/alertsCache";

// Soft-delete 1 batch Income Report (import salah / duplikat). Entries di dalamnya otomatis
// tidak lagi dipakai reconcile() (lihat filter `import.deletedAt: null` di reconciliation.ts).
// Data mentah TETAP ada di DB untuk audit — tidak di-hard-delete.
// T-013 batch 23: sejak upload uang per baris, satu import hanya berisi baris yang BARU masuk lewat
// upload itu. Menghapusnya hanya mengeluarkan baris-baris itu; baris dari upload lain tetap terpakai.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const imp = await prisma.incomeImport.findUnique({ where: { id: params.id } });
  if (!imp || imp.deletedAt) return NextResponse.json({ error: "Import tidak ditemukan" }, { status: 404 });

  const storeIds = await assertStoreAccess(user, imp.storeId);
  if (storeIds.length === 0) return NextResponse.json({ error: "Forbidden - toko tidak dikuasakan" }, { status: 403 });

  let reason = "";
  try {
    const body = await req.json();
    reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  } catch {
    // body kosong = ok, reason tetap ""
  }

  // Import non-superseded dengan baris order sudah dipakai reconcile() -> hapus akan mengeluarkan
  // baris uang itu; pesanan yang hanya dibayar lewat baris itu kembali Belum Cair. Wajib alasan.
  const inUse = !imp.isSuperseded && imp.orderRows > 0;
  if (inUse && !reason) {
    return NextResponse.json(
      {
        error: `Upload ini memasukkan ${imp.orderRows} baris uang pesanan yang dipakai di Rekonsiliasi. Menghapusnya hanya mengeluarkan baris dari upload ini (baris dari upload lain tetap); pesanan yang uangnya hanya dari baris ini kembali berstatus Belum Cair — isi alasan untuk melanjutkan.`,
        inUse: true,
      },
      { status: 400 }
    );
  }

  await prisma.incomeImport.update({
    where: { id: imp.id },
    data: { deletedAt: new Date(), deletedById: user.id },
  });

  await logAudit({
    actor: user,
    action: "DELETE",
    entityType: "IncomeImport",
    entityId: imp.id,
    entityLabel: imp.fileName,
    storeId: imp.storeId,
    reason: reason || null,
    before: imp,
  });

  invalidateAlertsCache(); // batch 30: peringatan segar setelah data berubah
  return NextResponse.json({ ok: true });
}
