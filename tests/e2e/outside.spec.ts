import { expect, test, type Page } from "@playwright/test";
import { addContractLine, confirm, go, login, pickPromised, sql, uniq } from "./helpers";

/** SHOTS_DIR=… saves the screens shown to the owner. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png`, fullPage: true });
};

/**
 * Owner 2026-12-21 (DECISIONS 119): no «لون خاص» in the contract form; a «تصنيع» line (made and
 * handed over by the old system) pushes the whole contract to 30 days and takes room in the wood
 * queue until the factory presses «خلصت»; «من المعرض – خارج السيستم» names another showroom.
 */
test("sales adds «تصنيع» and «من المعرض» lines; the wood factory counts the set and presses «خلصت»", async ({ browser }) => {
  const sales = await login(browser, "sales.mad");
  await go(sales, "/contracts/new", "#cn");
  const number = uniq("OUT");
  await sales.locator("#cn").fill(number);
  await sales.locator("#cname").fill("عميل التصنيع الخاص");
  await sales.locator("#cphone").fill("01012345678");
  await sales.getByRole("button", { name: "التالي: القطع" }).click();

  const [w] = await sql<{ model_id: string; variant_id: string }>(
    `SELECT m.id model_id, v.id variant_id FROM variants v JOIN product_models m ON m.id = v.model_id
       JOIN categories c ON c.id = m.category_id JOIN factory_divisions d ON d.id = c.division_id
       JOIN finishes f ON f.id = v.finish_id
      WHERE d.code = 'UPH' AND v.is_active AND m.is_active AND f.code NOT LIKE 'C-%' AND f.code <> 'X-OTHER'
        AND EXISTS (SELECT 1 FROM piece_skus ps WHERE ps.variant_id = v.id AND ps.is_active)
      ORDER BY m.code LIMIT 1`,
  );
  // The finish list offers no «لون خاص» any more.
  const [m] = await sql<{ code: string }>("SELECT code FROM product_models WHERE id = $1", [w!.model_id]);
  await sales.locator("#model-search").fill(m!.code);
  await sales.locator(`[role="option"][data-model-id="${w!.model_id}"]`).click();
  await expect(sales.getByTestId("draft").last().locator('select[id^="finish-"] option', { hasText: "لون خاص" })).toHaveCount(0);
  await sales.getByRole("button", { name: /^شيل / }).click();
  await addContractLine(sales, { modelId: w!.model_id, variantId: w!.variant_id, qty: 1 });

  const [bed] = await sql<{ id: string }>("SELECT id FROM categories WHERE name_ar = 'غرف نوم'");
  await sales.getByRole("radio", { name: "تصنيع" }).click();
  await sales.locator("#out-cat").selectOption(bed!.id);
  await sales.getByTestId("outside-form").getByText("قطع", { exact: true }).click();
  const pieces = sales.getByTestId("outside-pieces");
  await pieces.getByRole("checkbox", { name: "سرير", exact: true }).check();
  await pieces.getByLabel("عدد كومود", { exact: true }).fill("2");
  await sales.locator("#out-note").fill("سرير لون جوز غامق");
  await shot(sales, "01-add-made");
  await sales.getByTestId("outside-form").getByRole("button", { name: "ضيف للعقد" }).click();

  const [hlw] = await sql<{ id: string }>("SELECT id FROM locations WHERE code = 'HLW'");
  const [living] = await sql<{ id: string }>("SELECT id FROM categories WHERE name_ar = 'انتريهات'");
  await sales.getByRole("radio", { name: "من المعرض – خارج السيستم" }).click();
  await sales.locator("#out-cat").selectOption(living!.id);
  await sales.locator("#out-place").selectOption(hlw!.id);
  // A displayed set goes whole; the contract has «تصنيع», so it is made again (no choice offered).
  await expect(sales.getByTestId("outside-form").getByText("طقم ولا قطع؟")).toHaveCount(0);
  await expect(sales.getByTestId("outside-form").getByText("ياخد المعروض")).toHaveCount(0);
  await expect(sales.getByTestId("outside-form")).toContainText("بيتعمله طقم جديد زيه (15 يوم)");
  await sales.locator("#out-note").fill("انتريه هزاز معروض");
  await shot(sales, "08-add-display");
  await sales.getByTestId("outside-form").getByRole("button", { name: "ضيف للعقد" }).click();
  await expect(sales.getByTestId("outside-line")).toHaveCount(2);
  await expect(sales.getByTestId("outside-line").first()).toContainText("سرير × 1، كومود × 2");
  await expect(sales.getByTestId("outside-line").last()).toContainText("طقم × 1");
  await shot(sales, "02-lines");

  await sales.getByRole("button", { name: "التالي: مراجعة" }).click();
  await expect(sales.getByText(/علشان فيه تصنيع خاص \(30 يوم\)/)).toBeVisible();
  const min = (await sales.locator("#cpromised").getAttribute("min"))!;
  const days = Math.round((Date.parse(min) - Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date()))) / 86400000);
  expect(days).toBe(30);
  // The contract has «تصنيع», so the displayed piece is made again for the customer (not held).
  await expect(sales.getByTestId("outside-review")).toContainText("زي المعروض في فرع حلوان");
  await shot(sales, "03-review");
  await sales.getByRole("button", { name: "ابعت لمدير الفرع" }).click();
  await expect(sales).toHaveURL(/\/contracts\/[0-9a-f-]+/);
  await expect(sales.getByTestId("contract-outside").filter({ visible: true })).toContainText("سرير لون جوز غامق");
  await shot(sales, "04-contract");

  // The wood factory counts a fifth of a set per piece and finishes it.
  const wood = await login(browser, "factory.wood");
  await go(wood, "/factory", "main");
  const sheet = wood.getByTestId("outside-made").filter({ visible: true });
  await expect(sheet.getByRole("heading", { name: "طلبات المخصوص" })).toBeVisible();
  await expect(wood.getByRole("heading", { name: "طلبات الفروع الاستاندر" }).filter({ visible: true })).toBeVisible();
  const row = sheet.getByTestId(`outside-row-${number}`);
  await expect(row).toContainText("0.6");
  await expect(row).toContainText("سرير × 1، كومود × 2");
  await shot(wood, "05-factory");
  await confirm(wood, "خلصت", "أيوه خلص", row);
  await expect(wood.getByText("اتسجّل إنه خلص")).toBeVisible();
  await expect(sheet.getByTestId(`outside-row-${number}`)).toContainText("المصنع خلّصه");

  // The warehouse records it arrived («وصل المخزن»): only then is the contract ready.
  const wm = await login(browser, "warehouse");
  await go(wm, "/warehouse", "main");
  const coming = wm.getByTestId(`outside-coming-${number}`).filter({ visible: true });
  await expect(coming).toContainText("سرير × 1، كومود × 2");
  await shot(wm, "09-warehouse-arrived");
  await confirm(wm, "وصل المخزن", "وصل", coming);
  await expect(wm.getByText("اتسجّل إنه وصل المخزن")).toBeVisible();
  const [arr] = await sql<{ n: number }>(
    "SELECT count(*)::int n FROM contract_outside_items o JOIN contracts c ON c.id = o.contract_id WHERE c.contract_number = $1 AND o.arrived_at IS NOT NULL",
    [number],
  );
  expect(arr!.n).toBe(1);

  // «طلبات التصنيع» has a «طلبات المخصوص» tab with the contract number.
  await go(sales, "/production?kind=outside", "main");
  await expect(sales.getByRole("link", { name: /طلبات المخصوص/ }).filter({ visible: true })).toHaveAttribute("aria-current", "page");
  await expect(sales.locator("main").filter({ visible: true })).toContainText(number);
  await shot(sales, "07-requests-special");
});

