import {build} from 'esbuild';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
if(!process.argv[2]) throw Error('Provide a temporary output file outside public/');
await build({entryPoints:[fileURLToPath(new URL('../safety/worker.js',import.meta.url))],
  bundle:true,format:'esm',platform:'browser',target:'es2022',loader:{'.html':'text','.txt':'text'},outfile:resolve(process.argv[2])});
