import type { CapacitorConfig } from '@capacitor/cli'

// CAP_SERVER_URL makes the APK load the deployed site, so the API stays same-origin
// and every deploy updates the app. Without it the APK runs the bundled dist/.
const serverUrl = process.env.CAP_SERVER_URL

const config: CapacitorConfig = {
  appId: 'com.booost.app',
  appName: 'BOOOST',
  webDir: 'dist',
  ...(serverUrl ? { server: { url: serverUrl } } : {}),
}

export default config
