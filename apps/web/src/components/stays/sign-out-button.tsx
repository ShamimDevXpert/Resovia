"use client";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";

export function SignOutButton({ label }: { label: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      className="text-muted-foreground hover:underline"
      onClick={async () => {
        await authClient.signOut();
        router.push("/stays");
        router.refresh();
      }}
    >
      {label}
    </button>
  );
}
