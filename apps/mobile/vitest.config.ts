import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    retry: 0,
    include: ["src/**/*.{test,spec}.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov", "json-summary"],
      include: [
        "src/shared/safe-logger.ts",
        "src/features/auth/services/secure-storage.ts",
        "src/features/auth/services/conflict-resolver.ts",
        "src/features/auth/store/use-auth-store.ts",
        "src/features/sync/engine/**/*.ts",
        "src/features/route-planning/store/**/*.ts",
        "src/features/route-planning/services/route-proxy-client.ts",
        "src/features/driving/store/use-driving-store.ts",
        "src/features/driving/services/telemetry-map-controller.ts",
        "src/features/stop-consensus/**/*.ts",
      ],
      exclude: ["src/**/*.{test,spec}.ts", "src/**/__tests__/**"],
      thresholds: {
        lines: 70,
        branches: 70,
      },
    },
  },
});
