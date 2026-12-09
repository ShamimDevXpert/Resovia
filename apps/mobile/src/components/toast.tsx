import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, toneColors, type Tone } from "../lib/theme";
import { Txt } from "./ui";

type Toast = { show: (message: string, tone?: Tone) => void };
const Ctx = createContext<Toast | null>(null);

/** One short message at the bottom of the screen, gone after 3.5 s. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<{ text: string; tone: Tone } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const insets = useSafeAreaInsets();
  const show = useCallback((text: string, tone: Tone = "neutral") => {
    if (timer.current) clearTimeout(timer.current);
    setMsg({ text, tone });
    timer.current = setTimeout(() => setMsg(null), 3500);
  }, []);
  const value = useMemo(() => ({ show }), [show]);
  const c = msg ? toneColors(msg.tone) : null;
  return (
    <Ctx.Provider value={value}>
      {children}
      {msg && c ? (
        <View
          pointerEvents="none"
          accessibilityLiveRegion="polite"
          style={[styles.toast, { bottom: insets.bottom + 72, backgroundColor: colors.foreground }]}
        >
          <View style={[styles.dot, { backgroundColor: c.fg }]} />
          <Txt style={styles.text}>{msg.text}</Txt>
        </View>
      ) : null}
    </Ctx.Provider>
  );
}

export const useToast = (): Toast => {
  const v = useContext(Ctx);
  if (!v) throw new Error("useToast outside ToastProvider");
  return v;
};

const styles = StyleSheet.create({
  toast: {
    position: "absolute",
    left: 16,
    right: 16,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  text: { color: "#fff", flex: 1 },
});
