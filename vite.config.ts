import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  build: {
    outDir: 'out/client',
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 1024 * 1024,
    sourcemap: false,
    lib: {
      entry: resolve(import.meta.dirname, 'src/client/index.tsx'),
      formats: ['cjs'],
      fileName: () => 'client.cjs',
    },
    rollupOptions: {
      external: ['react', 'react-dom', 'react/jsx-runtime'],
      output: {
        exports: 'named',
        codeSplitting: false,
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
})