/** A contract that is all outside lines is closed from its page once it was handed over. */
test("a contract with only «من المعرض» is closed with «اتسلّم للعميل»", async ({ browser }) => {
  const bm = await login(browser, "bm.mad");
  await go(bm, "/contracts/new", "#cn");
  const number = uniq("OUTD");
  await bm.locator("#cn").fill(number);
  await bm.locator("#cname").fill("عميل المعروض");
  await bm.locator("#cphone").fill("01012345678");
  await bm.getByRole("button", { name: "التالي: القطع" }).click();
  const [living] = await sql<{ id: string }>("SELECT id FROM categories WHERE name_ar = 'انتريهات'");
  await bm.getByRole("radio", { name: "من المعرض – خارج السيستم" }).click();
  await bm.locator("#out-cat").selectOption(living!.id);
  await bm.locator("#out-qty").fill("1");
  await bm.locator("#out-note").fill("ركنة معروضة موديل قديم");
  await bm.getByTestId("outside-form").getByRole("button", { name: "ضيف للعقد" }).click();
  await bm.getByRole("button", { name: "التالي: مراجعة" }).click();
  await pickPromised(bm, 3);
  await bm.getByRole("button", { name: /سجّل/ }).first().click();
  await expect(bm).toHaveURL(/\/contracts\/[0-9a-f-]+/);
  const page = bm.locator("main").filter({ visible: true });
  await expect(page.getByTestId("contract-outside")).toContainText("ركنة معروضة");
  await shot(bm, "06-outside-only");
  await expect(page.getByText("من المخزون")).toHaveCount(0);
  await confirm(bm, "اتسلّم للعميل", "اتسلّم", bm.getByTestId("outside-hand-over").filter({ visible: true }));
  await expect(bm.getByText("العقد اتقفل — اتسلّم للعميل")).toBeVisible();
  const [row] = await sql<{ status: string; handed: boolean }>(
    "SELECT c.status, o.handed_over_at IS NOT NULL handed FROM contracts c JOIN contract_outside_items o ON o.contract_id = c.id WHERE c.contract_number = $1",
    [number],
  );
  expect(row).toEqual({ status: "DELIVERED", handed: true });
});

