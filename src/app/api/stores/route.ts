import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser, getAccessibleStoreIds, assertStoreAccess } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { MAX_STORES_PER_ADMIN, normalizeStoreName, randomCodeSuffix, slugStoreCode, storeLimitMessage } from "@/lib/storeCreate";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const accessible = await getAccessibleStoreIds(user);
  const stores = await prisma.store.findMany({
    where: { id: { in: accessible } },
    orderBy: { code: "asc" },
  });
  return NextResponse.json({ stores });
}

class StoreCreateError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const isUniqueViolation = (e: unknown) => (e as any)?.code === "P2002";

/**
 * T-013 batch 22: Owner DAN Admin Toko boleh membuat toko.
 * - Admin: kirim `name` saja; `code` dibuat otomatis (unik global, akhiran acak bila bentrok). Dalam SATU
 *   transaksi: Store + UserStore(admin itu). Nama tidak boleh kembar di antara toko milik admin yang sama.
 *   Maks MAX_STORES_PER_ADMIN toko. Pesan error tidak pernah menyebut toko admin lain.
 * - Owner: seperti sebelumnya (boleh isi `code` sendiri), tanpa auto-link, tanpa batas.
 * Hapus / aktif-nonaktif / menghubungkan admin lain tetap Owner (PUT, DELETE, /api/users).
 */
export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.role !== "OWNER" && user.role !== "ADMIN_TOKO") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const isOwner = user.role === "OWNER";

  const body = await req.json().catch(() => ({}));
  const n = normalizeStoreName(body?.name);
  if ("error" in n) return NextResponse.json({ error: n.error }, { status: 400 });
  const name = n.name;

  const ownerCode = isOwner && typeof body?.code === "string" && body.code.trim() ? body.code.trim() : null;

  let store: { id: string; code: string; name: string } | null = null;
  try {
    for (let attempt = 0; attempt < 6 && !store; attempt++) {
      const code = ownerCode ?? (attempt === 0 ? slugStoreCode(name) : `${slugStoreCode(name)}-${randomCodeSuffix()}`);
      try {
        store = await prisma.$transaction(async (tx) => {
          if (!isOwner) {
            const linked = await tx.userStore.count({ where: { userId: user.id } });
            if (linked >= MAX_STORES_PER_ADMIN) throw new StoreCreateError(409, storeLimitMessage());
            const twin = await tx.store.findFirst({
              where: { name: { equals: name, mode: "insensitive" }, admins: { some: { userId: user.id } } },
              select: { id: true },
            });
            if (twin) throw new StoreCreateError(409, "Kamu sudah punya toko dengan nama ini");
          }
          // Kode otomatis bentrok -> coba akhiran acak berikutnya (tanpa menyebut toko pemilik kode itu).
          if (!ownerCode && (await tx.store.findUnique({ where: { code }, select: { id: true } }))) return null;
          const created = await tx.store.create({ data: { code, name }, select: { id: true, code: true, name: true } });
          if (!isOwner) await tx.userStore.create({ data: { userId: user.id, storeId: created.id } });
          return created;
        });
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
        if (ownerCode) throw new StoreCreateError(409, "Kode toko sudah dipakai");
        // balapan kode unik pada kode otomatis -> coba lagi dengan akhiran acak
      }
    }
  } catch (e) {
    if (e instanceof StoreCreateError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
  if (!store) return NextResponse.json({ error: "Gagal membuat kode toko, coba lagi" }, { status: 409 });

  // Enum AuditAction hanya EDIT/DELETE (tanpa CREATE, tidak ditambah): dicatat sebagai EDIT dengan before kosong.
  await logAudit({
    actor: user,
    action: "EDIT",
    entityType: "Store",
    entityId: store.id,
    entityLabel: store.code,
    storeId: store.id,
    reason: "Tambah toko",
    after: { name: store.name, code: store.code },
  });

  return NextResponse.json({ store: { id: store.id, code: store.code, name: store.name } });
}

export async function PUT(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  if (!body.id) return NextResponse.json({ error: "id wajib" }, { status: 400 });

  // T-013 batch 21: Admin Toko boleh mengubah NAMA TAMPILAN toko yang dikuasakan saja (kode & status
  // aktif tetap; tambah/hapus toko tetap Owner). Owner: seperti sebelumnya.
  const isOwner = user.role === "OWNER";
  if (!isOwner) {
    const ok = await assertStoreAccess(user, String(body.id));
    if (ok.length !== 1 || ok[0] !== body.id) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (typeof body.name !== "string" || !body.name.trim()) {
      return NextResponse.json({ error: "Nama toko wajib diisi" }, { status: 400 });
    }
  }

  const existing = await prisma.store.findUnique({ where: { id: body.id } });
  if (!existing) return NextResponse.json({ error: "Toko tidak ditemukan" }, { status: 404 });

  const store = await prisma.store.update({
    where: { id: body.id },
    data: isOwner ? { name: body.name, code: body.code, isActive: body.isActive } : { name: String(body.name).trim() },
  });

  await logAudit({
    actor: user,
    action: "EDIT",
    entityType: "Store",
    entityId: store.id,
    entityLabel: store.code,
    storeId: store.id,
    before: { name: existing.name, code: existing.code, isActive: existing.isActive },
    after: { name: store.name, code: store.code, isActive: store.isActive },
  });

  return NextResponse.json({ store });
}

export async function DELETE(req: NextRequest) {
  const user = await getSessionUser();
  if (!user || user.role !== "OWNER") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id wajib" }, { status: 400 });

  const existing = await prisma.store.findUnique({ where: { id } });
  if (!existing || !existing.isActive) return NextResponse.json({ error: "Toko tidak ditemukan" }, { status: 404 });

  await prisma.store.update({ where: { id }, data: { isActive: false } });

  await logAudit({
    actor: user,
    action: "DELETE",
    entityType: "Store",
    entityId: existing.id,
    entityLabel: existing.code,
    storeId: existing.id,
    before: { name: existing.name, code: existing.code },
  });

  return NextResponse.json({ ok: true });
}
