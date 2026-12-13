import { defineConfig, mergeConfig } from "vitest/config";

import viteConfig from "./vite.config.ts";

// Service days, masks and clock times are Belgian: run every test in Brussels
// time, whatever the machine or CI runner is set to.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: { env: { TZ: "Europe/Brussels" } },
  }),
);