/** DECISIONS 124: the branch manager changes the custom work of an open contract from «عدّل العقد». */
test("«عدّل العقد» takes a «تصنيع» line off and adds another in one save", async ({ browser }) => {
  const bm = await login(browser, "bm.mad");
  await go(bm, "/contracts/new", "#cn");
  const number = uniq("OUTE");
  await bm.locator("#cn").fill(number);
  await bm.locator("#cname").fill("عميل غيّر التصنيع");
  await bm.locator("#cphone").fill("01012345678");
  await bm.getByRole("button", { name: "التالي: القطع" }).click();
  const [bed] = await sql<{ id: string }>("SELECT id FROM categories WHERE name_ar = 'غرف نوم'");
  await bm.getByRole("radio", { name: "تصنيع" }).click();
  await bm.locator("#out-cat").selectOption(bed!.id);
  await bm.locator("#out-note").fill("غرفة نوم لون جوز");
  await bm.getByTestId("outside-form").getByRole("button", { name: "ضيف للعقد" }).click();
  await bm.getByRole("button", { name: "التالي: مراجعة" }).click();
  await pickPromised(bm, 45);
  await bm.getByRole("button", { name: /سجّل/ }).first().click();
  await expect(bm).toHaveURL(/\/contracts\/[0-9a-f-]{36}/);
  const id = /contracts\/([0-9a-f-]{36})/.exec(bm.url())![1]!;

  await go(bm, `/contracts/${id}/edit`, "main");
  const old = bm.locator("[data-edit-outside]").filter({ visible: true });
  await expect(old).toContainText("غرفة نوم لون جوز");
  await old.getByRole("button", { name: "شيل" }).click();
  await bm.getByRole("radio", { name: "تصنيع" }).click();
  await bm.locator("#out-cat").selectOption(bed!.id);
  await bm.locator("#out-note").fill("غرفة نوم لون أبيض");
  await bm.getByTestId("outside-form").getByRole("button", { name: "ضيف للعقد" }).click();
  await expect(bm.getByTestId("edit-outside-new")).toContainText("غرفة نوم لون أبيض");
  await bm.locator("#ereason").fill("العميل غيّر اللون");
  await shot(bm, "10-edit-outside");
  await bm.getByRole("button", { name: "التالي: مراجعة" }).click();
  await expect(bm.getByTestId("edit-outside-off")).toContainText("غرفة نوم لون جوز");
  await expect(bm.getByTestId("edit-outside-add")).toContainText("غرفة نوم لون أبيض");
  await shot(bm, "11-edit-outside-review");
  await bm.getByRole("button", { name: "احفظ التعديل" }).click();
  await expect(bm).toHaveURL(new RegExp(`/contracts/${id}(\\?|$)`));
  const page = bm.locator("main").filter({ visible: true });
  // The line taken off stays on the page as «اتلغى»; the new one is the factory's.
  const lines = page.getByTestId("contract-outside").locator("li");
  await expect(lines.filter({ hasText: "غرفة نوم لون جوز" })).toContainText("اتلغى");
  await expect(lines.filter({ hasText: "غرفة نوم لون أبيض" })).toContainText("في المصنع");
  const rows = await sql<{ note: string; status: string }>("SELECT note, status FROM contract_outside_items WHERE contract_id = $1 ORDER BY created_at", [id]);
  expect(rows).toEqual([
    { note: "غرفة نوم لون جوز", status: "CANCELLED" },
    { note: "غرفة نوم لون أبيض", status: "OPEN" },
  ]);
  await shot(bm, "12-contract-after-edit");
  await bm.context().close();
});

