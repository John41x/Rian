import { defineConfig } from "vite";

// The design prototype only. The product build never reads this folder.
export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  build: {
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: {
        index: `${import.meta.dirname}/index.html`,
        desk: `${import.meta.dirname}/desk.html`,
        phone: `${import.meta.dirname}/phone.html`,
      },
    },
  },
});
