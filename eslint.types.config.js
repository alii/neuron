import functional from "eslint-plugin-functional";
import tseslint from "typescript-eslint";

// These rules need types, and bun lint can't give types to a plugin yet, so
// ESLint runs them. The rest are in eslint.config.js.
export default tseslint.config({
  files: ["src/**/*.ts"],
  plugins: { functional },
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
  },
  rules: {
    "functional/immutable-data": "error",
    "functional/type-declaration-immutability": [
      "error",
      { rules: [{ identifiers: ".+", immutability: "ReadonlyShallow", comparator: "AtLeast" }] },
    ],
  },
});
