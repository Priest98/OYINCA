import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // `const { omitted, ...rest } = obj` is how a property is left out of a
      // spread (e.g. Logo keeps `size` off the <div>); the name is the point.
      "@typescript-eslint/no-unused-vars": ["error", { ignoreRestSiblings: true }],
      // Pages load their data when they open (`setLoading(true)` then fetch
      // in an effect). That's deliberate and safe; this rule is aimed at state
      // derived synchronously from props. Kept visible as a warning so new
      // derived-state effects still show up in review, without blocking CI.
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
