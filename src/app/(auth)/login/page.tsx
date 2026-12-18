import type { Metadata } from "next";
import { AuthCard } from "@/features/auth/components/auth-card";
import { LoginForm } from "@/features/auth/components/login-form";
import { safeNextPath } from "@/features/auth/redirect";
import { redirectIfSignedIn } from "@/features/auth/server";
import { DemoButton } from "@/features/demo/components/demo-button";
import { hasDemoMenu } from "@/features/menu/demo";
import { env } from "@/server/env";

export const metadata: Metadata = { title: "Giriş yap" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  await redirectIfSignedIn();
  const { next } = await searchParams;
  const showDemo = await hasDemoMenu();

  return (
    <AuthCard
      title="Tekrar hoş geldiniz"
      description="Menünüzü yönetmek için hesabınıza giriş yapın."
      footer={
        showDemo ? (
          <div className="flex w-full flex-col items-center gap-3 border-t border-border pt-6">
            <p>Hesabınız yok mu? Hazır bir restoranla deneyin.</p>
            <DemoButton variant="secondary" size="md" className="w-full" />
          </div>
        ) : undefined
      }
    >
      <LoginForm next={safeNextPath(next)} showForgotLink={env.isEmailEnabled} />
    </AuthCard>
  );
}
