import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { isUniqueViolation } from "@/db/errors";
import { category, menuViewDaily, product, restaurant, user } from "@/db/schema";
import { reportingDay } from "@/features/analytics/server";
import { DEMO_SLUG, DEMO_TTL_HOURS } from "./config";

/** Upper bound of live demo accounts; beyond it the oldest ones are removed first. */
export const MAX_ACTIVE_DEMOS = 300;
/** A demo restaurant may hold this many images of its own (the template's shared images do not count). */
export const DEMO_MAX_UPLOADS = 20;
const SLUG_RETRIES = 5;

/** Thrown when the template restaurant is missing or unpublished. */
export class DemoUnavailableError extends Error {
  constructor() {
    super("Demo restaurant template is not available.");
    this.name = "DemoUnavailableError";
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function randomSlug(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `demo-${Array.from(bytes, (b) => (b % 36).toString(36)).join("")}`;
}

/**
 * Plausible sample traffic for the last 14 days (oldest first, today last): a weekday baseline with
 * clearly higher weekends, and a partial count for today. Deterministic so tests can assert it.
 */
export function sampleViews(today: string): Array<{ day: string; count: number }> {
  const days = 14;
  const end = new Date(`${today}T00:00:00Z`);
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(end);
    date.setUTCDate(end.getUTCDate() - (days - 1 - index));
    const weekday = date.getUTCDay();
    const weekend = weekday === 0 || weekday === 5 || weekday === 6;
    let count = 34 + ((index * 7) % 11) * 3 + (weekend ? 38 : 0);
    if (index === days - 1) count = Math.round(count * 0.4);
    return { day: date.toISOString().slice(0, 10), count };
  });
}

async function copyTemplate(tx: Tx, userId: string, slug: string): Promise<string> {
  const [template] = await tx
    .select()
    .from(restaurant)
    .where(and(eq(restaurant.slug, DEMO_SLUG), eq(restaurant.isPublished, true)))
    .limit(1);
  if (!template) throw new DemoUnavailableError();

  // Media rows are shared on purpose: the copy points at the template's images (no bytes are copied).
  const [copy] = await tx
    .insert(restaurant)
    .values({
      ownerId: userId,
      slug,
      name: template.name,
      description: template.description,
      logoMediaId: template.logoMediaId,
      coverMediaId: template.coverMediaId,
      phone: template.phone,
      address: template.address,
      instagram: template.instagram,
      website: template.website,
      wifiName: template.wifiName,
      wifiPassword: template.wifiPassword,
      currency: template.currency,
      themeColor: template.themeColor,
      isPublished: true,
      showVatNote: template.showVatNote,
      hideUnavailable: template.hideUnavailable,
    })
    .returning({ id: restaurant.id });
  if (!copy) throw new Error("Demo restaurant could not be created.");

  const categories = await tx.select().from(category).where(eq(category.restaurantId, template.id));
  const products = await tx.select().from(product).where(eq(product.restaurantId, template.id));

  const categoryIds = new Map(categories.map((c) => [c.id, crypto.randomUUID()]));
  if (categories.length > 0) {
    await tx.insert(category).values(
      categories.map((c) => ({
        id: categoryIds.get(c.id)!,
        restaurantId: copy.id,
        name: c.name,
        description: c.description,
        imageMediaId: c.imageMediaId,
        position: c.position,
        isActive: c.isActive,
      })),
    );
  }
  const copiedProducts = products.flatMap((p) => {
    const categoryId = categoryIds.get(p.categoryId);
    if (!categoryId) return [];
    return [
      {
        restaurantId: copy.id,
        categoryId,
        name: p.name,
        description: p.description,
        imageMediaId: p.imageMediaId,
        priceMinor: p.priceMinor,
        discountPriceMinor: p.discountPriceMinor,
        isAvailable: p.isAvailable,
        isFeatured: p.isFeatured,
        position: p.position,
        prepTime: p.prepTime,
        calories: p.calories,
        allergens: p.allergens,
        tags: p.tags,
      },
    ];
  });
  if (copiedProducts.length > 0) await tx.insert(product).values(copiedProducts);

  await tx.insert(menuViewDaily).values(sampleViews(reportingDay()).map((v) => ({ restaurantId: copy.id, ...v })));
  return copy.id;
}

/**
 * Gives `userId` a private, published copy of the template restaurant (all in one transaction, so a
 * failure leaves nothing behind). Returns the new restaurant id and slug.
 */
export async function provisionDemoRestaurant(userId: string): Promise<{ id: string; slug: string }> {
  let lastError: unknown;
  for (let attempt = 0; attempt < SLUG_RETRIES; attempt += 1) {
    const slug = randomSlug();
    try {
      const id = await db.transaction((tx) => copyTemplate(tx, userId, slug));
      return { id, slug };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      lastError = error;
    }
  }
  throw lastError;
}

/**
 * Removes expired demo accounts (cascade: restaurant, products, own uploads, sessions) and enforces
 * MAX_ACTIVE_DEMOS by dropping the oldest. Only anonymous users are ever touched, and never the
 * template's owner. Failures are logged, never thrown: pruning must not block a sign-in.
 */
export async function pruneExpiredDemos(): Promise<void> {
  try {
    await db.execute(sql`
      DELETE FROM ${user} u
      WHERE u.is_anonymous
        AND u.created_at < now() - make_interval(hours => ${DEMO_TTL_HOURS})
        AND NOT EXISTS (SELECT 1 FROM ${restaurant} r WHERE r.owner_id = u.id AND r.slug = ${DEMO_SLUG})
    `);
    await db.execute(sql`
      DELETE FROM ${user} u
      WHERE u.is_anonymous
        AND NOT EXISTS (SELECT 1 FROM ${restaurant} r WHERE r.owner_id = u.id AND r.slug = ${DEMO_SLUG})
        AND u.id IN (
          SELECT id FROM ${user} WHERE is_anonymous ORDER BY created_at DESC, id DESC OFFSET ${MAX_ACTIVE_DEMOS}
        )
    `);
  } catch (error) {
    console.error("pruneExpiredDemos failed", error);
  }
}

/** Id of the published template restaurant, or null. */
export async function getTemplateRestaurantId(): Promise<string | null> {
  const [row] = await db.select({ id: restaurant.id }).from(restaurant).where(eq(restaurant.slug, DEMO_SLUG)).limit(1);
  return row?.id ?? null;
}

/** True when the restaurant belongs to an anonymous (demo) user. */
export async function isDemoRestaurant(restaurantId: string): Promise<boolean> {
  const [row] = await db
    .select({ isAnonymous: user.isAnonymous })
    .from(restaurant)
    .innerJoin(user, eq(user.id, restaurant.ownerId))
    .where(eq(restaurant.id, restaurantId))
    .limit(1);
  return row?.isAnonymous === true;
}
