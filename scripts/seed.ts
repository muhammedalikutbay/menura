/**
 * Creates (or recreates with --reset) the demo template restaurant "Lezzet Durağı" (slug `demo`).
 * Every demo visitor gets a private copy of it. All content lives in `scripts/demo/`
 * (menu.json plus WebP images); nothing is fetched from the network, and a missing or
 * invalid file aborts the run before anything is written.
 */
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { createDatabase } from "../src/db/client";
import { runMigrations } from "../src/db/migrate";
import * as s from "../src/db/schema";
import { DEMO_SLUG } from "../src/features/demo/config";
import { processImage } from "../src/features/media/process-image";
import { ALLERGEN_CODES, DIETARY_TAG_CODES } from "../src/lib/menu-attributes";

const DEMO_DIR = fileURLToPath(new URL("./demo/", import.meta.url));

const imageFile = z.string().regex(/^[a-z0-9-]+\.webp$/, "must be a lowercase kebab-case .webp file name");
const photo = z.object({ image: imageFile, source: z.url() });

const productSchema = z
  .object({
    name: z.string().min(1).max(120),
    description: z.string().min(1).max(500),
    price: z.number().int().positive(),
    discountPrice: z.number().int().positive().nullable(),
    ...photo.shape,
    prepTime: z.string().min(1).max(40),
    calories: z.number().int().nonnegative().nullable(),
    allergens: z.array(z.enum(ALLERGEN_CODES)),
    tags: z.array(z.enum(DIETARY_TAG_CODES)),
    isFeatured: z.boolean(),
    isAvailable: z.boolean(),
  })
  .refine((p) => p.discountPrice === null || p.discountPrice < p.price, {
    message: "discountPrice must be lower than price",
  });

const menuSchema = z.object({
  restaurant: z.object({
    name: z.string().min(1),
    description: z.string().min(1),
    address: z.string().min(1),
    phone: z.string().min(1),
    instagram: z.string().nullable(),
    wifiName: z.string().min(1),
    wifiPassword: z.string().min(1),
    themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    logo: imageFile,
    cover: photo,
  }),
  categories: z
    .array(
      z.object({
        name: z.string().min(1),
        description: z.string().min(1),
        ...photo.shape,
        products: z.array(productSchema).min(1),
      }),
    )
    .min(1),
});

const url = process.env.DATABASE_URL;
const db = createDatabase(url);
await runMigrations(db, url);

const reset = process.argv.includes("--reset");
const [existing] = await db.select().from(s.restaurant).where(eq(s.restaurant.slug, DEMO_SLUG));
if (existing && !reset) {
  console.info("Demo restaurant already exists. Use --reset to recreate it.");
  process.exit(0);
}

// Validate everything and decode every image before touching the database.
const menu = menuSchema.parse(JSON.parse(await readFile(new URL("./demo/menu.json", import.meta.url), "utf8")));
const imageFiles = new Set<string>([menu.restaurant.logo, menu.restaurant.cover.image]);
for (const category of menu.categories) {
  imageFiles.add(category.image);
  for (const product of category.products) imageFiles.add(product.image);
}
const processed = new Map<string, Awaited<ReturnType<typeof processImage>>>();
for (const file of imageFiles) {
  processed.set(file, await processImage(await readFile(`${DEMO_DIR}images/${file}`)));
}

await db.transaction(async (tx) => {
  if (existing) {
    // Visitor copies reference the template's media, so they go first; deleting the template owner
    // then cascades to the template's restaurant, categories, products and media.
    await tx.delete(s.user).where(eq(s.user.isAnonymous, true));
    await tx.delete(s.user).where(eq(s.user.id, existing.ownerId));
  }

  // The demo owner has no credential account, so nobody can sign in as it.
  const ownerId = crypto.randomUUID();
  await tx.insert(s.user).values({
    id: ownerId,
    name: "Menura Demo",
    email: `demo+${randomBytes(4).toString("hex")}@menura.invalid`,
    emailVerified: true,
  });

  const [demo] = await tx
    .insert(s.restaurant)
    .values({
      ownerId,
      slug: DEMO_SLUG,
      name: menu.restaurant.name,
      description: menu.restaurant.description,
      address: menu.restaurant.address,
      phone: menu.restaurant.phone,
      instagram: menu.restaurant.instagram,
      wifiName: menu.restaurant.wifiName,
      wifiPassword: menu.restaurant.wifiPassword,
      themeColor: menu.restaurant.themeColor,
      isPublished: true,
    })
    .returning();
  if (!demo) throw new Error("Demo restaurant could not be created.");

  const mediaIds = new Map<string, string>();
  async function storeImage(file: string): Promise<string> {
    const cached = mediaIds.get(file);
    if (cached) return cached;
    const image = processed.get(file);
    if (!image) throw new Error(`Image not loaded: ${file}`);
    const [row] = await tx.insert(s.media).values({ restaurantId: demo!.id, ...image }).returning({ id: s.media.id });
    if (!row) throw new Error(`Image could not be stored: ${file}`);
    mediaIds.set(file, row.id);
    return row.id;
  }

  await tx
    .update(s.restaurant)
    .set({
      logoMediaId: await storeImage(menu.restaurant.logo),
      coverMediaId: await storeImage(menu.restaurant.cover.image),
    })
    .where(eq(s.restaurant.id, demo.id));

  for (const [categoryIndex, category] of menu.categories.entries()) {
    const [created] = await tx
      .insert(s.category)
      .values({
        restaurantId: demo.id,
        name: category.name,
        description: category.description,
        imageMediaId: await storeImage(category.image),
        position: categoryIndex,
      })
      .returning({ id: s.category.id });
    if (!created) throw new Error(`Category could not be created: ${category.name}`);

    for (const [productIndex, product] of category.products.entries()) {
      await tx.insert(s.product).values({
        restaurantId: demo.id,
        categoryId: created.id,
        name: product.name,
        description: product.description,
        imageMediaId: await storeImage(product.image),
        priceMinor: product.price * 100,
        discountPriceMinor: product.discountPrice === null ? null : product.discountPrice * 100,
        isAvailable: product.isAvailable,
        isFeatured: product.isFeatured,
        position: productIndex,
        prepTime: product.prepTime,
        calories: product.calories,
        allergens: product.allergens,
        tags: product.tags,
      });
    }
  }
});

const productCount = menu.categories.reduce((sum, c) => sum + c.products.length, 0);
console.info(`Demo restaurant seeded at /m/${DEMO_SLUG} (${menu.categories.length} categories, ${productCount} products).`);
process.exit(0);
