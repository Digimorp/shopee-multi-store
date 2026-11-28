import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";

// T-013 batch 22: Admin Toko menambah tokonya sendiri.
// Alur sesi ASLI (authOptions.jwt -> refreshTokenAccess -> session -> getSessionUser), rbac ASLI,
// productAccess ASLI, route /api/stores ASLI. Hanya Prisma = DB kecil di memori dengan $transaction
// yang mengembalikan keadaan bila gagal (supaya atomik bisa dites).
const { db, cookieToken, failUserStoreCreate } = vi.hoisted(() => ({
  db: {
    users: [] as any[],
    stores: [] as any[],
    userStores: [] as any[],
    audits: [] as any[],
    seq: 0,
  },
  cookieToken: { current: null as any },
  failUserStoreCreate: { on: false },
}));

function makeClient() {
  const unique = () => Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
  const nameEq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const pick = (row: any, select?: any) =>
    select ? Object.fromEntries(Object.keys(select).filter((k) => select[k]).map((k) => [k, row[k]])) : { ...row };
  return {
    user: {
      findUnique: async ({ where }: any) => {
        const u = db.users.find((x) => x.id === where.id);
        if (!u) return null;
        return { ...u, storeAccess: db.userStores.filter((us) => us.userId === u.id).map((us) => ({ storeId: us.storeId })) };
      },
    },
    store: {
      findMany: async ({ where }: any = {}) =>
        db.stores
          .filter((s) => (where?.isActive === undefined || s.isActive === where.isActive) && (!where?.id?.in || where.id.in.includes(s.id)))
          .map((s) => ({ ...s })),
      findUnique: async ({ where, select }: any) => {
        const s = db.stores.find((x) => (where.id ? x.id === where.id : x.code === where.code));
        return s ? pick(s, select) : null;
      },
      findFirst: async ({ where, select }: any) => {
        const uid = where.admins.some.userId;
        const s = db.stores.find(
          (x) => nameEq(x.name, where.name.equals) && db.userStores.some((us) => us.userId === uid && us.storeId === x.id)
        );
        return s ? pick(s, select) : null;
      },
      create: async ({ data, select }: any) => {
        if (db.stores.some((s) => s.code === data.code)) throw unique();
        const s = { id: `st${++db.seq}`, isActive: true, ...data };
        db.stores.push(s);
        return pick(s, select);
      },
      update: async ({ where, data }: any) => Object.assign(db.stores.find((s) => s.id === where.id), data),
    },
    userStore: {
      count: async ({ where }: any) => db.userStores.filter((us) => us.userId === where.userId).length,
      create: async ({ data }: any) => {
        if (failUserStoreCreate.on) throw new Error("DB putus");
        db.userStores.push({ ...data });
        return data;
      },
    },
    auditLog: { create: async ({ data }: any) => (db.audits.push(data), data) },
  };
}

vi.mock("@/lib/prisma", () => {
  const client: any = makeClient();
  client.$transaction = async (fn: any) => {
    const snap = JSON.stringify({ stores: db.stores, userStores: db.userStores });
    try {
      return await fn(client);
    } catch (e) {
      const s = JSON.parse(snap);
      db.stores = s.stores;
      db.userStores = s.userStores;
      throw e;
    }
  };
  return { prisma: client };
});
vi.mock("next-auth", async (orig) => {
  const actual: any = await orig();
  return {
    ...actual,
    getServerSession: vi.fn(async (opts: any) => {
      if (!cookieToken.current) return null;
      const token = await opts.callbacks.jwt({ token: { ...cookieToken.current } });
      cookieToken.current = token;
      return opts.callbacks.session({ session: { user: { name: token.name, email: token.email }, expires: "2099-01-01" }, token });
    }),
  };
});

import { GET, POST, PUT, DELETE } from "@/app/api/stores/route";
import { assertStoreAccess, getSessionUser } from "@/lib/rbac";
import { productListScope, resolveWriteStore } from "@/lib/productAccess";
import { MAX_STORES_PER_ADMIN, slugStoreCode } from "@/lib/storeCreate";

