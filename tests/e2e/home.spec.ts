import { expect, test, type Page } from "@playwright/test";
import { login, openFold, sql } from "./helpers";

/** Owner 2026-12-22 (DECISIONS 123): every role opens on one simple page, and no menu link is dead. */
const ROLES = ["sales.nsr", "bm.nsr", "warehouse", "counter", "factory.uph", "factory.wood", "ceo", "demo.admin"];

const hrefs = (page: Page, scope: string) =>
  page.locator(`${scope} a[href^="/"]`).evaluateAll((els) => [...new Set(els.map((e) => e.getAttribute("href")!))]);

for (const username of ROLES) {
  test(`${username}: opens on «الرئيسية», and every link of the home, the menu and the help opens`, async ({ browser }) => {
    const page = await login(browser, username);
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByRole("heading", { name: /^أهلاً/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: /مستنيك دلوقتي/ })).toBeVisible();
    // Four daily pages at most, then «المزيد».
    const tabs = page.getByRole("navigation", { name: "التنقل" }).getByRole("link");
    expect(await tabs.count()).toBeLessThanOrEqual(5);
    await expect(tabs.last()).toHaveText("المزيد");

    const links = new Set(await hrefs(page, "body"));
    await page.goto("/more");
    for (const h of await hrefs(page, "main")) links.add(h);
    await page.goto("/help");
    const questions = page.getByTestId("help").locator("details");
    expect(await questions.count()).toBeGreaterThan(0);
    await questions.first().locator("summary").click();
    await expect(questions.first().getByRole("listitem").first()).toBeVisible();
    for (const h of await hrefs(page, "main")) links.add(h);

    const bad: string[] = [];
    for (const h of links) {
      const res = await page.goto(h);
      const h1 = page.getByRole("heading", { level: 1 }).filter({ visible: true }).first();
      await h1.waitFor({ timeout: 10_000 }).catch(() => undefined);
      const title = await h1.innerText().catch(() => "no title");
      if (!res?.ok() || /^(حصلت مشكلة|الصفحة دي مش موجودة|no title)$/.test(title)) bad.push(`${h}: ${res?.status()} ${title}`);
    }
    expect(bad).toEqual([]);
  });
}

test("the side menu on a computer: daily pages in sight, the rest folded in «حاجات تانية»", async ({ browser }) => {
  const page = await login(browser, "warehouse", { desktop: true });
  const daily = page.getByTestId("nav-daily");
  await expect(daily.getByRole("link")).toHaveCount(5);
  const rare = page.getByTestId("nav-rare");
  await expect(rare).toBeHidden();
  await page.getByRole("button", { name: "حاجات تانية" }).click();
  await rare.getByRole("link", { name: "الصيانة" }).click();
  await expect(page).toHaveURL(/\/maintenance/);
  // It stays open on one of its own pages, with that page lit.
  await expect(rare.getByRole("link", { name: "الصيانة" })).toHaveAttribute("aria-current", "page");
});

test("a contract says where it is and offers the branch manager his next step on top", async ({ browser }) => {
  const [c] = await sql<{ id: string; branch: string }>(
    `SELECT c.id, l.code branch FROM contracts c JOIN locations l ON l.id = c.branch_id
      JOIN reservations r ON r.contract_id = c.id
      WHERE c.status = 'OPEN' AND r.status = 'PENDING' AND r.approver_location_id IS NULL AND r.hold_expires_at > now() + interval '10 minutes'
      ORDER BY c.created_at DESC LIMIT 1`,
  );
  expect(c).toBeTruthy();
  const bm = await login(browser, `bm.${c!.branch.toLowerCase()}`);
  await bm.goto(`/contracts/${c!.id}`);
  const step = bm.getByTestId("contract-step").filter({ visible: true });
  await expect(step).toContainText("مستني موافقة مدير الفرع");
  await expect(step.getByRole("button", { name: "وافق" })).toBeVisible();
  await expect(step.getByRole("button", { name: "ارفض" })).toBeVisible();
  await openFold(bm, "الحجوزات");

  const sales = await login(browser, `sales.${c!.branch.toLowerCase()}`);
  await sales.goto("/contracts?waiting=1");
  await sales.locator(`a[href="/contracts/${c!.id}"]`).filter({ visible: true }).click();
  await expect(sales.getByTestId("contract-step").filter({ visible: true })).toContainText("مش مطلوب منك حاجة");
});
