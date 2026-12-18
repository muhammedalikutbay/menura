"use client";

import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button, type ButtonVariant, type ButtonSize } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { authErrorMessage } from "@/features/auth/errors";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/cn";

const DEMO_ERROR = "Demo şu anda açılamadı. Lütfen biraz sonra tekrar deneyin.";
/** Better Auth answers with this code when the visitor already has a demo session. */
const ALREADY_ANONYMOUS = "ANONYMOUS_USERS_CANNOT_SIGN_IN_AGAIN_ANONYMOUSLY";

type DemoButtonProps = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  /** Visible label; a screen-reader-only suffix is not needed because the label is the name. */
  label?: string;
  /** Called before the redirect, e.g. to close a sheet. */
  onStart?: () => void;
  children?: React.ReactNode;
};

/** One-click demo: creates an anonymous session (it owns a private copy of the demo restaurant) and opens the panel. */
export function DemoButton({ variant = "primary", size, className, label = "Demoyu dene", onStart, children }: DemoButtonProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function start() {
    if (busy) return;
    setBusy(true);
    onStart?.();
    try {
      const { error } = await authClient.signIn.anonymous();
      if (error && error.code !== ALREADY_ANONYMOUS) {
        toast.error(authErrorMessage(error, DEMO_ERROR));
        setBusy(false);
        return;
      }
      // Stay in the loading state until the navigation replaces this page.
      router.replace("/dashboard" as Route);
      router.refresh();
    } catch {
      toast.error(DEMO_ERROR);
      setBusy(false);
    }
  }

  return (
    <Button
      variant={variant}
      size={size}
      className={className}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      onClick={() => void start()}
    >
      {/* The label keeps its width while the spinner overlays it, so nothing shifts. */}
      <span className="relative inline-flex items-center justify-center gap-2">
        <span className={cn("inline-flex items-center gap-2", busy && "invisible")}>{children ?? label}</span>
        {busy && <Spinner label={null} className="absolute size-4 text-current" />}
      </span>
    </Button>
  );
}
