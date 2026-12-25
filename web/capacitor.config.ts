import type { CapacitorConfig } from '@capacitor/cli';
const config: CapacitorConfig = {
 appId: 'com.studentiraq.app.capacitorpreview',
 appName: 'Student Preview',
 webDir: 'dist',
 server: { hostname: 'localhost', androidScheme: 'https', cleartext: false },
 android: { allowMixedContent: false, webContentsDebuggingEnabled: false, captureInput: true },
 plugins: { Keyboard: { resizeOnFullScreen: true }, PushNotifications: { presentationOptions: ['alert','badge'] } }
};
export default config;
