// The "New area" notification. Our own few lines of Android instead of expo-notifications,
// which brings in Google's push messaging that Rian has no use for.

import { requireNativeModule } from "expo";

interface RianNotify {
  /** Sound and vibration. Tapping it opens Rian. Does nothing if notifications are refused. */
  show(title: string, text: string): void;
  clear(): void;
}

export default requireNativeModule<RianNotify>("RianNotify");
