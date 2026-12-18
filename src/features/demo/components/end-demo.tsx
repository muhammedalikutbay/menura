"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { authErrorMessage } from "@/features/auth/errors";
import { authClient } from "@/lib/auth-client";

const END_ERROR = "Demo bitirilemedi. Lütfen tekrar deneyin.";

/** Deletes the visitor's demo account (and its restaurant copy) and returns to the home page. */
export function useEndDemo() {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function endDemo() {
    if (pending) return;
    setPending(true);
    try {
      const { error } = await authClient.deleteAnonymousUser();
      if (error) {
        toast.error(authErrorMessage(error, END_ERROR));
        setPending(false);
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      toast.error(END_ERROR);
      setPending(false);
    }
  }

  return { pending, endDemo };
}

export function EndDemoButton({
  variant = "secondary",
  size = "sm",
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
}) {
  const { pending, endDemo } = useEndDemo();
  return (
    <Button variant={variant} size={size} className={className} loading={pending} onClick={() => void endDemo()}>
      Demoyu bitir
    </Button>
  );
}
