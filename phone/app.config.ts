import type { ConfigContext, ExpoConfig } from "expo/config";

// Set for development builds only, so they can reach a service on the laptop over http.
const cleartext = process.env.RIAN_CLEARTEXT === "1";
const inter = "./node_modules/@expo-google-fonts/inter";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "Rian",
  slug: "rian",
  version: "0.1.0",
  orientation: "portrait",
  icon: "./assets/icon.png",
  userInterfaceStyle: "automatic",
  android: {
    package: "com.rian.rescuer",
    adaptiveIcon: { foregroundImage: "./assets/adaptive.png", backgroundColor: "#2F5D50" },
    predictiveBackGestureEnabled: false,
    blockedPermissions: [
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.WRITE_EXTERNAL_STORAGE",
      "android.permission.RECORD_AUDIO",
      "android.permission.SYSTEM_ALERT_WINDOW", // the development overlay adds its own
    ],
  },
  plugins: [
    ["expo-build-properties", { android: { usesCleartextTraffic: cleartext } }],
    ["expo-font", {
      android: {
        fonts: [{
          fontFamily: "Inter",
          fontDefinitions: [
            { path: `${inter}/400Regular/Inter_400Regular.ttf`, weight: 400 },
            { path: `${inter}/600SemiBold/Inter_600SemiBold.ttf`, weight: 600 },
          ],
        }],
      },
    }],
    // Records with the screen locked from a foreground service started while the app is open,
    // so it never asks for location "all the time".
    ["expo-location", {
      isAndroidBackgroundLocationEnabled: false,
      isAndroidForegroundServiceEnabled: true,
      androidForegroundServiceIcon: "./assets/notification.png",
    }],
    "expo-secure-store",
    ["expo-splash-screen", { backgroundColor: "#1B352C", image: "./assets/adaptive.png", imageWidth: 200 }],
    "@maplibre/maplibre-react-native",
  ],
});
