import { cn } from "@resovia/ui";
import Image from "next/image";
import logoDark from "@/assets/brand/logo-dark.png";
import logo from "@/assets/brand/logo.png";
import mark from "@/assets/brand/mark.png";

/** The R mark on its own, for tight spaces. Decorative unless `alt` is given. */
export function BrandMark({ className, alt = "" }: { className?: string; alt?: string }) {
  return (
    <Image
      src={mark}
      alt={alt}
      sizes="64px"
      loading="eager"
      className={cn("h-8 w-auto", className)}
    />
  );
}

/**
 * Full Resovia logo. The wordmark is navy on light surfaces and white on dark
 * ones: "auto" follows the app theme, "light" and "dark" name a fixed surface.
 */
export function BrandLogo({
  className,
  surface = "auto",
}: {
  className?: string;
  surface?: "auto" | "light" | "dark";
}) {
  const shared = { alt: "Resovia", sizes: "200px", loading: "eager" } as const;
  const size = cn("h-7 w-auto", className);
  return (
    <>
      {surface !== "dark" && (
        <Image src={logo} {...shared} className={cn(size, surface === "auto" && "dark:hidden")} />
      )}
      {surface !== "light" && (
        <Image
          src={logoDark}
          {...shared}
          className={cn(size, surface === "auto" && "hidden dark:block")}
        />
      )}
    </>
  );
}
