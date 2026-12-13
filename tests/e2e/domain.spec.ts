import { expect, test } from "@playwright/test";
import { PASSWORD } from "./helpers";

test("(domain) the session cookie is host-only and health names this deployment", async ({ page, request }) => {
  const cookies: string[] = [];
  page.on("response", async (r) => {
    const h = await r.headerValue("set-cookie");
    if (h?.includes("gs_session=")) cookies.push(h);
  });
  await page.goto("/login");
  await page.locator("#login").fill("sales.fsl");
  await page.locator("#password").fill(PASSWORD);
  await page.locator("button[type=submit]").click();
  await expect(page).not.toHaveURL(/\/login/);
  expect(cookies.length).toBeGreaterThan(0);
  for (const c of cookies) {
    expect(c).not.toMatch(/domain=/i);
    expect(c).toMatch(/httponly/i);
  }

  const health = await (await request.get("/api/health")).json();
  expect(health).toMatchObject({ ok: true, app: "grand-stock" });
  expect(typeof health.build).toBe("string");
});
