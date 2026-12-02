import { NextResponse } from "next/server";
import { getSessionUser, getAccessibleStoreIds } from "@/lib/rbac";
import { getAvailablePeriods } from "@/lib/availablePeriods";

// T-013 batch 26: periode yang sudah ada data (pesanan / uang / upload berlabel) untuk toko-toko yang
// boleh diakses sesi ini. Dipakai dropdown periode di TopBar. Tidak mengubah hitungan apa pun.
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const storeIds = await getAccessibleStoreIds(user);
  return NextResponse.json(await getAvailablePeriods(storeIds));
}
