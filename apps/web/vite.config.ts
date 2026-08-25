import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'
import autoprefixer from 'autoprefixer'
import postcssCalc from 'postcss-calc'
import postcssNested from 'postcss-nested'

// https://vite.dev/config/
export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  resolve: {
    // Consume the editable renderer source in dev/build while TypeScript reads
    // the workspace package declarations.
    alias: {
      'markmap-plus': fileURLToPath(new URL('../../node_modules/markmap-plus/dist/index.js', import.meta.url)),
      'markmap-view-plus': fileURLToPath(new URL('../../packages/markmap-view-plus/src/index.ts', import.meta.url)),
    },
  },
  css: {
    postcss: {
      // The editable markmap renderer still uses Sass-like `&-suffix`
      // nesting, which must be expanded before Vite's native CSS nesting.
      plugins: [postcssNested(), postcssCalc({}), autoprefixer()],
    },
  },
  build: {
    outDir: process.env.VITE_OUT_DIR || 'dist',
    emptyOutDir: true,
  },
  plugins: [
    react({
      babel: {
        plugins: [['babel-plugin-react-compiler']],
      },
    }),
  ],
})
