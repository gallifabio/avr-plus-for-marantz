import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.github.marantzremote',
  appName: 'AVR+ for Marantz',
  webDir: 'dist/avr-plus/browser',
  android: {
    // The UI talks to the receiver through the native Telnet plugin, no HTTP needed.
    allowMixedContent: false,
  },
};

export default config;
