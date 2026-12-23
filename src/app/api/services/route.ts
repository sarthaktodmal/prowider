import { NextResponse } from "next/server";
import { getServices } from "@/lib/dashboard";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const services = await getServices();
    return NextResponse.json({ services });
  } catch (error) {
    console.error("Failed to fetch services:", error);
    return NextResponse.json(
      { error: "Unable to load services." },
      { status: 500 }
    );
  }
}
