import { join } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwind from "@tailwindcss/vite";

const testState = process.env.CLASSJOURNAL_TEST_STATE;
export default defineConfig({
  plugins: [
    react(),
    tailwind(),
    cloudflare(
      testState
        ? {
            configPath: join(testState, "wrangler.json"),
            persistState: { path: testState },
            config: () => ({
              vars: {
                BETTER_AUTH_SECRET:
                  "local-e2e-secret-for-virtual-authenticator",
                BETTER_AUTH_URL: "http://localhost:5181",
                PASSKEY_RP_ID: "localhost",
                PASSWORD_PEPPER: "local-e2e-only-password-pepper",
              },
            }),
          }
        : {},
    ),
  ],
});
