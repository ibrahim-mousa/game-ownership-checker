import { readFileSync } from 'node:fs';

const HEADER = 'src/header.txt';

/** Puts the header on top, copies its version into the code, and turns .css files into strings. */
const userscript = {
  name: 'userscript',
  buildStart() {
    this.addWatchFile(HEADER);
  },
  transform(code, id) {
    if (!id.endsWith('.css')) return null;
    const escaped = code.replace(/[`\\]|\$\{/g, '\\$&');
    return { code: `export default \`\n${escaped}\`;`, map: null };
  },
  renderChunk(code) {
    const header = readFileSync(HEADER, 'utf8');
    const [, version] = header.match(/@version\s+(\S+)/);
    return `${header}\n${code.replace('__VERSION__', version)}`;
  },
};

export default {
  input: 'src/main.js',
  output: { file: 'owned-on-steam.user.js', format: 'iife', indent: '  ' },
  plugins: [userscript],
};
