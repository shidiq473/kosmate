import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { createRouteSupabaseClient } from "@/lib/supabase/route";

/**
 * Endpoint POST logout untuk kebutuhan non-Server-Action atau form action standar.
 * Menggunakan HTTP 303 agar browser selalu berpindah ke GET /login?signedOut=1.
 */
export async function POST(request: NextRequest) {
  const { supabase, applyToResponse } = createRouteSupabaseClient(request);

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    await supabase.auth.signOut();
  }

  revalidatePath("/", "layout");

  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set("signedOut", "1");

  return applyToResponse(NextResponse.redirect(loginUrl, { status: 303 }));
}
