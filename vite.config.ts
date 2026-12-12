import { defineConfig, type Plugin } from 'vite';

const fixtureId = 'virtual:little-grove-fixture';

function demoFixture(): Plugin {
  return {
    name: 'little-grove-demo-fixture',
    resolveId: id => id === fixtureId ? '\0' + id : undefined,
    async load(id) {
      if (id !== '\0' + fixtureId) return;
      const { makeDemoFixture } = await import('./scripts/demo-fixture.mjs');
      return 'export default ' + JSON.stringify(makeDemoFixture());
    },
  };
}

export default defineConfig(({ mode }) => mode === 'browser-demo'
  ? { base: './', plugins: [demoFixture()], build: { outDir: 'dist-demo', license: { fileName: 'third-party-notices.txt' } } }
  : { server: { proxy: { '/api': 'http://127.0.0.1:4173' } } });
