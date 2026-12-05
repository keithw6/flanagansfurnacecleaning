/* Bundles each app into one self-contained HTML file that opens from anywhere:
   an email attachment, a USB stick, a phone's Files app.
   Run: node tools/tally/build-single.mjs                                  */
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const read = f => readFileSync(join(here, f), 'utf8');
const safe = js => js.replace(/<\/script/gi, '<\\/script');
mkdirSync(join(here, 'dist'), { recursive: true });

for (const [src, out] of [['crew.html', 'tally-crew.html'], ['office.html', 'tally-office.html']]) {
  let html = read(src);
  html = html.replace(/<link rel="manifest"[^>]*>\n/, '').replace(/<link rel="apple-touch-icon"[^>]*>\n/, '');
  html = html.replace(/<link rel="icon"[^>]*>/, '<link rel="icon" href="data:image/svg+xml,' + encodeURIComponent(read('icon.svg').trim()) + '">');
  html = html.replace('<link rel="stylesheet" href="css/app.css">', () => '<style>\n' + read('css/app.css') + '\n</style>');
  html = html.replace('<script src="js/common.js"></script>', '<script>window.TALLY_SINGLE = true;</script>\n<script src="js/common.js"></script>');
  html = html.replace(/<script src="js\/([a-z-]+)\.js"><\/script>/g, (_, name) => '<script>\n' + safe(read(`js/${name}.js`)) + '\n</script>');
  writeFileSync(join(here, 'dist', out), html);
  console.log('built dist/' + out + ' (' + Math.round(html.length / 1024) + ' KB)');
}
