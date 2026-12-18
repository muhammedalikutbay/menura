import { and, count, eq, inArray, sql } from "drizzle-orm";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { category, media, menuViewDaily, product, restaurant, user } from "@/db/schema";
import { createTenant, currentTenant, sessionMock, signInAs } from "../../../test/helpers";
import { DEMO_SLUG, DEMO_TTL_HOURS } from "./config";

vi.mock("@/server/session", () => sessionMock());

const { provisionDemoRestaurant, pruneExpiredDemos, MAX_ACTIVE_DEMOS, DEMO_MAX_UPLOADS, sampleViews } = await import("./server");
const { updateProduct, deleteProduct } = await import("@/features/products/actions");
const { deleteCategory, updateCategory } = await import("@/features/categories/actions");
const { uploadImage } = await import("@/features/media/actions");
const { isOwnedMedia, releaseMedia, pruneOrphanMedia } = await import("@/features/media/server");

async function insertMedia(restaurantId: string) {
  const [row] = await db
    .insert(media)
    .values({ restaurantId, contentType: "image/webp", width: 10, height: 10, byteSize: 3, data: Buffer.from([1, 2, 3]) })
    .returning({ id: media.id });
  return row!.id;
}

async function mediaExists(id: string) {
  return (await db.select({ id: media.id }).from(media).where(eq(media.id, id))).length > 0;
}

/** (Re)creates the published template: 2 categories, 3 products, shared media, attributes. */
async function makeTemplate() {
  await db.delete(restaurant).where(eq(restaurant.slug, DEMO_SLUG));
  const tenant = await createTenant({ slug: DEMO_SLUG, name: "Lezzet Durağı", isPublished: true, themeColor: "#aa3322", currency: "TRY" });
  const rid = tenant.restaurant.id;
  const logo = await insertMedia(rid);
  const cover = await insertMedia(rid);
  const photo = await insertMedia(rid);
  await db.update(restaurant).set({ logoMediaId: logo, coverMediaId: cover, wifiName: "Misafir" }).where(eq(restaurant.id, rid));
  const [c1, c2] = await db
    .insert(category)
    .values([
      { restaurantId: rid, name: "Çorbalar", position: 1, imageMediaId: photo },
      { restaurantId: rid, name: "Tatlılar", position: 0 },
    ])
    .returning();
  const products = await db
    .insert(product)
    .values([
      { restaurantId: rid, categoryId: c1!.id, name: "Mercimek", priceMinor: 9000, position: 0, imageMediaId: photo, allergens: ["gluten"], tags: ["vegan"], calories: 180, prepTime: "10 dk", isFeatured: true },
      { restaurantId: rid, categoryId: c1!.id, name: "Ezogelin", priceMinor: 9500, discountPriceMinor: 8000, position: 1, imageMediaId: photo },
      { restaurantId: rid, categoryId: c2!.id, name: "Baklava", priceMinor: 15000, position: 0, isAvailable: false },
    ])
    .returning();
  return { ...tenant, logo, cover, photo, categories: [c1!, c2!], products };
}

async function createAnonymousUser(createdAt = new Date()) {
  const id = crypto.randomUUID();
  const [row] = await db
    .insert(user)
    .values({ id, name: "Demo", email: `${id}@demo.test`, isAnonymous: true, createdAt })
    .returning();
  return row!;
}

async function demoTenant() {
  const owner = await createAnonymousUser();
  const { id } = await provisionDemoRestaurant(owner.id);
  const [row] = await db.select().from(restaurant).where(eq(restaurant.id, id));
  return { user: owner, restaurant: row! };
}

function resetTenant() {
  currentTenant.user = null;
  currentTenant.restaurant = null;
}

function baseInput(categoryId: string, overrides: Record<string, unknown> = {}) {
  return { name: "Yeni ad", categoryId, price: "100", isAvailable: true, isFeatured: false, ...overrides };
}

