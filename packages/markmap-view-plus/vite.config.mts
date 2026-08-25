import { defineConfig } from 'vite';
import autoprefixer from 'autoprefixer';
import postcssCalc from 'postcss-calc';
import postcssNested from 'postcss-nested';

const css = {
  postcss: {
    plugins: [postcssNested(), postcssCalc(), autoprefixer()],
  },
};

const configEs = defineConfig({
  css,
  build: {
    emptyOutDir: false,
    lib: {
      entry: 'src/index.ts',
      formats: ['es'],
      fileName: 'index',
    },
    rollupOptions: {
      external: ['d3'],
    },
  },
});

const configJs = defineConfig({
  css,
  build: {
    emptyOutDir: false,
    outDir: 'dist/browser',
    minify: false,
    lib: {
      entry: 'src/index.ts',
      formats: ['iife'],
      fileName: () => 'index.js',
      name: 'markmap',
    },
    rollupOptions: {
      external: ['d3'],
      output: {
        extend: true,
        globals: {
          d3: 'd3',
        }
      }
    }
  },
});

export default process.env.TARGET === 'es' ? configEs : configJs;
