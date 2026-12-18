import "server-only";
import { redirect } from "next/navigation";
import { getSession } from "@/server/session";

/**
 * Auth pages are for guests: signed-in users go straight to the dashboard. Demo visitors
 * (anonymous accounts) may open them: that is how they register a real account.
 */
export async function redirectIfSignedIn() {
  const session = await getSession();
  if (session && !session.user.isAnonymous) redirect("/dashboard");
}
