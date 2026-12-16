import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("nour tries every role from one login, and goes back", async ({ browser }) => {
  const page = await login(browser, "nour");
  const bar = page.getByTestId("role-switcher");
  await expect(bar).toContainText("جرّب كـ:");

  // act as a branch manager → his inbox
  const id = await page.locator("#act-as optgroup[label='مدير فرع'] option").first().getAttribute("value");
  expect(id).toBeTruthy();
  await page.locator("#act-as").selectOption(id!);
  await expect(page).toHaveURL(/\/inbox/);
  await expect(page.getByTestId("role-switcher")).toContainText("بيجرّب كـ:");

  // a sales person → stock
  const sid = await page.locator("#act-as optgroup[label='سيلز'] option").first().getAttribute("value");
  await page.locator("#act-as").selectOption(sid!);
  await expect(page).toHaveURL(/\/stock/);

  // back to nour (admin)
  await page.getByRole("button", { name: "ارجع لحسابي" }).click();
  await expect(page.getByTestId("role-switcher")).toContainText("جرّب كـ:");
  await expect(page.getByTestId("role-switcher")).not.toContainText("بيجرّب");
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin/);
});

test("other accounts don't see the switcher", async ({ browser }) => {
  const page = await login(browser, "demo.admin");
  await page.goto("/admin");
  await expect(page.getByTestId("role-switcher")).toHaveCount(0);
});
