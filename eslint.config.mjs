import tseslint from "typescript-eslint";
export default [
  { ignores: ["node_modules/**", "dist/**", ".wrangler/**", "quality/runs/**", "docs/**", "test-results/**", "playwright-report/**"] },
  ...tseslint.configs.recommended.map(config => ({ ...config, files: ["src/**/*.ts", "src/**/*.tsx", "tests/**/*.ts", "tests/**/*.tsx"] })),
  // Explicitly discarded object-rest fields (including private session fields) are intentional, not dead code.
  { files: ["src/**/*.ts", "src/**/*.tsx", "tests/**/*.ts", "tests/**/*.tsx"], rules: { "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", ignoreRestSiblings: true, reportUsedIgnorePattern: true }] } },
];
