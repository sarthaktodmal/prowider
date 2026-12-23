import { NextRequest, NextResponse } from "next/server";
import { getDashboardData, getServices } from "@/lib/dashboard";
import { getEventVersion } from "@/lib/events";

export const dynamic = "force-dynamic";

function parsePagesParam(raw: string | null): Record<number, number> {
  const pages: Record<number, number> = {};
  if (!raw) return pages;

  for (const pair of raw.split(",")) {
    const [idStr, pageStr] = pair.split(":");
    const id = Number(idStr);
    const page = Number(pageStr);
    if (Number.isInteger(id) && id > 0 && Number.isInteger(page) && page > 0) {
      pages[id] = page;
    }
  }
  return pages;
}

export async function GET(req: NextRequest) {
  try {
    const search = req.nextUrl.searchParams.get("search") ?? "";
    const serviceCode = req.nextUrl.searchParams.get("service") ?? "";
    const limitParam = Number(req.nextUrl.searchParams.get("limit") ?? 5);
    const limit = Number.isInteger(limitParam) && limitParam > 0 ? limitParam : 5;
    const pages = parsePagesParam(req.nextUrl.searchParams.get("pages"));

    const [providers, services, eventVersion] = await Promise.all([
      getDashboardData({ search, serviceCode, limit, pages }),
      getServices(),
      getEventVersion(),
    ]);

    return NextResponse.json({
      providers,
      services,
      eventVersion,
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Dashboard load failed:", error);
    return NextResponse.json(
      { error: "Failed to load dashboard data." },
      { status: 500 }
    );
  }
}
