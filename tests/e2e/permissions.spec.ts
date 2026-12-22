import { expect, test } from "@playwright/test";
import { login, sql } from "./helpers";

/** Owner 2026-12-16: ADMIN opens an account's tasks, gives one of another role after a warning, and saves. */
test("admin gives a salesman the branch manager's approval after a warning; his menu gets the page", async ({ browser }) => {
  const [u] = await sql<{ id: string; username: string }>("SELECT id, username FROM users WHERE username = 'sales.alx'");
  expect(u, "demo data has sales.alx").toBeTruthy();
  const admin = await login(browser, "demo.admin");
  await admin.goto("/admin/users?role=SALES");
  await admin.locator(`a[href="/admin/users/${u!.id}/permissions"]`).click();
  await expect(admin.getByRole("heading", { name: /صلاحيات/ })).toBeVisible();

  // A task of his role can be turned off; another role's task asks first.
  await expect(admin.getByTestId("perm-contract.create").getByText("من دوره")).toBeVisible();
  await admin.locator("#perm-reservation\\.decide").click();
  const dialog = admin.getByRole("dialog");
  await expect(dialog).toContainText("المهمة دي أصلاً لـمدير فرع");
  await expect(dialog).toContainText("هيعملها على فرعه بس");
  await dialog.getByRole("button", { name: "أيوه افتحها" }).click();
  await expect(admin.locator("#perm-reservation\\.decide")).toBeChecked();
  await admin.getByRole("button", { name: "احفظ (1 تغيير)" }).click();
  await expect(admin.getByText("زيادة عن دوره")).toBeVisible();
  await expect(admin.getByRole("button", { name: "مفيش تغيير" })).toBeVisible();

  const sales = await login(browser, "sales.alx");
  await sales.goto("/more");
  await expect(sales.getByRole("link", { name: "المطلوب مني" })).toBeVisible();

  // Back as it was, so other specs see the demo data unchanged.
  await admin.locator("#perm-reservation\\.decide").click();
  await admin.getByRole("button", { name: "احفظ (1 تغيير)" }).click();
  await expect(admin.getByText("زيادة عن دوره")).toHaveCount(0);
});

test("an account given the company dashboard but not factory quality still opens the dashboard", async ({ browser }) => {
  await sql(`UPDATE users SET perm_denies = array_append(perm_denies, 'quality.view') WHERE username = 'ceo' AND NOT ('quality.view' = ANY(perm_denies))`);
  try {
    const page = await login(browser, "ceo");
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { name: "لوحة الأرقام", level: 1 })).toBeVisible();
    await expect(page.getByText("جودة المصنع")).toHaveCount(0);
  } finally {
    await sql(`UPDATE users SET perm_denies = array_remove(perm_denies, 'quality.view') WHERE username = 'ceo'`);
  }
});
