import { access, cp, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDirectory, '../..');
const publicDirectory = resolve(scriptDirectory, '../public');
const localAssets = resolve(projectRoot, 'src/alpha/public');

await mkdir(resolve(publicDirectory, 'assets'), { recursive: true });
const faviconSource = resolve(localAssets, 'assets/369-favicon.svg');
const faviconTarget = resolve(publicDirectory, 'assets/369-favicon.svg');
// Fresh clones do not have ../../src/alpha (untracked); the committed public/assets favicon is then used as-is.
await access(faviconSource).then(() => cp(faviconSource, faviconTarget), () => access(faviconTarget));

await build({
  entryPoints: [resolve(scriptDirectory, 'wallet-connect-entry.js')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2020'],
  minify: true,
  outfile: resolve(publicDirectory, 'wallet-connect.bundle.js'),
});

for (const file of ['scan.html', 'styles.css', 'worker-app.js', 'privacy.html']) {
  await access(resolve(publicDirectory, file));
}

console.log('Worker assets verified. Favicon and combined MetaMask Connect EVM / WalletConnect browser bundle refreshed; Worker UI/API/privacy files were not overwritten.');
