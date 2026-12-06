import { NextRequest, NextResponse } from "next/server";
import { signIn } from "@/lib/server/auth";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { email, password } = body;
    const result = await signIn(email, password);
    return NextResponse.json({ success: true, mfa: result.mfa, role: result.profile.role });
  } catch (err) {
    console.error("Test signin error:", err);
    return NextResponse.json({ success: false, error: String(err) }, { status: 500 });
  }
}