// The day and night looks (web/design/tokens.css) and the few shared pieces of UI.

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Pressable, Text, type StyleProp, type TextProps, type ViewStyle } from "react-native";

import { sun } from "./sun";

export type Look = "day" | "night";

const day = {
  paper: "#F7F4EE", ink: "#22262A", muted: "#6A6F73", line: "#E4DED3", trail: "#2F5D50",
  informal: "#B4532A", water: "#8FB8C9", warn: "#9A5B00", focus: "#1F6FEB",
  action: "#2F5D50", actionInk: "#F7F4EE", actionLine: "#2F5D50",
};
export type Colors = typeof day;
const night: Colors = {
  paper: "#0B0C0B", ink: "#DDD6C8", muted: "#A8A193", line: "#2A2925", trail: "#7FB6A1",
  informal: "#A8674A", water: "#12232A", warn: "#E0A84E", focus: "#5C9DF5",
  action: "#1B352C", actionInk: "#EEE8DB", actionLine: "#4B7C6A",
};
export const COLORS: Record<Look, Colors> = { day, night };

// Until a trail is opened, the sun is that of the first map.
const SEDONA = { lat: 34.82, lon: -111.7932 };

interface LookValue {
  look: Look;
  colors: Colors;
  /** Switch by hand. The look follows the sun again at the next sunrise or sunset. */
  toggle: () => void;
  setPlace: (place: { lat: number; lon: number }) => void;
}

const LookContext = createContext<LookValue | null>(null);

export function LookProvider({ children }: { children: ReactNode }) {
  const [place, setPlace] = useState(SEDONA);
  const [now, setNow] = useState(Date.now);
  const [chosen, setChosen] = useState<{ look: Look; until: number } | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const { isDay, next } = sun(now, place.lat, place.lon);
  const look: Look = chosen && now < chosen.until ? chosen.look : isDay ? "day" : "night";
  const toggle = () => {
    setNow(Date.now());
    setChosen({ look: look === "day" ? "night" : "day", until: next });
  };

  return (
    <LookContext.Provider value={{ look, colors: COLORS[look], toggle, setPlace }}>
      {children}
    </LookContext.Provider>
  );
}

export function useLook(): LookValue {
  const value = useContext(LookContext);
  if (!value) throw new Error("useLook needs a LookProvider");
  return value;
}

interface TProps extends TextProps {
  size?: 13 | 15 | 17 | 20 | 24 | 32;
  strong?: boolean;
  color?: string;
}

/** All text: Inter, scaling with the phone's font size. */
export function T({ size = 17, strong = false, color, style, ...props }: TProps) {
  const { colors } = useLook();
  return (
    <Text
      {...props}
      style={[{
        fontFamily: "Inter", fontWeight: strong ? "600" : "400", fontSize: size,
        lineHeight: Math.round(size * (size >= 24 ? 1.2 : 1.4)), color: color ?? colors.ink,
      }, style]}
    />
  );
}

interface ButtonProps {
  label: string;
  onPress: () => void;
  /** go: the one main action. plain: outlined. link: text only, for Back and the like. */
  kind?: "go" | "plain" | "link";
  hint?: string;
  style?: StyleProp<ViewStyle>;
}

export function Button({ label, onPress, kind = "plain", hint, style }: ButtonProps) {
  const { colors } = useLook();
  const looks = {
    go: { minHeight: 64, backgroundColor: colors.action, borderWidth: 1, borderColor: colors.actionLine },
    plain: { minHeight: 56, borderWidth: 1, borderColor: colors.muted },
    link: { minHeight: 48, minWidth: 64 },
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      android_ripple={{ color: colors.line }}
      style={[{
        alignItems: "center", justifyContent: "center", borderRadius: 12,
        paddingHorizontal: kind === "link" ? 8 : 16, paddingVertical: 8,
      }, looks[kind], style]}
    >
      <T
        size={kind === "go" ? 20 : 17}
        strong
        color={kind === "go" ? colors.actionInk : kind === "link" ? colors.muted : colors.ink}
        style={{ textAlign: "center" }}
      >
        {label}
      </T>
    </Pressable>
  );
}
