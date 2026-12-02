import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/rbac";
import { resolveFilters } from "@/lib/queryFilters";
import { withPeriodError } from "@/lib/periodError";
import { getCekKecocokan } from "@/lib/cekKecocokanDb";

// T-013 batch 27: Bulanan > Cek Kecocokan. Filter Periode + Toko sama dengan Dashboard/Bulanan
// (resolveFilters: ?period=YYYY-MM&storeId=). Admin Toko hanya tokonya (fail-closed). Hanya baca.
export const dynamic = "force-dynamic";

export const GET = withPeriodError(async (req: NextRequest) => {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { storeIds, from, to } = await resolveFilters(req, user);
  if (storeIds.length === 0 && user.role !== "OWNER") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (storeIds.length === 0) return NextResponse.json({ empty: true, summary: { status: "ok", problems: 0 }, checks: [] });

  return NextResponse.json(await getCekKecocokan({ storeIds, from, to }));
});
