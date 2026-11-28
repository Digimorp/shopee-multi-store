// T-013 batch 22: aturan membuat toko (dipakai POST /api/stores). Satu tempat untuk batas & format.

/** Batas toko per akun Admin Toko (Owner tanpa batas). Ubah di sini saja. */
export const MAX_STORES_PER_ADMIN = 10;

export const STORE_NAME_MIN = 2;
export const STORE_NAME_MAX = 60;

/** Pangkas & rapikan spasi nama toko. Mengembalikan pesan error bila tidak valid. */
export function normalizeStoreName(raw: unknown): { name: string } | { error: string } {
  if (typeof raw !== "string") return { error: "Nama toko wajib diisi" };
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name) return { error: "Nama toko wajib diisi" };
  if (name.length < STORE_NAME_MIN) return { error: `Nama toko minimal ${STORE_NAME_MIN} karakter` };
  if (name.length > STORE_NAME_MAX) return { error: `Nama toko maksimal ${STORE_NAME_MAX} karakter` };
  return { name };
}

/** Kode dasar dari nama: huruf kecil, angka, tanda minus; tanpa spasi. */
export function slugStoreCode(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return base || "toko";
}

/** Akhiran pendek acak (4 karakter a-z0-9) untuk kode yang bentrok. */
export function randomCodeSuffix(): string {
  return Math.random().toString(36).slice(2, 6).padEnd(4, "0");
}

export const storeLimitMessage = () => `Batas ${MAX_STORES_PER_ADMIN} toko per akun, hubungi Owner`;
