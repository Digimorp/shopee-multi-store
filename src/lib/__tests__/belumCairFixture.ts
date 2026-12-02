// T-013 batch 29: satu fixture bentuk hasil reconcile() untuk tes konsistensi "Selesai, belum cair".
// category/side sudah seperti yang ditentukan reconcile(); Batal tidak pernah muncul di reconcile().
export const wib = (s: string) => new Date(`${s}+07:00`).toISOString();

const base = { productName: "P", completedAt: null as string | null };
export const RECON_FIXTURE = [
  // SELESAI tanpa uang -> belum cair
  { ...base, orderSn: "A1", storeCode: "T01", status: "SELESAI", category: "BELUM_KETEMU", side: "order", estimasi: 100000, orderCreatedAt: wib("2026-10-01T10:00:00"), completedAt: wib("2026-10-05T10:00:00") },
  { ...base, orderSn: "B1", storeCode: "T02", status: "SELESAI", category: "BELUM_KETEMU", side: "order", estimasi: 40000, orderCreatedAt: wib("2026-10-02T10:00:00") },
  // PENDING_SETTLEMENT lama tanpa uang -> ikut
  { ...base, orderSn: "A2", storeCode: "T01", status: "PENDING_SETTLEMENT", category: "BELUM_KETEMU", side: "order", estimasi: 25000, orderCreatedAt: wib("2026-10-03T10:00:00") },
  // SELESAI sudah ada uang (MATCH / SELISIH) -> tidak
  { ...base, orderSn: "A3", storeCode: "T01", status: "SELESAI", category: "MATCH", side: "both", estimasi: 70000, orderCreatedAt: wib("2026-10-04T10:00:00") },
  { ...base, orderSn: "B2", storeCode: "T02", status: "SELESAI", category: "SELISIH", side: "both", estimasi: 9000, orderCreatedAt: wib("2026-10-04T10:00:00") },
  // TRANSIT / RETUR -> N/A (tidak)
  { ...base, orderSn: "A4", storeCode: "T01", status: "TRANSIT", category: "N/A", side: "order", estimasi: 5000, orderCreatedAt: wib("2026-10-05T10:00:00") },
  { ...base, orderSn: "A5", storeCode: "T01", status: "RETUR", category: "N/A", side: "order", estimasi: 6000, orderCreatedAt: wib("2026-10-05T10:00:00") },
  // uang tanpa pesanan (sisi income) -> tidak
  { ...base, orderSn: "X9", storeCode: "T01", productName: "-", status: "SELESAI", category: "BELUM_KETEMU", side: "income", estimasi: 0, orderCreatedAt: null as string | null },
];