/** DECISIONS 126: a set from another showroom's floor waits for the company manager's button. */
test("a set from another showroom's floor is taken only after the CEO approves", async ({ browser }) => {
  const [living] = await sql<{ id: string }>("SELECT id FROM categories WHERE name_ar = 'انتريهات'");
  const [hlw] = await sql<{ id: string; name_ar: string }>("SELECT id, name_ar FROM locations WHERE code = 'HLW'");
  const bm = await login(browser, "bm.mad");
  const main = bm.locator("main").filter({ visible: true });
  const register = async (note: string) => {
    await go(bm, "/contracts/new", "#cn");
    const number = uniq("FLR");
    await bm.locator("#cn").fill(number);
    await bm.locator("#cname").fill("عميل المعروض");
    await bm.locator("#cphone").fill("01012345678");
    await bm.getByRole("button", { name: "التالي: القطع" }).click();
    await bm.getByRole("radio", { name: "من المعرض – خارج السيستم" }).click();
    await bm.locator("#out-cat").selectOption(living!.id);
    await expect(bm.getByTestId("floor-note")).toHaveCount(0); // his own showroom
    await bm.locator("#out-place").selectOption(hlw!.id);
    await expect(bm.getByTestId("floor-note")).toBeVisible();
    await bm.locator("#out-qty").fill("1");
    await bm.locator("#out-note").fill(note);
    await bm.getByTestId("outside-form").getByRole("button", { name: "ضيف للعقد" }).click();
    await bm.getByRole("button", { name: "التالي: مراجعة" }).click();
    await expect(bm.getByTestId("outside-review")).toContainText("مستني موافقة مدير الشركة");
    await pickPromised(bm, 3);
    await bm.getByRole("button", { name: /سجّل/ }).first().click();
    await expect(bm).toHaveURL(/\/contracts\/[0-9a-f-]+/);
    await expect(main.getByTestId("contract-outside")).toContainText("مستني موافقة مدير الشركة");
    await expect(main.getByTestId("outside-hand-over")).toHaveCount(0);
    return { number, url: new URL(bm.url()).pathname };
  };
  const yes = await register("ركنة رمادي معروضة");
  await shot(bm, "08-floor-waiting");
  const no = await register("انتريه بيج معروض");

  const ceo = await login(browser, "ceo");
  await go(ceo, "/home", "main");
  await expect(ceo.locator("main").filter({ visible: true })).toContainText("فرع هياخد من أرضية فرع تاني");
  await shot(ceo, "13-ceo-home");
  await go(ceo, "/dashboard", "#outside-approvals");
  const card = (n: string) => ceo.getByTestId("floor-request").filter({ hasText: n });
  await expect(card(yes.number)).toContainText(`هياخد من أرضية ${hlw!.name_ar}`);
  await shot(ceo, "09-ceo-floor-requests");
  await confirm(ceo, "وافق", "وافق", card(yes.number));
  await expect(card(yes.number)).toHaveCount(0);
  await card(no.number).getByRole("button", { name: "ارفض" }).click();
  const dialog = ceo.getByRole("dialog");
  await dialog.locator("textarea").fill("محجوز لعميل تاني");
  await dialog.getByRole("button", { name: "ارفض", exact: true }).click();
  await expect(card(no.number)).toHaveCount(0);

  await go(bm, no.url, "[data-testid=\"contract-outside\"]");
  await expect(main.getByTestId("contract-outside")).toContainText("محجوز لعميل تاني");
  await expect(main.getByTestId("outside-hand-over")).toHaveCount(0);
  await shot(bm, "10-floor-refused");
  await go(bm, yes.url, "[data-testid=\"contract-outside\"]");
  await confirm(bm, "اتسلّم للعميل", "اتسلّم", main.getByTestId("outside-hand-over"));
  await expect(bm.getByText("العقد اتقفل — اتسلّم للعميل")).toBeVisible();
});