const req = (body: any, url = "http://t/api/stores") => ({ url, json: async () => body }) as unknown as NextRequest;
const loginAs = (id: string) => {
  const u = db.users.find((x) => x.id === id);
  cookieToken.current = { id, role: u.role, storeIds: [], invalid: false, name: u.name, email: `${id}@lokal.test` };
};
const listIds = async () => ((await (await GET()).json()).stores as any[]).map((s) => s.id);

beforeEach(() => {
  db.users = [
    { id: "owner", name: "Owner", role: "OWNER", isActive: true },
    { id: "adminA", name: "Admin A", role: "ADMIN_TOKO", isActive: true },
    { id: "adminB", name: "Admin B", role: "ADMIN_TOKO", isActive: true },
  ];
  db.stores = [{ id: "old", code: "toko-lama", name: "Toko Lama", isActive: true }];
  db.userStores = [{ userId: "adminB", storeId: "old" }];
  db.audits = [];
  db.seq = 0;
  failUserStoreCreate.on = false;
  cookieToken.current = null;
});

describe("POST /api/stores oleh Admin Toko", () => {
  it("membuat toko + terhubung ke admin itu saja; respons id/code/name; audit tercatat", async () => {
    loginAs("adminA");
    const r = await POST(req({ name: "  Toko   Buku Ceria  ", code: "DIABAIKAN" }));
    expect(r.status).toBe(200);
    const { store } = await r.json();
    expect(store).toEqual({ id: expect.any(String), code: "toko-buku-ceria", name: "Toko Buku Ceria" });
    expect(db.userStores).toContainEqual({ userId: "adminA", storeId: store.id });
    expect(db.userStores.filter((us) => us.storeId === store.id)).toHaveLength(1);
    expect(db.audits).toHaveLength(1);
    expect(db.audits[0]).toMatchObject({ actorId: "adminA", entityType: "Store", entityId: store.id, after: { name: "Toko Buku Ceria" } });
  });

  it("admin B tidak melihat toko admin A; Owner melihat semua", async () => {
    loginAs("adminA");
    const { store } = await (await POST(req({ name: "Toko A1" }))).json();
    expect(await listIds()).toEqual([store.id]);
    loginAs("adminB");
    expect(await listIds()).toEqual(["old"]);
    loginAs("owner");
    expect((await listIds()).sort()).toEqual(["old", store.id].sort());
  });

  it("kode bentrok -> akhiran acak, respons tidak membocorkan toko lain", async () => {
    loginAs("adminA");
    const r = await POST(req({ name: "Toko Lama" })); // kode dasar "toko-lama" sudah dipakai toko admin B
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.store.code).toMatch(/^toko-lama-[a-z0-9]{4}$/);
    expect(Object.keys(body)).toEqual(["store"]);
    expect(body.store.id).not.toBe("old");
  });

  it("nama kembar di admin yang sama -> 409 (beda huruf besar kecil juga); admin lain boleh sama", async () => {
    loginAs("adminA");
    expect((await POST(req({ name: "Toko Sama" }))).status).toBe(200);
    const dup = await POST(req({ name: "toko sama" }));
    expect(dup.status).toBe(409);
    expect((await dup.json()).error).toBe("Kamu sudah punya toko dengan nama ini");
    loginAs("adminB");
    expect((await POST(req({ name: "Toko Sama" }))).status).toBe(200);
  });

  it(`batas ${MAX_STORES_PER_ADMIN} toko per admin; Owner tanpa batas`, async () => {
    loginAs("adminA");
    for (let i = 1; i <= MAX_STORES_PER_ADMIN; i++) expect((await POST(req({ name: `Toko ${i}` }))).status).toBe(200);
    const over = await POST(req({ name: "Toko Kelebihan" }));
    expect(over.status).toBe(409);
    expect((await over.json()).error).toBe(`Batas ${MAX_STORES_PER_ADMIN} toko per akun, hubungi Owner`);
    loginAs("owner");
    for (let i = 1; i <= MAX_STORES_PER_ADMIN + 1; i++) expect((await POST(req({ name: `Owner ${i}` }))).status).toBe(200);
  });

  it("nama terlalu pendek / panjang / kosong -> 400", async () => {
    loginAs("adminA");
    expect((await (await POST(req({ name: " a " }))).json()).error).toBe("Nama toko minimal 2 karakter");
    expect((await POST(req({ name: "x".repeat(61) }))).status).toBe(400);
    expect((await POST(req({}))).status).toBe(400);
    expect(db.stores).toHaveLength(1);
  });

  it("transaksi atomik: UserStore gagal -> toko tidak terbuat", async () => {
    loginAs("adminA");
    failUserStoreCreate.on = true;
    await expect(POST(req({ name: "Toko Gagal" }))).rejects.toThrow("DB putus");
    expect(db.stores.map((s) => s.name)).toEqual(["Toko Lama"]);
    expect(db.userStores).toEqual([{ userId: "adminB", storeId: "old" }]);
    expect(db.audits).toHaveLength(0);
  });

  it("tanpa login -> 401", async () => {
    expect((await POST(req({ name: "Toko X" }))).status).toBe(401);
    expect(db.stores).toHaveLength(1);
  });
});

