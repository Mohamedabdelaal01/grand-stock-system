import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("nour tries every role from one login, and goes back", async ({ browser }) => {
  const page = await login(browser, "nour");
  const bar = page.getByTestId("role-switcher");
  await expect(bar).toContainText("جرّب كـ:");

  // act as a branch manager → his home page
  const id = await page.locator("#act-as optgroup[label='مدير فرع'] option").first().getAttribute("value");
  expect(id).toBeTruthy();
  await page.locator("#act-as").selectOption(id!);
  await expect(page).toHaveURL(/\/home/);
  await expect(page.getByTestId("role-switcher")).toContainText("شغال مكان:");

  // a sales person → his own
  const sid = await page.locator("#act-as optgroup[label='سيلز'] option").first().getAttribute("value");
  await page.locator("#act-as").selectOption(sid!);
  await expect(page.getByRole("link", { name: "عقودي" }).filter({ visible: true }).first()).toBeVisible();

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

test("the CEO works in place of a branch manager; the log names the CEO", async ({ browser }) => {
  const page = await login(browser, "ceo");
  const bar = page.getByTestId("role-switcher");
  await expect(bar).toContainText("اشتغل مكان:");
  // only branch managers are offered
  const groups = await page.locator("#act-as optgroup").evaluateAll((gs) => gs.map((g) => g.getAttribute("label")));
  expect(groups).toEqual(["مدير فرع"]);
  const id = await page.locator("#act-as optgroup[label='مدير فرع'] option").first().getAttribute("value");
  await page.locator("#act-as").selectOption(id!);
  await expect(page).toHaveURL(/\/home/);
  await expect(page.getByTestId("role-switcher")).toContainText("شغال مكان:");
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/03-ceo-as-branch-manager.png` });
  await page.getByRole("button", { name: "ارجع لحسابي" }).click();
  await expect(page).toHaveURL(/\/home/);
  await expect(page.getByTestId("role-switcher")).toContainText("اشتغل مكان:");
  await page.goto("/audit");
  await expect(page.getByText("بدأ يشتغل مكان حساب تاني").first()).toBeVisible();
});
