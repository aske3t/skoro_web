// Проверки миграций на PGlite (P-57): `npm run test:db`. Основной vitest.config.mts их не собирает.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: fileURLToPath(new URL("../..", import.meta.url)),
  test: {
    environment: "node",
    include: ["supabase/tests/**/*.test.ts"],
    // Каждый файл поднимает свою базу и применяет всю цепочку миграций.
    hookTimeout: 120_000,
    testTimeout: 30_000,
  },
});
