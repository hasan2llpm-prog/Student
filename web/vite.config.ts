import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // Retain compatibility with older Android WebViews and mobile browsers.
  build: { target: ['chrome80', 'edge80', 'firefox78', 'safari13'] },
  server: { port: 3000, host: '0.0.0.0' },
  preview: { port: 3000, host: '0.0.0.0' },
})

