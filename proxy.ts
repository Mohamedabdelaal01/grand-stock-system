import { NextResponse, type NextRequest } from "next/server";
import { railwayRedirect } from "@/domain/site/redirect";

/** Sends visitors of the *.up.railway.app address to the production domain (Phase A). */
export function proxy(req: NextRequest) {
  const to = railwayRedirect({
    host: req.headers.get("x-forwarded-host") ?? req.headers.get("host"),
    pathname: req.nextUrl.pathname,
    search: req.nextUrl.search,
    appUrl: process.env.APP_URL,
    enabled: process.env.DOMAIN_REDIRECT_ENABLED === "true",
  });
  return to ? NextResponse.redirect(to, 308) : NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|brand/).*)"],
};
