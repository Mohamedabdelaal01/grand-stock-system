import { expect, test } from "@playwright/test";
import { addContractLine, go, login, sql, uniq } from "./helpers";

/** Owner 2026-12-18: the wood division's daily limit (10 sets), its queue and the earliest delivery. */
test("wood factory sees today's load and the queue, moves a request up; sales sees the earliest delivery", async ({ browser }) => {
  const wood = await login(browser, "factory.wood");
  await go(wood, "/factory", "main");
  // Friday is the factory's day off: the card says so instead of today's load.
  const summary = wood.getByTestId("schedule-summary-WOOD").filter({ visible: true });
  await expect(summary).toContainText(/من 10 طقم|النهارده إجازة/);
  await summary.click();
  await expect(wood).toHaveURL(/\/factory\/schedule/);
  const schedule = wood.getByTestId("schedule-WOOD").filter({ visible: true });
  await expect(schedule).toContainText("الطاقة 10 طقم في اليوم");
  await expect(schedule).toContainText("من 10 طقم");
  const items = schedule.locator("[data-queue]");
  const codes = await items.evaluateAll((els) => els.map((e) => e.getAttribute("data-queue")!));
  expect(codes.length).toBeGreaterThan(0);

  // The last waiting normal request moves up one place.
  const waiting = await sql<{ code: string }>(
    `SELECT pr.code FROM production_requests pr JOIN factory_divisions d ON d.id = pr.division_id
      WHERE d.code = 'WOOD' AND pr.status = 'NEW' AND pr.priority = 'NORMAL'`,
  );
  if (waiting.length >= 2) {
    const normal = codes.filter((c) => waiting.some((w) => w.code === c));
    const last = normal.at(-1)!;
    const prev = normal.at(-2)!;
    await schedule.locator(`[data-queue="${last}"]`).getByRole("button", { name: `قدّم ${last} خطوة` }).click();
    await expect(wood.getByText(`${last} بقى رقم`)).toBeVisible();
    await expect
      .poll(async () => (await schedule.locator("[data-queue]").evaluateAll((els) => els.map((e) => e.getAttribute("data-queue")))).join(","))
      .toContain(`${last},${prev}`);
  }

  // The request page shows its place and planned day.
  await schedule.locator("[data-queue] a").first().click();
  await expect(wood.getByTestId("queue-plan").filter({ visible: true })).toContainText("دوره في المصنع");

  // DECISIONS 101: after the pieces, the review shows the earliest delivery and starts the date on it.
  const sales = await login(browser, "sales.mad");
  await go(sales, "/contracts/new", "#cn");
  await sales.locator("#cn").fill(uniq("CAP"));
  await sales.locator("#cname").fill("عميل المواعيد");
  await sales.locator("#cphone").fill("01012345678");
  await sales.getByRole("button", { name: "التالي: القطع" }).click();
  const [w] = await sql<{ model_id: string; variant_id: string }>(
    `SELECT m.id model_id, v.id variant_id FROM variants v JOIN product_models m ON m.id = v.model_id
       JOIN categories c ON c.id = m.category_id JOIN factory_divisions d ON d.id = c.division_id
       JOIN finishes f ON f.id = v.finish_id
      WHERE d.code = 'WOOD' AND v.is_active AND m.is_active AND f.code NOT LIKE 'C-%' AND f.code <> 'X-OTHER'
        AND EXISTS (SELECT 1 FROM piece_skus ps WHERE ps.variant_id = v.id AND ps.is_active)
      ORDER BY m.code LIMIT 1`,
  );
  await addContractLine(sales, { modelId: w!.model_id, variantId: w!.variant_id, qty: 30 });
  await sales.getByRole("button", { name: "التالي: مراجعة" }).click();
  await expect(sales.getByTestId("earliest-delivery").filter({ visible: true })).toContainText("أقرب ميعاد تسليم متاح");
  const min = await sales.locator("#cpromised").getAttribute("min");
  await expect(sales.locator("#cpromised")).toHaveValue(min!);
});
