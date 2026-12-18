import { expect, test } from "@playwright/test";

// Domates Çorbası (category Başlangıçlar) is the one product every seeded demo menu is guaranteed to have.
const CATEGORY = "Başlangıçlar";
const PRODUCT = "Domates Çorbası";

test.describe("demo", () => {
  test("one click opens a private demo restaurant that can be edited and ended", async ({ page, browser }, testInfo) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Demoyu dene" }).first().click();
    await expect(page).toHaveURL(/\/dashboard$/);

    const strip = page.getByRole("region", { name: "Demo bilgisi" });
    await expect(strip).toBeVisible();
    await expect(strip).toContainText("Demo restorandasınız");
    // The header hides the name on narrow screens; the page description always has it.
    await expect(page.getByText(/Lezzet Durağı için menü özeti/)).toBeVisible();

    // Two weeks of sample views must not push the overview wider than the screen.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    // The menu lists products, and they come with photos.
    await page.goto("/dashboard/menu");
    const section = page.getByRole("region", { name: CATEGORY, exact: true });
    const rows = section.getByRole("list", { name: `${CATEGORY} ürünleri` }).locator("> li");
    expect(await rows.count()).toBeGreaterThan(0);
    await expect(rows.first().locator("img")).toBeVisible();

    // Edit the price: the photo stays and the visitor's own guest menu shows it.
    await section.getByRole("button", { name: PRODUCT, exact: true }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByLabel("Ürün adı")).toHaveValue(PRODUCT);
    await sheet.getByLabel(/^Fiyat/).fill("777,50");
    await sheet.getByRole("button", { name: "Kaydet" }).click();
    await expect(sheet).toBeHidden();
    const row = rows.filter({ hasText: PRODUCT });
    await expect(row).toContainText(/777,5/);
    await expect(row.locator("img")).toBeVisible();

    // Find the visitor's own menu address from the overview, then compare with the template.
    await page.goto("/dashboard");
    const menuLink = page.getByRole("link", { name: /Menüyü aç/ });
    const href = await menuLink.getAttribute("href");
    expect(href).toBeTruthy();
    const ownPath = new URL(href!, page.url()).pathname;
    expect(ownPath).not.toBe("/m/demo");

    await page.goto(ownPath);
    await expect(page.getByText(/777,5/).first()).toBeVisible();

    // The template is untouched; check it in a separate anonymous context.
    const guest = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    const guestPage = await guest.newPage();
    await guestPage.goto("/m/demo");
    await expect(guestPage.getByRole("heading", { name: PRODUCT })).toBeVisible();
    await expect(guestPage.getByText(/777,5/)).toHaveCount(0);
    await guest.close();

    // Ending the demo returns home and the panel asks for a login again.
    await page.goto("/dashboard");
    await page.getByRole("region", { name: "Demo bilgisi" }).getByRole("button", { name: "Demoyu bitir" }).click();
    await expect(page).toHaveURL(/\/$/);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
  });
});
