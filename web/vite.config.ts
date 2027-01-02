import { defineConfig } from "vite";

// In development the page is served by Vite and the API by FastAPI on 8140.
const API = "http://127.0.0.1:8140";

export default defineConfig({
  server: { proxy: { "/api": API, "/health": API } },
  build: { chunkSizeWarningLimit: 1500 }, // MapLibre alone is about 1 MB
});
