import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "coverage/**",
      "src/tests/**",
      "src/**/__tests__/**",
      "src/**/*.test.ts",
      "src/**/*.js",
      "vendor/**",
    ],
  },
  {
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: {
        project: ["./tsconfig.json", "./tsconfig.tools.json"],
      },
    },
    rules: {
      // ---- error prevention ----
      // These stay errors: they are the rules that catch real defects, and the
      // fork's predecessors (jf 0.0.12) had them switched off to keep CI green.
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/await-thenable": "error",
      // `warn`, not `error` -- matching the upstream tools (evo/tau). Async here
      // is almost always an interface contract (every tool.execute() is async,
      // ready or not), not a defect; the count is ratcheted by quality-budget.
      "@typescript-eslint/require-await": "warn",
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
      "@typescript-eslint/no-unsafe-enum-comparison": "error",
      "@typescript-eslint/unbound-method": "error",
      "@typescript-eslint/no-duplicate-type-constituents": "error",
      "no-unreachable": "error",
      "no-unused-labels": "error",
      "no-constant-condition": "error",
      "no-fallthrough": "error",

      // ---- budget rules ----
      // Warnings keep the lint run green while the remaining debt stays
      // visible. `npm run quality-budget` (Gate 5) ratchets the counts so they
      // can only go down.
      "complexity": ["warn", 10],
      "max-lines-per-function": ["warn", { max: 20, skipBlankLines: true, skipComments: true }],
      "max-depth": ["warn", 3],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],

      // ---- deliberately off ----
      // `any` is pervasive in vendored pi-* interfaces; banning it would force
      // hundreds of wrapper types for no safety gain. no-unsafe-* is off for the
      // same reason -- it is the `any`-unwrapping rule, not a defect rule.
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/no-base-to-string": "off",
      "@typescript-eslint/consistent-type-imports": "off",
      "@typescript-eslint/ban-ts-comment": "off",
      "@typescript-eslint/no-unused-expressions": "off",
    },
  },
);