import { View } from "react-native";

import { feet, miles } from "./geo";
import type { SectionProperties } from "./storage";
import { Button, T, useLook } from "./theme";

const STATUS = {
  true: "Official trail",
  false: "Informal path, not on the official map",
  null: "Not checked against the official map",
};

export function SectionPanel({ section, onClose }: { section: SectionProperties; onClose: () => void }) {
  const { colors } = useLook();
  const climb = section.climb_m === null ? "climb not known" : `${feet(section.climb_m)} of climb`;
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
        <T size={20} strong accessibilityRole="header" style={{ flex: 1 }}>{section.name}</T>
        <Button label="Close" kind="link" onPress={onClose} />
      </View>
      <T size={20}>{miles(section.length_m)}, {climb}</T>
      <T color={section.official === false ? colors.informal : colors.muted}>{STATUS[`${section.official}`]}</T>
    </View>
  );
}
