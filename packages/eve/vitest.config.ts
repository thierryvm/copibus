import { defineConfig } from "vitest/config";

// Service days, masks and clock times are Belgian: run every test in Brussels
// time, whatever the machine or CI runner is set to.
export default defineConfig({
  test: { env: { TZ: "Europe/Brussels" } },
});
