import { Ionicons } from "@expo/vector-icons";
import type { StaffAppSection } from "@resovia/core/mobile";
import { Redirect, Tabs } from "expo-router";
import { useEffect, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { registerForPush } from "../../lib/push";
import { useSession } from "../../lib/session";
import { colors, fonts } from "../../lib/theme";

type IconName = keyof typeof Ionicons.glyphMap;

const TABS: {
  name: string;
  section: StaffAppSection | null;
  icon: IconName;
  label: Parameters<ReturnType<typeof useI18n>["t"]>[0];
}[] = [
  {
    name: "housekeeping",
    section: "housekeeping",
    icon: "bed-outline",
    label: "tabs.housekeeping",
  },
  { name: "waiter", section: "waiter", icon: "restaurant-outline", label: "tabs.waiter" },
  { name: "desk", section: "front_desk", icon: "key-outline", label: "tabs.front_desk" },
  {
    name: "attendance",
    section: "attendance",
    icon: "finger-print-outline",
    label: "tabs.attendance",
  },
  { name: "manager", section: "manager", icon: "people-outline", label: "tabs.manager" },
  { name: "more", section: null, icon: "ellipsis-horizontal", label: "tabs.more" },
];

/** Bottom tabs: only the sections this role and plan allow. */
export default function AppLayout() {
  const { status, sections, me, api, tenantId, queue } = useSession();
  const { t, locale } = useI18n();
  const [pending, setPending] = useState(0);

  // Register this phone for push once signed in to a business. The system asks
  // for permission the first time; More shows the state and can ask again.
  // Language changes re-register so alert texts follow it.
  useEffect(() => {
    if (status === "ready" && tenantId) {
      void registerForPush(api, locale, { ask: true }).catch(() => undefined);
    }
  }, [status, tenantId, api, locale]);

  useEffect(() => {
    const update = () => void queue.list().then((l) => setPending(l.length));
    update();
    return queue.subscribe(update);
  }, [queue]);

  if (status === "signedOut") return <Redirect href="/sign-in" />;
  const family = (locale === "bn" ? fonts.bangla : fonts.latin).medium;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.mutedForeground,
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.border },
        tabBarLabelStyle: { fontFamily: family, fontSize: 11 },
      }}
    >
      {TABS.map((tab) => {
        const visible = tab.section === null ? Boolean(me) : sections.includes(tab.section);
        return (
          <Tabs.Screen
            key={tab.name}
            name={tab.name}
            options={{
              href: visible ? undefined : null,
              title: t(tab.label),
              tabBarIcon: ({ color, size }) => (
                <Ionicons name={tab.icon} color={String(color)} size={size} />
              ),
              tabBarBadge: tab.name === "more" && pending > 0 ? pending : undefined,
            }}
          />
        );
      })}
    </Tabs>
  );
}
