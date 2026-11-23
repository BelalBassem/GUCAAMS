import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // The campus gate (three.js, about 550 kB) is its own chunk, loaded only on the
    // sign-in pages; every other chunk stays far below this.
    chunkSizeWarningLimit: 600,
  },
})
