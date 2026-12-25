import { expect, test } from "@playwright/test";
import { go, login } from "./helpers";

/** Owner 2026-12-21 ("آلة زمن"): the demo can live on a coming day, then go back. */
test("admin moves the system a day ahead, everyone sees the bar, and goes back", async ({ browser }) => {
  const admin = await login(browser, "demo.admin");
  await go(admin, "/admin", "main");
  await admin.getByRole("link", { name: /آلة الزمن/ }).filter({ visible: true }).first().click();
  const form = admin.getByTestId("time-machine-form").filter({ visible: true });
  await expect(admin.getByTestId("time-machine-state").filter({ visible: true })).toContainText("ده النهارده الحقيقي");
  try {
    await form.getByRole("button", { name: "يوم لقدّام" }).click();
    await expect(admin.getByTestId("time-machine-bar").first()).toBeVisible({ timeout: 30_000 });
    await expect(admin.getByTestId("time-machine-state").filter({ visible: true })).toContainText("قدّام بـ 1 يوم");
    const sales = await login(browser, "sales.fsl");
    await expect(sales.getByTestId("time-machine-bar").first()).toBeVisible();
    await expect(sales.getByTestId("time-machine-bar").first().getByRole("link", { name: "غيّر اليوم" })).toHaveCount(0);
  } finally {
    await go(admin, "/admin/time-machine", "main");
    await admin.getByTestId("time-machine-form").filter({ visible: true }).getByRole("button", { name: "رجّع للنهارده الحقيقي" }).click();
    await expect(admin.getByTestId("time-machine-bar")).toHaveCount(0, { timeout: 30_000 });
  }
});
