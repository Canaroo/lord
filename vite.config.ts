import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vite';

const root = import.meta.dirname;
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };

function listPublic(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listPublic(p));
    else out.push(relative(join(root, 'public'), p).split('\\').join('/'));
  }
  return out;
}

/** Writes sw.js with every built and public file, and a version unique to this build. */
function serviceWorker(): Plugin {
  return {
    name: 'beat-frets-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const built = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const files = ['./', ...built.filter((f) => f !== 'index.html'), ...listPublic(join(root, 'public'))];
      const version = `${pkg.version}-${Date.now().toString(36)}`;
      const src = readFileSync(join(root, 'src/pwa/sw-template.js'), 'utf8')
        .replace('__VERSION__', JSON.stringify(version))
        .replace('__FILES__', JSON.stringify(files, null, 1));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  base: './',
  plugins: [serviceWorker()],
  build: { target: 'es2020', assetsInlineLimit: 0, sourcemap: false },
  server: { host: true },
});
