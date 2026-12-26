import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

export default tseslint.config(
  { ignores: ["**/dist/**", "**/dev-dist/**", "spikes/**", "supabase/**", "data/**", "**/node_modules/**", "api/_eve.mjs", "api/_realtime.mjs", "api/_tts.mjs", "api/_alerts.mjs", "api/_nav.mjs"] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ["apps/app/**/*.{ts,tsx}"],
    languageOptions: { globals: globals.browser },
    plugins: { "react-hooks": reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    // Journeys run in Node; the functions they send to the page run in the iPhone's Safari.
    files: ["e2e/**/*.mjs"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
);