describe("provisionDemoRestaurant", () => {
  beforeEach(resetTenant);

  it("copies restaurant fields, categories, products, order and shared media", async () => {
    const template = await makeTemplate();
    const owner = await createAnonymousUser();
    const { id, slug } = await provisionDemoRestaurant(owner.id);

    expect(slug).toMatch(/^demo-[0-9a-z]{8}$/);
    const [copy] = await db.select().from(restaurant).where(eq(restaurant.id, id));
    expect(copy).toMatchObject({
      ownerId: owner.id,
      name: "Lezzet Durağı",
      isPublished: true,
      themeColor: "#aa3322",
      wifiName: "Misafir",
      logoMediaId: template.logo,
      coverMediaId: template.cover,
    });

    const categories = await db.select().from(category).where(eq(category.restaurantId, id));
    expect(categories.map((c) => [c.name, c.position]).sort()).toEqual([["Tatlılar", 0], ["Çorbalar", 1]].sort());
    const templateIds = new Set([...template.categories, ...template.products].map((r) => r.id));
    expect(categories.every((c) => !templateIds.has(c.id))).toBe(true);
    expect(categories.find((c) => c.name === "Çorbalar")?.imageMediaId).toBe(template.photo);

    const products = await db.select().from(product).where(eq(product.restaurantId, id));
    expect(products).toHaveLength(3);
    expect(products.every((p) => !templateIds.has(p.id))).toBe(true);
    const lentil = products.find((p) => p.name === "Mercimek")!;
    expect(lentil).toMatchObject({ allergens: ["gluten"], tags: ["vegan"], calories: 180, prepTime: "10 dk", isFeatured: true, imageMediaId: template.photo });
    expect(lentil.categoryId).toBe(categories.find((c) => c.name === "Çorbalar")!.id);
    expect(products.find((p) => p.name === "Ezogelin")).toMatchObject({ priceMinor: 9500, discountPriceMinor: 8000, position: 1 });
    expect(products.find((p) => p.name === "Baklava")?.isAvailable).toBe(false);

    // Media rows are shared, not copied.
    expect(await db.select({ n: count() }).from(media).where(eq(media.restaurantId, id))).toEqual([{ n: 0 }]);
  });

  it("adds sample views for the last 14 days", async () => {
    await makeTemplate();
    const { id } = await provisionDemoRestaurant((await createAnonymousUser()).id);
    const rows = await db.select().from(menuViewDaily).where(eq(menuViewDaily.restaurantId, id));
    expect(rows).toHaveLength(14);
    expect(rows.every((r) => r.count > 0)).toBe(true);
    expect(sampleViews("2026-12-19")).toEqual(sampleViews("2026-12-19"));
    const weekday = sampleViews("2026-12-19").slice(0, 13);
    const weekend = weekday.filter((v) => [0, 5, 6].includes(new Date(`${v.day}T00:00:00Z`).getUTCDay()));
    const rest = weekday.filter((v) => !weekend.includes(v));
    expect(Math.min(...weekend.map((v) => v.count))).toBeGreaterThan(Math.min(...rest.map((v) => v.count)));
  });

  it("fails clearly and leaves nothing behind when the template is missing", async () => {
    await db.delete(restaurant).where(eq(restaurant.slug, DEMO_SLUG));
    const owner = await createAnonymousUser();
    await expect(provisionDemoRestaurant(owner.id)).rejects.toThrow("template");
    expect(await db.select().from(restaurant).where(eq(restaurant.ownerId, owner.id))).toHaveLength(0);
  });

  it("ignores an unpublished template", async () => {
    await makeTemplate();
    await db.update(restaurant).set({ isPublished: false }).where(eq(restaurant.slug, DEMO_SLUG));
    await expect(provisionDemoRestaurant((await createAnonymousUser()).id)).rejects.toThrow("template");
  });

  it("keeps two visitors isolated from each other and from the template", async () => {
    const template = await makeTemplate();
    const a = await demoTenant();
    const b = await demoTenant();
    expect(a.restaurant.slug).not.toBe(b.restaurant.slug);

    signInAs(a);
    const [aProduct] = await db.select().from(product).where(and(eq(product.restaurantId, a.restaurant.id), eq(product.name, "Mercimek")));
    const result = await updateProduct(aProduct!.id, baseInput(aProduct!.categoryId, { name: "Değişti" }));
    expect(result.ok).toBe(true);

    const names = async (restaurantId: string) =>
      (await db.select({ name: product.name }).from(product).where(eq(product.restaurantId, restaurantId))).map((r) => r.name).sort();
    expect(await names(a.restaurant.id)).toContain("Değişti");
    expect(await names(b.restaurant.id)).not.toContain("Değişti");
    expect(await names(template.restaurant.id)).not.toContain("Değişti");

    // A cannot touch B's product by id.
    const [bProduct] = await db.select().from(product).where(eq(product.restaurantId, b.restaurant.id));
    expect((await deleteProduct(bProduct!.id)).ok).toBe(false);
  });

  it("lets a demo visitor edit a product and keep its shared photo; the template is unchanged", async () => {
    const template = await makeTemplate();
    const demo = await demoTenant();
    signInAs(demo);
    const [row] = await db.select().from(product).where(and(eq(product.restaurantId, demo.restaurant.id), eq(product.name, "Mercimek")));

    const result = await updateProduct(row!.id, baseInput(row!.categoryId, { imageMediaId: template.photo }));
    expect(result).toEqual({ ok: true });
    const [after] = await db.select().from(product).where(eq(product.id, row!.id));
    expect(after).toMatchObject({ name: "Yeni ad", priceMinor: 10000, imageMediaId: template.photo });

    const [original] = await db.select().from(product).where(eq(product.id, template.products[0]!.id));
    expect(original).toMatchObject({ name: "Mercimek", priceMinor: 9000, imageMediaId: template.photo });
    expect(await mediaExists(template.photo)).toBe(true);

    const cat = await db.select().from(category).where(and(eq(category.restaurantId, demo.restaurant.id), eq(category.name, "Çorbalar")));
    const catResult = await updateCategory(cat[0]!.id, { name: "Çorbalar 2", description: "", imageMediaId: template.photo, isActive: true });
    expect(catResult.ok).toBe(true);
  });

  it("does not let ordinary tenants use template media", async () => {
    const template = await makeTemplate();
    const normal = await createTenant();
    expect(await isOwnedMedia(normal.restaurant.id, template.photo)).toBe(false);
    signInAs(normal);
    const [c] = await db.insert(category).values({ restaurantId: normal.restaurant.id, name: "K" }).returning();
    const result = await updateProduct(
      (await db.insert(product).values({ restaurantId: normal.restaurant.id, categoryId: c!.id, name: "P", priceMinor: 100 }).returning())[0]!.id,
      baseInput(c!.id, { imageMediaId: template.photo }),
    );
    expect(result.ok).toBe(false);

    const demo = await demoTenant();
    expect(await isOwnedMedia(demo.restaurant.id, template.photo)).toBe(true);
    // Media of a third tenant stays off limits for demo copies.
    const other = await createTenant();
    expect(await isOwnedMedia(demo.restaurant.id, await insertMedia(other.restaurant.id))).toBe(false);
  });

  it("keeps template media when a copy deletes products, categories or prunes orphans", async () => {
    const template = await makeTemplate();
    const demo = await demoTenant();
    signInAs(demo);

    const products = await db.select().from(product).where(eq(product.restaurantId, demo.restaurant.id));
    for (const p of products) expect((await deleteProduct(p.id)).ok).toBe(true);
    const cats = await db.select().from(category).where(eq(category.restaurantId, demo.restaurant.id));
    for (const c of cats) expect((await deleteCategory(c.id)).ok).toBe(true);
    await releaseMedia(demo.restaurant.id, template.photo);
    await releaseMedia(demo.restaurant.id, template.logo);
    await db.execute(sql`UPDATE ${media} SET created_at = now() - interval '3 hours'`);
    await pruneOrphanMedia(demo.restaurant.id);

    for (const id of [template.photo, template.logo, template.cover]) expect(await mediaExists(id)).toBe(true);
    expect(await db.select({ n: count() }).from(product).where(eq(product.restaurantId, template.restaurant.id))).toEqual([{ n: 3 }]);
  });

  it("limits uploads of demo restaurants", async () => {
    await makeTemplate();
    const demo = await demoTenant();
    for (let i = 0; i < DEMO_MAX_UPLOADS; i += 1) await insertMedia(demo.restaurant.id);
    signInAs(demo);
    const body = new FormData();
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#e07a5f" } }).png().toBuffer();
    body.set("file", new File([new Uint8Array(png)], "x.png", { type: "image/png" }));
    const result = await uploadImage(body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("Demo hesabında en fazla 20 görsel");

    // An ordinary tenant is not limited by the demo cap.
    const normal = await createTenant();
    for (let i = 0; i < DEMO_MAX_UPLOADS; i += 1) await insertMedia(normal.restaurant.id);
    signInAs(normal);
    expect((await uploadImage(body)).ok).toBe(true);
  });
});

describe("pruneExpiredDemos", () => {
  beforeEach(resetTenant);

  const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000);

  it("removes only expired anonymous users (with their restaurant) and spares real users and the template", async () => {
    const template = await makeTemplate();
    const real = await createTenant();
    // A real user whose row is also old must survive.
    await db.update(user).set({ createdAt: hoursAgo(500) }).where(eq(user.id, real.user.id));
    await db.update(user).set({ createdAt: hoursAgo(500) }).where(eq(user.id, template.user.id));

    const expired = await createAnonymousUser(hoursAgo(DEMO_TTL_HOURS + 1));
    await provisionDemoRestaurant(expired.id);
    const fresh = await createAnonymousUser(hoursAgo(1));
    await provisionDemoRestaurant(fresh.id);

    await pruneExpiredDemos();

    const exists = async (id: string) => (await db.select({ id: user.id }).from(user).where(eq(user.id, id))).length === 1;
    expect(await exists(expired.id)).toBe(false);
    expect(await db.select().from(restaurant).where(eq(restaurant.ownerId, expired.id))).toHaveLength(0);
    expect(await exists(fresh.id)).toBe(true);
    expect(await exists(real.user.id)).toBe(true);
    expect(await exists(template.user.id)).toBe(true);
    expect(await mediaExists(template.photo)).toBe(true);
  });

  it("enforces the cap by removing the oldest anonymous users", async () => {
    const template = await makeTemplate();
    const existing = await db.select({ n: count() }).from(user).where(eq(user.isAnonymous, true));
    const room = MAX_ACTIVE_DEMOS - existing[0]!.n;
    const rows = Array.from({ length: room + 3 }, (_, i) => {
      const id = crypto.randomUUID();
      return { id, name: "Demo", email: `${id}@demo.test`, isAnonymous: true, createdAt: hoursAgo(10 + (room + 3 - i) / 100) };
    });
    await db.insert(user).values(rows);

    await pruneExpiredDemos();

    const left = await db.select({ id: user.id }).from(user).where(eq(user.isAnonymous, true));
    expect(left).toHaveLength(MAX_ACTIVE_DEMOS);
    // The three oldest of the inserted rows are gone.
    const gone = rows.slice(0, 3).map((r) => r.id);
    expect(await db.select({ id: user.id }).from(user).where(inArray(user.id, gone))).toHaveLength(0);
    expect(await db.select({ id: user.id }).from(user).where(eq(user.id, template.user.id))).toHaveLength(1);
  });

  it("never throws", async () => {
    const spy = vi.spyOn(db, "execute").mockRejectedValueOnce(new Error("db down"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(pruneExpiredDemos()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalled();
    spy.mockRestore();
    log.mockRestore();
  });
});
