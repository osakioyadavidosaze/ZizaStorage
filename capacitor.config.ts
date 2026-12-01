import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.zizavault.app",
  appName: "Ziza Vault",
  webDir: "out",
  android: {
    allowMixedContent: false,
  },
};

export default config;
