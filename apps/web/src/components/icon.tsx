import {
  BadgePercent,
  BarChart3,
  BedDouble,
  Bot,
  Boxes,
  CalendarDays,
  ChefHat,
  CircleHelp,
  ConciergeBell,
  CreditCard,
  FileText,
  Globe,
  Landmark,
  LayoutDashboard,
  LifeBuoy,
  MessagesSquare,
  Receipt,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  UtensilsCrossed,
  Wallet,
  type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  BadgePercent,
  BarChart3,
  BedDouble,
  Bot,
  Boxes,
  CalendarDays,
  ChefHat,
  ConciergeBell,
  CreditCard,
  FileText,
  Globe,
  Landmark,
  LayoutDashboard,
  LifeBuoy,
  MessagesSquare,
  Receipt,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  UtensilsCrossed,
  Wallet,
};

/** Renders a module icon by its registry name. */
export function ModuleIcon({ name, className }: { name: string; className?: string }) {
  const Icon = ICONS[name] ?? CircleHelp;
  return <Icon className={className} aria-hidden />;
}
