import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { useI18n, type MessageKey } from "../../lib/i18n";
import { colors, fonts } from "../../lib/theme";

type IconName = keyof typeof Ionicons.glyphMap;

const TABS: { name: string; icon: IconName; label: MessageKey }[] = [
  { name: "index", icon: "search-outline", label: "tabs.explore" },
  { name: "trips", icon: "calendar-outline", label: "tabs.trips" },
  { name: "account", icon: "person-circle-outline", label: "tabs.account" },
];

/** Explore, My bookings, Account. Browsing works signed out. */
export default function TabsLayout() {
  const { t, locale } = useI18n();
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
      {TABS.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: t(tab.label),
            tabBarIcon: ({ color, size }) => (
              <Ionicons name={tab.icon} color={String(color)} size={size} />
            ),
          }}
        />
      ))}
    </Tabs>
  );
}
