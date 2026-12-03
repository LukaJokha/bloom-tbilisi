// Sites enforces owner-private access, including service-token access to the updater.
// Keep this Site owner-private; refresh endpoints are not anonymous public APIs.
const embeddedAssets = /* EMBEDDED_ASSETS */ {};
const seedCatalog = /* SEED_CATALOG */ {};
export const WOLT_URL = 'https://wolt.com/ka/geo/tbilisi/venue/bloom-tbilisi1';
const CATALOG_KEY = 'bloom/catalog-v1.json';
const STATUS_KEY = 'bloom/sync-status-v1.json';
const upstreamHeaders = {'User-Agent':'Mozilla/5.0', 'Accept-Language':'ka,en;q=0.8', 'Cache-Control':'no-cache'};

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {status, headers:{'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'}});
}
export function extractPageData(html) {
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!/\btype=["']application\/json["']/i.test(match[1])) continue;
    let state;
    try { state = JSON.parse(match[2]); } catch { continue; }
    if (!Array.isArray(state?.queries)) continue;
    const find = (first, second) => state.queries.find(q => q.queryKey?.[0] === first && q.queryKey?.[1] === second)?.state?.data;
    const assortment = find('venue-assortment', 'category-listing');
    const venue = find('venue', 'static')?.venue;
    if (assortment && venue) return {assortment, venue};
  }
  throw new Error('Wolt did not return a complete catalog. Previous catalog preserved.');
}
export function extractLinks(html) {
  const links = new Map();
  for (const match of html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>/gi)) {
    let url;
    try { url = new URL(match[1].replaceAll('&amp;', '&'), WOLT_URL); } catch { continue; }
    const item = url.pathname.match(/-itemid-([a-f0-9]{24})$/);
    if (item && url.origin === 'https://wolt.com' && url.href.startsWith(WOLT_URL + '/')) links.set(item[1], url.origin + url.pathname);
  }
  return links;
}
function assetId(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'imageproxy.wolt.com' || !/^\/assets\/[a-f0-9]{24}$/.test(parsed.pathname)) throw new Error('Unexpected product image source.');
  return parsed.pathname.split('/').pop();
}
export function normalizeCatalog(page, links, capturedAt, previous = seedCatalog) {
  const {assortment, venue} = page;
  if (!Array.isArray(assortment.items) || !assortment.items.length || !Array.isArray(assortment.categories) || !assortment.categories.length) throw new Error('Empty Wolt catalog. Previous catalog preserved.');
  const memberships = new Map();
  const categories = assortment.categories.map(c => {
    if (!c.id || !c.name || !Array.isArray(c.item_ids) || typeof c.slug !== 'string') throw new Error('Invalid source category.');
    for (const id of c.item_ids) {
      if (!memberships.has(id)) memberships.set(id, []);
      memberships.get(id).push(c.id);
    }
    return {id:c.id, name:c.name.trim(), description:(c.description || '').trim(), slug:c.slug};
  });
  const itemMap = new Map(assortment.items.map(p => [p.id, p]));
  if (itemMap.size !== assortment.items.length || itemMap.size !== memberships.size) throw new Error('Incomplete or duplicate source products.');
  const products = [...memberships].map(([id, categories]) => {
    const item = itemMap.get(id);
    const direct = links.get(id);
    if (!item || !/^[a-f0-9]{24}$/.test(id) || !item.name?.trim() || !Number.isInteger(item.price) || item.price <= 0 || !item.images?.[0]?.url) throw new Error('Invalid product data.');
    if (!direct || !direct.endsWith('-itemid-' + id)) throw new Error('Direct product link missing: ' + id);
    const sourceImage = item.images[0].url;
    const imageKey = assetId(sourceImage);
    const originalPrice = item.original_price ?? null;
    if (originalPrice !== null && (!Number.isInteger(originalPrice) || originalPrice <= item.price)) throw new Error('Invalid original price.');
    return {id, name:item.name.trim().replace(/\s+/g, ' '), description:(item.description || '').trim(), price:item.price,
      originalPrice, available:!item.disabled_info, categories, image:`media/${id}/${imageKey}`, sourceImage, woltUrl:direct};
  });
  return {
    store:{name:venue.name, phone:venue.phone, address:previous.store?.address || 'გიორგი ჭყონდიდელის ქუჩა 26, თბილისი',
      woltUrl:WOLT_URL, mapsUrl:previous.store?.mapsUrl || 'https://www.google.com/maps?cid=6158976906873746648'},
    source:{url:WOLT_URL, capturedAt, currency:'GEL', priceUnit:'tetri', refreshIntervalHours:5}, categories, products,
  };
}
async function fetchHtml(url, fetcher) {
  const response = await fetcher(url, {headers:upstreamHeaders, signal:AbortSignal.timeout(45000), redirect:'follow'});
  if (!response.ok) throw new Error(`Wolt source unavailable (${response.status}).`);
  const html = await response.text();
  if (html.length > 8_000_000) throw new Error('Unexpected source size.');
  return html;
}
export async function readCatalog(env) {
  if (env.BUCKET) {
    const saved = await env.BUCKET.get(CATALOG_KEY);
    if (saved) return saved.json();
  }
  return seedCatalog;
}
export async function refreshCatalog(env, fetcher = fetch) {
  if (!env.BUCKET) throw new Error('Catalog storage is not configured.');
  const startedAt = new Date().toISOString();
  try {
    const previous = await readCatalog(env);
    const html = await fetchHtml(WOLT_URL, fetcher);
    const page = extractPageData(html);
    const links = extractLinks(html);
    const categoryUrls = page.assortment.categories.map(c => WOLT_URL + '/items/' + encodeURIComponent(c.slug));
    // Small bounded batches keep upstream load and memory predictable.
    for (let index = 0; index < categoryUrls.length; index += 3) {
      const pages = await Promise.all(categoryUrls.slice(index, index + 3).map(url => fetchHtml(url, fetcher)));
      for (const categoryHtml of pages) for (const [id, url] of extractLinks(categoryHtml)) links.set(id, url);
    }
    const catalog = normalizeCatalog(page, links, new Date().toISOString(), previous);
    // The entire validated snapshot is published atomically in one R2 write.
    await env.BUCKET.put(CATALOG_KEY, JSON.stringify(catalog), {httpMetadata:{contentType:'application/json'}});
    const report = {ok:true, startedAt, capturedAt:catalog.source.capturedAt, products:catalog.products.length,
      available:catalog.products.filter(p => p.available).length, categories:catalog.categories.length};
    try { await env.BUCKET.put(STATUS_KEY, JSON.stringify(report), {httpMetadata:{contentType:'application/json'}}); } catch { /* the validated catalog has already been published */ }
    return report;
  } catch (error) {
    const report = {ok:false, startedAt, failedAt:new Date().toISOString(), error:error.message};
    try { await env.BUCKET.put(STATUS_KEY, JSON.stringify(report), {httpMetadata:{contentType:'application/json'}}); } catch { /* preserve original failure */ }
    throw error;
  }
}
function embeddedResponse(pathname, method = 'GET') {
  const asset = embeddedAssets[pathname];
  if (!asset) return null;
  const headers = {'Content-Type':asset.type, 'X-Content-Type-Options':'nosniff', 'Cache-Control':pathname.endsWith('.html') ? 'no-store' : /\.(js|css)$/.test(pathname) ? 'no-cache' : 'public, max-age=86400'};
  if (method === 'HEAD') return new Response(null, {headers});
  return new Response(Uint8Array.from(atob(asset.body), char => char.charCodeAt(0)), {headers});
}
async function productImage(request, env, id, imageKey) {
  const catalog = await readCatalog(env);
  const product = catalog.products.find(p => p.id === id);
  if (!product || assetId(product.sourceImage) !== imageKey) return new Response('Not found', {status:404});
  const original = seedCatalog.products?.find(p => p.id === id && p.sourceImage === product.sourceImage);
  if (original) {
    const response = embeddedResponse('/' + original.image, request.method);
    if (response) return response;
  }
  const key = 'bloom/images/' + imageKey;
  const saved = await env.BUCKET?.get(key);
  const headers = {'Cache-Control':'public, max-age=31536000, immutable', 'X-Content-Type-Options':'nosniff'};
  if (saved) return new Response(request.method === 'HEAD' ? null : saved.body, {headers:{...headers, 'Content-Type':saved.httpMetadata?.contentType || 'image/jpeg'}});
  const upstream = await fetch(product.sourceImage, {signal:AbortSignal.timeout(20000)});
  if (!upstream.ok) return new Response('Image unavailable', {status:502});
  const type = upstream.headers.get('Content-Type')?.split(';')[0];
  if (!['image/jpeg','image/png','image/webp','image/avif'].includes(type)) return new Response('Invalid image', {status:502});
  const bytes = await upstream.arrayBuffer();
  if (bytes.byteLength > 12_000_000) return new Response('Image too large', {status:502});
  if (env.BUCKET) await env.BUCKET.put(key, bytes, {httpMetadata:{contentType:type}});
  return new Response(request.method === 'HEAD' ? null : bytes, {headers:{...headers, 'Content-Type':type}});
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/catalog/refresh') {
        if (request.method !== 'POST') return json({error:'Use POST'}, 405);
        const origin = request.headers.get('Origin');
        if (origin && origin !== url.origin) return json({error:'Origin rejected'}, 403);
        if (!request.headers.get('Content-Type')?.startsWith('application/json')) return json({error:'Use application/json'}, 415);
        return json(await refreshCatalog(env));
      }
      if (!['GET','HEAD'].includes(request.method)) return json({error:'Method not allowed'}, 405);
      if (url.pathname === '/api/catalog') return json(await readCatalog(env));
      if (url.pathname === '/api/catalog/status') {
        const catalog = await readCatalog(env);
        const status = await env.BUCKET?.get(STATUS_KEY);
        return json({capturedAt:catalog.source.capturedAt, products:catalog.products.length, directLinks:catalog.products.filter(p => p.woltUrl.endsWith('-itemid-' + p.id)).length, lastAttempt:status ? await status.json() : null});
      }
      if (url.pathname === '/catalog-data.js') {
        const catalog = await readCatalog(env);
        return new Response('window.BLOOM_CATALOG = ' + JSON.stringify(catalog) + ';\n', {headers:{'Content-Type':'text/javascript; charset=utf-8', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'}});
      }
      if (url.pathname === '/sync-instructions') return json({
        purpose:'Refresh Bloom Tbilisi from its public Wolt catalog without republishing.',
        source:WOLT_URL, writer:{method:'POST', path:'/api/catalog/refresh', contentType:'application/json', body:{}},
        verification:{method:'GET', path:'/api/catalog/status', mustMatch:['capturedAt','products'], directLinks:'must equal products'},
        access:'Use current get_site service access for this owner-private Site. Keep credentials only in memory. No visitor login or local files are needed.',
        failure:'The previous catalog stays available. Retry once on a temporary network error; report persistent failures. Do not write source files or republish.',
      });
      const media = url.pathname.match(/^\/media\/([a-f0-9]{24})\/([a-f0-9]{24})$/);
      if (media) return await productImage(request, env, media[1], media[2]);
      return embeddedResponse(url.pathname === '/' ? '/index.html' : url.pathname, request.method) || new Response('Not found', {status:404});
    } catch (error) {
      return json({error:error.message || 'Catalog temporarily unavailable'}, 502);
    }
  },
};
