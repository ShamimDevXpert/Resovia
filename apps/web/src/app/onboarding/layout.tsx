import { Logo } from "@/components/shell/sidebar";

export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-background">
      <header className="flex h-16 items-center border-b bg-card px-6">
        <Logo />
      </header>
      <main className="mx-auto w-full max-w-3xl px-4 py-10">{children}</main>
    </div>
  );
}
