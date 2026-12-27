import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const fromNext = createRequire(require.resolve('next/package.json'));
assert.equal(fromNext('postcss/package.json').version, '8.5.35');

// Exercise both Workbox paths, including the webpack plugin's nested build copy.
const fromPwa = createRequire(require.resolve('@ducanh2912/next-pwa'));
const fromWebpack = createRequire(fromPwa.resolve('workbox-webpack-plugin'));
for (const [label, parent] of [['next-pwa', fromPwa], ['webpack-plugin', fromWebpack]]) {
  const fromBuild = createRequire(parent.resolve('workbox-build'));
  const fromTerser = createRequire(fromBuild.resolve('@rollup/plugin-terser'));
  assert.equal(fromTerser('serialize-javascript/package.json').version, '7.1.6');
  assert.equal(typeof fromTerser('serialize-javascript'), 'function', 'CJS export required');
  const terser = fromBuild('@rollup/plugin-terser');
  const plugin = terser({ maxWorkers: 1, mangle: { properties: { regex: /^_|_$/ } } });
  const result = await plugin.renderChunk(
    'globalThis.result = ({_private: 21})._private * 2;', {}, { format: 'iife', sourcemap: true },
  );
  assert.equal(plugin.numOfWorkersUsed, 1, 'Must run the actual worker thread');
  assert.ok(result.map, 'Source map must survive option serialization');
  assert.ok(!result.code.includes('_private'), 'RegExp property mangling must run');
  const sandbox = {};
  runInNewContext(result.code, sandbox);
  assert.equal(sandbox.result, 42);
  console.log(`${label}: CJS + Terser worker + RegExp + source map passed`);
}
