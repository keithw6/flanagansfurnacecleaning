/* Max's weekly SEO check of homeprosgroup.com (read only).
     NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt node tools/max/seo-audit.mjs [--out=FILE]
   Crawls every page in the sitemap and writes FILE (default max-out/seo-audit.json):
     { at, pages: [{url, status, title, titleLen, desc, descLen, h1, h1Count, canonical, noindex, words,
                    schema: [types], town, service, internalLinks, problems: [..]}],
       towns: {town: {pages, hub, problems}}, duplicates: {titles, descs}, brokenLinks: [{from, to, status}] }
   Problems flagged: missing/long/short title or description, no or several H1s, canonical not self,
   noindex on a sitemap page, thin text (< 600 words on a service page), no LocalBusiness schema on a
   town page, town name missing from title/H1 of a town page, links to pages that don't load. */
import { writeFileSync, mkdirSync } from 'fs';
import { dirname } from 'path';
const SITE = 'https://homeprosgroup.com';
const TOWNS = ['spruce-grove', 'stony-plain', 'edmonton', 'st-albert', 'devon', 'leduc', 'sherwood-park'];
const NICE = { 'spruce-grove': 'Spruce Grove', 'stony-plain': 'Stony Plain', edmonton: 'Edmonton', 'st-albert': 'St. Albert', devon: 'Devon', leduc: 'Leduc', 'sherwood-park': 'Sherwood Park' };
const out = (process.argv.find(a => a.startsWith('--out=')) || '--out=max-out/seo-audit.json').slice(6);
const dec = s => String(s || '').replace(/&amp;/g, '&').replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const get = async u => { try { const r = await fetch(u, { redirect: 'follow', headers: { 'User-Agent': 'HomeProsMaxSEO/1.0' } }); return { status: r.status, body: r.ok ? await r.text() : '' }; } catch (e) { return { status: 0, body: '' }; } };
const sm = await get(SITE + '/sitemap.xml');
const urls = [...sm.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim());
const pages = [], linkSet = new Map();
const pool = async (list, n, fn) => { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; await fn(list[k]); } })); };
await pool(urls, 6, async url => {
  const { status, body } = await get(url);
  const m = re => (body.match(re) || [])[1] || '';
  const title = dec(m(/<title[^>]*>([\s\S]*?)<\/title>/i)), desc = dec(m(/<meta\s+name=["']description["']\s+content=["']([^"']*)/i));
  const h1s = [...body.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)].map(x => dec(x[1].replace(/<[^>]+>/g, ' ')));
  const canonical = m(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)/i);
  const noindex = /<meta\s+name=["']robots["']\s+content=["'][^"']*noindex/i.test(body);
  const text = body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/gi, ' ');
  const words = text.split(/\s+/).filter(Boolean).length;
  const schema = [...new Set([...body.matchAll(/"@type"\s*:\s*"(\w+)"/g)].map(x => x[1]))];
  const slug = url.replace(SITE, '').replace(/^\//, '').replace(/\.html$/, '') || 'index';
  const town = TOWNS.find(t => slug === t || slug.startsWith(t + '-')) || '';
  const service = town ? slug.slice(town.length + 1) || 'hub' : '';
  const links = [...body.matchAll(/href=["'](\/[^"'#?]*|https:\/\/homeprosgroup\.com\/[^"'#?]*)/gi)].map(x => x[1].startsWith('/') ? SITE + x[1] : x[1]);
  links.forEach(l => { if (!linkSet.has(l)) linkSet.set(l, url); });
  const p = [];
  if (status !== 200) p.push(`page answers ${status}`);
  if (!title) p.push('no title'); else if (title.length > 65) p.push(`title ${title.length} chars (Google cuts ~60)`); else if (title.length < 30) p.push('title short');
  if (!desc) p.push('no meta description'); else if (desc.length > 160) p.push(`description ${desc.length} chars (cut at ~155)`); else if (desc.length < 70) p.push('description short');
  if (h1s.length !== 1) p.push(`${h1s.length} H1 headings`);
  if (canonical && canonical !== url) p.push(`canonical points to ${canonical}`);
  if (!canonical) p.push('no canonical');
  if (noindex) p.push('noindex on a sitemap page');
  if (town) {
    const name = NICE[town].toLowerCase();
    if (!title.toLowerCase().includes(name)) p.push('town missing from title');
    if (!(h1s[0] || '').toLowerCase().includes(name)) p.push('town missing from H1');
    if (!schema.some(t => /LocalBusiness|HVACBusiness|HomeAndConstructionBusiness/.test(t))) p.push('no LocalBusiness schema');
    if (service !== 'hub' && words < 600) p.push(`thin: ${words} words`);
    if (service === 'hub' && !/furnace|duct/i.test(title)) p.push('town hub title has no service keyword (furnace/duct cleaning)');
  }
  pages.push({ url, status, title, titleLen: title.length, desc, descLen: desc.length, h1: h1s[0] || '', h1Count: h1s.length, canonical, noindex, words, schema, town, service, internalLinks: links.length, problems: p });
});
const brokenLinks = [];
const known = new Set(pages.filter(p => p.status === 200).map(p => p.url));
await pool([...linkSet.keys()].filter(l => !known.has(l) && /\.html$|\/$/.test(l)), 6, async l => { const r = await get(l); if (r.status !== 200) brokenLinks.push({ from: linkSet.get(l), to: l, status: r.status }); });
const dup = key => { const m = {}; pages.forEach(p => { if (p[key]) (m[p[key]] = m[p[key]] || []).push(p.url); }); return Object.entries(m).filter(([, v]) => v.length > 1).map(([k, v]) => ({ text: k, urls: v })); };
const towns = {};
for (const t of TOWNS) { const ps = pages.filter(p => p.town === t); towns[t] = { pages: ps.length, hub: ps.find(p => p.service === 'hub')?.url || '', problems: ps.flatMap(p => p.problems.map(x => `${p.url.replace(SITE, '')}: ${x}`)) }; }
pages.sort((a, b) => a.url.localeCompare(b.url));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), pageCount: pages.length, pages, towns, duplicates: { titles: dup('title'), descs: dup('desc') }, brokenLinks }, null, 1));
console.log(`${pages.length} pages checked; ${pages.filter(p => p.problems.length).length} with problems; ${brokenLinks.length} broken internal links`);
for (const t of TOWNS) console.log(`  ${NICE[t]}: ${towns[t].pages} pages, ${towns[t].problems.length} problems`);
console.log('wrote', out);
