import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // Keep independently versioned libraries in bounded content-addressed objects.
  // Unchanged libraries can be reused by the OTA cache between interface releases.
  build: {
    target: ['chrome80', 'edge80', 'firefox78', 'safari13'],
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          const name = id.replaceAll('\\', '/')
          if (!name.includes('/node_modules/')) return undefined
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(name)) return 'vendor-react'
          if (name.includes('/node_modules/@supabase/')) return 'vendor-supabase'
          if (name.includes('/node_modules/livekit-client/')) return 'vendor-livekit'
          if (name.includes('/node_modules/pdfjs-dist/')) return 'vendor-pdf'
          if (name.includes('/node_modules/jszip/')) return 'vendor-zip'
          if (name.includes('/node_modules/lucide-react/')) return 'vendor-icons'
          return undefined
        },
      },
    },
  },
  server: { port: 3000, host: '0.0.0.0' },
  preview: { port: 3000, host: '0.0.0.0' },
})
