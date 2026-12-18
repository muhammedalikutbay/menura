import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { restaurant, session, user } from "@/db/schema";
import { createTenant } from "../../../test/helpers";
import { DEMO_SLUG } from "./config";

// next/headers is request-scoped; the real handler is driven through Request objects instead.
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ set: vi.fn(), get: vi.fn() })), headers: vi.fn(async () => new Headers()) }));

const { auth } = await import("@/server/auth");

const ORIGIN = "http://localhost:3000";

function post(path: string, body: unknown = {}, cookie?: string) {
  return auth.handler(
    new Request(`${ORIGIN}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
  );
}

function cookieOf(response: Response) {
  return response.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

async function makeTemplate() {
  await db.delete(restaurant).where(eq(restaurant.slug, DEMO_SLUG));
  return createTenant({ slug: DEMO_SLUG, name: "Lezzet Durağı", isPublished: true });
}

describe("anonymous sign-in", () => {
  beforeEach(async () => {
    await db.delete(restaurant).where(eq(restaurant.slug, DEMO_SLUG));
  });

  it("creates the anonymous user, its restaurant and a session", async () => {
    await makeTemplate();
    const response = await post("/sign-in/anonymous");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { user: { id: string; isAnonymous: boolean } };
    expect(body.user.isAnonymous).toBe(true);

    const [owned] = await db.select().from(restaurant).where(eq(restaurant.ownerId, body.user.id));
    expect(owned?.isPublished).toBe(true);
    expect(owned?.slug).toMatch(/^demo-/);
    expect(await db.select().from(session).where(eq(session.userId, body.user.id))).toHaveLength(1);
  });

  it("fails cleanly, without a user or session, when the template is missing", async () => {
    const before = await db.select({ id: user.id }).from(user).where(eq(user.isAnonymous, true));
    const response = await post("/sign-in/anonymous");
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.headers.getSetCookie().join(";")).not.toContain("session_token");
    const after = await db.select({ id: user.id }).from(user).where(eq(user.isAnonymous, true));
    expect(after).toHaveLength(before.length);
  });

  it("does not let a client mark itself anonymous through sign-up or update-user", async () => {
    const signUp = await post("/sign-up/email", {
      name: "Gerçek",
      email: "real-user@example.test",
      password: "correct-horse-battery",
      isAnonymous: true,
    });
    expect(signUp.status).toBe(200);
    const [created] = await db.select().from(user).where(eq(user.email, "real-user@example.test"));
    expect(created?.isAnonymous).toBe(false);

    await post("/update-user", { name: "Yeni", isAnonymous: true }, cookieOf(signUp));
    const [after] = await db.select().from(user).where(eq(user.email, "real-user@example.test"));
    expect(after?.isAnonymous).toBe(false);
  });

  it("deletes the demo user when the visitor registers a real account", async () => {
    await makeTemplate();
    const anon = await post("/sign-in/anonymous");
    const anonId = ((await anon.json()) as { user: { id: string } }).user.id;

    const signUp = await post(
      "/sign-up/email",
      { name: "Gerçek", email: "linked@example.test", password: "correct-horse-battery" },
      cookieOf(anon),
    );
    expect(signUp.status).toBe(200);
    expect(await db.select().from(user).where(eq(user.id, anonId))).toHaveLength(0);
    expect(await db.select().from(restaurant).where(eq(restaurant.ownerId, anonId))).toHaveLength(0);
    const [real] = await db.select().from(user).where(eq(user.email, "linked@example.test"));
    expect(real?.isAnonymous).toBe(false);
  });
});
