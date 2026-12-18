import {build} from 'esbuild';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
if(!process.argv[2]) throw Error('Provide a temporary output file outside public/');
await build({entryPoints:[fileURLToPath(new URL('../safety/combined.js',import.meta.url))],
  minify:true,legalComments:'inline',bundle:true,format:'esm',platform:'browser',target:'es2022',loader:{'.html':'text','.txt':'text'},outfile:resolve(process.argv[2])});
