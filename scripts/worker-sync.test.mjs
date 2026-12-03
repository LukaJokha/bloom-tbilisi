import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import worker, {WOLT_URL, extractPageData, extractLinks, normalizeCatalog, refreshCatalog} from '../worker/index.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = JSON.parse(fs.readFileSync(path.join(root,'scripts/fixtures/wolt-catalog.json'),'utf8'));
const raw = '<script type="application/json">' + JSON.stringify(fixture.state) + '</script>';
const page = extractPageData(raw);
const categoryHtml = new Map(page.assortment.categories.map(c=>[WOLT_URL+'/items/'+encodeURIComponent(c.slug),c.item_ids.map(id=>'<a href="'+fixture.links[id]+'">Product</a>').join('')]));
const links = extractLinks(raw);
for (const html of categoryHtml.values()) for (const [id,url] of extractLinks(html)) links.set(id,url);
const catalog = JSON.parse(fs.readFileSync(path.join(root,'dist/catalog.json'),'utf8'));
class MemoryBucket {
  data = new Map();
  async get(key) {
    if (!this.data.has(key)) return null;
    const value = this.data.get(key);
    return {json:async()=>JSON.parse(value), body:value};
  }
  async put(key,value) { this.data.set(key,value); }
}
const fixtureFetcher = async url => new Response(url===WOLT_URL?raw:categoryHtml.get(url) || '',{status:200});
test('all public source products have their exact Wolt product URL',()=>{
  const normalized = normalizeCatalog(page,links,'2026-12-04T00:00:00Z',catalog);
  assert.equal(normalized.products.length,page.assortment.items.length);
  for (const product of normalized.products) {
    assert.equal(product.woltUrl,links.get(product.id));
    assert.ok(product.woltUrl.endsWith('-itemid-'+product.id));
    assert.equal(product.price,page.assortment.items.find(p=>p.id===product.id).price);
  }
});
test('changes to price, stock, new and removed products are reflected without editing source files',()=>{
  const changed = structuredClone(page);
  const old = changed.assortment.items[0];
  old.price += 100;
  old.disabled_info = {disable_text:'Sold out'};
  const removedId = changed.assortment.items[1].id;
  changed.assortment.items = changed.assortment.items.filter(p=>p.id!==removedId);
  for (const c of changed.assortment.categories) c.item_ids = c.item_ids.filter(id=>id!==removedId);
  const id = 'abcdefabcdefabcdefabcdef';
  changed.assortment.items.push({...structuredClone(old),id,name:'TEST ONLY',price:1234,original_price:null});
  changed.assortment.categories[0].item_ids.push(id);
  const changedLinks = new Map(links);
  changedLinks.set(id,WOLT_URL+'/test-only-itemid-'+id);
  const result = normalizeCatalog(changed,changedLinks,'2026-12-04T00:00:00Z',catalog);
  assert.equal(result.products.find(p=>p.id===old.id).price,old.price);
  assert.equal(result.products.find(p=>p.id===old.id).available,false);
  assert.equal(result.products.some(p=>p.id===removedId),false);
  assert.equal(result.products.find(p=>p.id===id).price,1234);
});
test('malformed or incomplete source fails closed instead of removing products',()=>{
  assert.throws(()=>extractPageData('<html>Temporarily unavailable</html>'));
  assert.throws(()=>normalizeCatalog({...page,assortment:{...page.assortment,items:[]}},links,'now',catalog));
  const missing = new Map(links);missing.delete(page.assortment.items[0].id);
  assert.throws(()=>normalizeCatalog(page,missing,'now',catalog));
});
test('updater persists one full snapshot; a later upstream failure preserves it',async()=>{
  const env = {BUCKET:new MemoryBucket()};
  const result = await refreshCatalog(env,fixtureFetcher);
  assert.equal(result.ok,true);
  const readback = await (await worker.fetch(new Request('https://example.com/api/catalog'),env)).json();
  assert.equal(readback.products.length,catalog.products.length);
  assert.equal(readback.source.capturedAt,result.capturedAt);
  await assert.rejects(refreshCatalog(env,async()=>new Response('Unavailable',{status:503})));
  const preserved = await (await worker.fetch(new Request('https://example.com/api/catalog'),env)).json();
  assert.deepEqual(preserved,readback);
  const status = await (await worker.fetch(new Request('https://example.com/api/catalog/status'),env)).json();
  assert.equal(status.lastAttempt.ok,false);
  assert.equal(status.directLinks,catalog.products.length);
});
test('refresh rejects GET, non-JSON and cross-origin browser writes',async()=>{
  const url = 'https://example.com/api/catalog/refresh';
  assert.equal((await worker.fetch(new Request(url),{})).status,405);
  assert.equal((await worker.fetch(new Request(url,{method:'POST'}),{})).status,415);
  assert.equal((await worker.fetch(new Request(url,{method:'POST',headers:{Origin:'https://other.example','Content-Type':'application/json'}}),{})).status,403);
});