describe("tetap hanya Owner", () => {
  it("admin tidak bisa DELETE, nonaktifkan, atau mengganti kode toko barunya sendiri", async () => {
    loginAs("adminA");
    const { store } = await (await POST(req({ name: "Toko Saya" }))).json();
    expect((await DELETE(req({}, `http://t/api/stores?id=${store.id}`))).status).toBe(403);
    expect((await PUT(req({ id: store.id, name: "Toko Saya", isActive: false, code: "HACK" }))).status).toBe(200);
    expect(db.stores.find((s) => s.id === store.id)).toMatchObject({ isActive: true, code: "toko-saya" });
    // Menghubungkan admin lain: POST tidak menerima userId; hanya admin pembuat yang terhubung.
    await POST(req({ name: "Toko Kedua", userId: "adminB" }));
    expect(db.userStores.filter((us) => us.userId === "adminB")).toEqual([{ userId: "adminB", storeId: "old" }]);
  });

  it("Owner membuat toko dengan kode sendiri, tanpa auto-link; kode dipakai -> 409", async () => {
    loginAs("owner");
    const r = await POST(req({ name: "Toko Owner", code: "TOKO99" }));
    expect((await r.json()).store.code).toBe("TOKO99");
    expect(db.userStores.some((us) => us.userId === "owner")).toBe(false);
    expect((await POST(req({ name: "Lain", code: "TOKO99" }))).status).toBe(409);
  });
});

describe("akses toko baru tanpa login ulang", () => {
  it("setelah membuat toko, sesi yang sama langsung boleh upload & kelola produk toko itu", async () => {
    loginAs("adminA");
    expect((await getSessionUser())?.storeIds).toEqual([]);
    const { store } = await (await POST(req({ name: "Toko Baru" }))).json();

    const user = (await getSessionUser())!;
    expect(user.storeIds).toEqual([store.id]);
    expect(await assertStoreAccess(user, store.id)).toEqual([store.id]); // dipakai /api/upload & /api/income
    expect(await resolveWriteStore(user, store.id)).toEqual({ storeId: store.id }); // tambah/import produk
    expect(await productListScope(user, store.id)).toEqual({ where: { storeId: store.id } });
    // admin B tetap tidak bisa
    loginAs("adminB");
    expect(await assertStoreAccess((await getSessionUser())!, store.id)).toEqual([]);
  });
});

describe("slugStoreCode", () => {
  it("huruf kecil, angka, minus; tanpa spasi; cadangan 'toko'", () => {
    expect(slugStoreCode("Toko Café #1 Jaya!")).toBe("toko-cafe-1-jaya");
    expect(slugStoreCode("***")).toBe("toko");
  });
});
