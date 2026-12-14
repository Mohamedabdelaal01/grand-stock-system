import { expect, type Browser, type Page } from "@playwright/test";
import { Client } from "pg";

export const PASSWORD = "Demo@2026";

const dbUrl = () => `${process.env.E2E_DATABASE_BASE ?? "postgresql://grand:grand@localhost:5432"}/${process.env.E2E_DATABASE_NAME ?? "grand_e2e"}`;

/** Read-only lookups so a test can pick its data; every change goes through the UI. */
export async function sql<T extends Record<string, unknown>>(q: string, params: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: dbUrl() });
  await c.connect();
  try {
    return (await c.query<T>(q, params)).rows;
  } finally {
    await c.end();
  }
}

export async function login(browser: Browser, username: string): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/login");
  await page.locator("#login").fill(username);
  await page.locator("#password").fill(PASSWORD);
  await page.locator("button[type=submit]").click();
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

/** Click a ConfirmAction trigger, then its confirm button inside the dialog. */
export async function confirm(page: Page, trigger: string | RegExp, confirmLabel: string, scope = page.locator("body")) {
  await scope.getByRole("button", { name: trigger }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: confirmLabel, exact: true }).click();
  await expect(dialog).toBeHidden();
}

/** Type a serial into the scanner's manual box and wait for the result. */
export async function scan(page: Page, serial: string, ok = true) {
  const input = page.locator("#manual-scan");
  await input.fill(serial);
  await page.getByRole("button", { name: "سجّل", exact: true }).click();
  await expect(input).toHaveValue("");
  await expect(page.getByRole("button", { name: "لحظة..." })).toHaveCount(0);
  // Read the result in one DOM snapshot: the last scan of a delivery or transfer closes it, and
  // the refreshed page drops the scanner at any moment.
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          if (!document.querySelector("#manual-scan")) return "closed";
          const box = document.querySelector('[role="status"][aria-live="assertive"] > div');
          return box ? `${box.className} ${box.textContent}` : "";
        }),
      { message: `scan ${serial}` },
    )
    .toMatch(ok ? /bg-success-tint|closed/ : /bg-danger-tint/);
}

/**
 * Navigate and wait until the streamed page has settled: while the loading skeleton is swapped
 * for the page, the same element can briefly exist twice.
 */
export async function go(page: Page, url: string, ready: string) {
  await page.goto(url);
  await expect(page.locator(ready)).toHaveCount(1);
  await page.waitForFunction(() => {
    const ids = [...document.querySelectorAll("[id]")].map((e) => e.id).filter(Boolean);
    return ids.length === new Set(ids).size;
  });
}

export const uniq = (p: string) => `${p}-${Date.now().toString(36).toUpperCase()}`;

/** A minimal valid PDF file. */
export const PDF = { name: "مواصفات.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n") };

/** A Cairo day `n` days from today (YYYY-MM-DD) for date inputs. */
export function inDays(n: number) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date(Date.now() + n * 86400000));
}
