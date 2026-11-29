import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// En développement, /api est relayé vers le serveur Express (modifiable via DEV_API_URL).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: process.env.DEV_API_URL || 'http://localhost:3001', changeOrigin: true },
    },
  },
});
