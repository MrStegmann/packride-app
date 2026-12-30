import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/.turbo/**",
      "**/dist/**",
      "**/build/**",
      "**/coverage/**",
      "**/.expo/**",
      "apps/mobile/ios/**",
      "apps/mobile/android/**",
      "supabase/functions/**",
    ],
  },
  ...tseslint.configs.recommended,
  {
    files: ["packages/*/src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "react-native",
              message:
                "Shared packages must remain platform-agnostic (no react-native imports).",
            },
            {
              name: "@supabase/supabase-js",
              message:
                "Shared packages must remain platform-agnostic (no @supabase/supabase-js imports).",
            },
          ],
          patterns: [
            {
              group: ["expo-*", "expo/*"],
              message:
                "Shared packages must remain platform-agnostic (no Expo imports).",
            },
            {
              group: ["node:*"],
              message:
                "Shared packages must remain platform-agnostic (no node:* imports).",
            },
          ],
        },
      ],
      "no-restricted-globals": [
        "error",
        {
          name: "Deno",
          message:
            "Shared packages must remain runtime-agnostic (no Deno global usage).",
        },
      ],
    },
  },
  {
    files: ["**/*.config.{js,mjs,cjs,ts}"],
    languageOptions: {
      globals: {
        module: "readonly",
        require: "readonly",
        __dirname: "readonly",
      },
    },
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
);
