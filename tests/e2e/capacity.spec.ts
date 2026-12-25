import { expect, test, type Page } from "@playwright/test";
import { addContractLine, go, inDays, login, sql, uniq } from "./helpers";

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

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

/** DECISIONS 125: the earliest day waits behind the upholstery supplier that makes the model. */
test("sales sees a later earliest day when the model's supplier is busy with the order", async ({ browser }) => {
  const [m] = await sql<{ model_id: string; code: string; variant_id: string }>(
    `SELECT m.id model_id, m.code, v.id variant_id FROM variants v JOIN product_models m ON m.id = v.model_id
       JOIN categories c ON c.id = m.category_id JOIN factory_divisions d ON d.id = c.division_id
       JOIN finishes f ON f.id = v.finish_id
      WHERE d.code = 'UPH' AND v.is_active AND m.is_active AND m.default_supplier IS NULL AND f.code NOT LIKE 'C-%' AND f.code <> 'X-OTHER'
        AND EXISTS (SELECT 1 FROM piece_skus ps WHERE ps.variant_id = v.id AND ps.is_active)
      ORDER BY m.code LIMIT 1`,
  );
  expect(m).toBeTruthy();
  // The upholstery manager names the supplier who makes the model (حمزه: 6 sets a week).
  const uph = await login(browser, "factory.uph");
  const setSupplier = async (value: string, shown: string) => {
    await go(uph, "/catalog", "main");
    const row = uph.locator("li", { has: uph.getByTestId(`model-supplier-${m!.code}`) }).filter({ visible: true }).first();
    await row.getByRole("button", { name: "تعديل", exact: true }).first().click();
    const dialog = uph.getByRole("dialog");
    await dialog.locator("#msup").selectOption(value);
    await dialog.getByRole("button", { name: "احفظ", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(uph.getByTestId(`model-supplier-${m!.code}`).filter({ visible: true })).toHaveText(`المورد: ${shown}`);
  };
  await setSupplier("حمزه", "حمزه");

  const sales = await login(browser, "sales.mad");
  await go(sales, "/contracts/new", "#cn");
  await sales.locator("#cn").fill(uniq("SUP"));
  await sales.locator("#cname").fill("عميل المورد");
  await sales.locator("#cphone").fill("01012345678");
  await sales.getByRole("button", { name: "التالي: القطع" }).click();
  // Twenty sets take him about three weeks: past the 10 upholstery days.
  await addContractLine(sales, { modelId: m!.model_id, variantId: m!.variant_id, qty: 20 });
  await sales.getByRole("button", { name: "التالي: مراجعة" }).click();
  await expect(sales.getByTestId("earliest-delivery").filter({ visible: true })).toContainText("أقرب ميعاد تسليم متاح");
  await expect(sales.getByTestId("earliest-why").filter({ visible: true })).toContainText("المورد (حمزه) هيخلّص القطع دي يوم");
  const min = (await sales.locator("#cpromised").getAttribute("min"))!;
  expect(min > inDays(10)).toBe(true);
  await shot(sales, "01-earliest-day-supplier");
  await sales.context().close();

  // Back as it was, so later specs still pick the supplier by hand.
  await setSupplier("", "بيتختار في كل طلب");
  await uph.context().close();
});

/** DECISIONS 125: a contract's date can't come before what its unfinished work allows. */
test("branch manager: the date dialog shows the earliest day and refuses an earlier one", async ({ browser }) => {
  const [c] = await sql<{ id: string; branch: string; promised: string }>(
    `SELECT c.id, l.code branch, to_char(c.promised_delivery_date, 'YYYY-MM-DD') promised
       FROM contracts c JOIN locations l ON l.id = c.branch_id
      WHERE c.status = 'OPEN' AND c.promised_delivery_date > current_date + 12
        AND EXISTS (SELECT 1 FROM production_requests p WHERE p.contract_id = c.id AND p.status = 'NEW')
      ORDER BY c.promised_delivery_date DESC LIMIT 1`,
  );
  expect(c).toBeTruthy();
  const bm = await login(browser, `bm.${c!.branch.toLowerCase()}`);
  await go(bm, `/contracts/${c!.id}`, "main");
  const open = async () => {
    await bm.getByRole("button", { name: "غيّر الميعاد" }).filter({ visible: true }).first().click();
    const dialog = bm.getByRole("dialog");
    await expect(dialog.getByTestId("date-floor")).toContainText("أقرب ميعاد ممكن");
    return dialog;
  };
  let dialog = await open();
  const min = (await dialog.locator("#pd").getAttribute("min"))!;
  expect(min > inDays(0)).toBe(true);
  expect(min <= c!.promised).toBe(true);
  // Tomorrow is before what the unstarted work allows: the server says the day and why.
  await dialog.locator("#pd").fill(inDays(1));
  await dialog.locator("#pr").fill("العميل عايز يستلم بدري");
  await dialog.getByRole("button", { name: "احفظ", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("أقرب ميعاد ممكن للعقد ده");
  await shot(bm, "02-date-floor");
  // The day shown is accepted.
  await dialog.locator("#pd").fill(min);
  await dialog.getByRole("button", { name: "احفظ", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(bm.getByText("الميعاد اتغيّر").first()).toBeVisible();
  // Back to the customer's own day (later is never limited), so the demo data stays as it was.
  if (min !== c!.promised) {
    dialog = await open();
    await dialog.locator("#pd").fill(c!.promised);
    await dialog.locator("#pr").fill("رجع للميعاد الأصلي");
    await dialog.getByRole("button", { name: "احفظ", exact: true }).click();
    await expect(dialog).toBeHidden();
  }
  await bm.context().close();
});
