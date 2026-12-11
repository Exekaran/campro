import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

const apiTarget = process.env.VITE_API_ORIGIN || 'http://127.0.0.1:4000';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
  preview: {
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
  build: {
    rolldownOptions: {
      output: {
        manualChunks: (id) => {
          if (id.includes('node_modules/konva') || id.includes('node_modules/react-konva')) {
            return 'konva';
          }
          if (id.includes('node_modules/three') || id.includes('node_modules/@react-three')) {
            return 'three';
          }
          if (
            id.includes('node_modules/jspdf') ||
            id.includes('node_modules/pdfjs-dist') ||
            id.includes('node_modules/html2canvas')
          ) {
            return 'pdf';
          }
          if (id.includes('node_modules/leaflet') || id.includes('node_modules/maplibre-gl')) {
            return 'map';
          }
          return undefined;
        },
      },
    },
  },
});
