// A standalone service client: no browser cookies, local DB, or visitor identity.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const SITE = 'https://bloom-tbilisi-catalog.lukadadu.chatgpt.site';
const input = await new Promise((resolve,reject)=>{
  let buffer='';
  const terminal=process.stdin.isTTY;
  if(terminal)process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8');
  process.stderr.write('Ready for private service credential JSON on stdin (input is hidden).\n');
  const done=()=>{if(terminal)process.stdin.setRawMode(false);process.stdin.pause();process.stdin.removeAllListeners('data');};
  process.stdin.on('data',chunk=>{
    if(chunk.includes('\u0003')){done();reject(new Error('Cancelled'));return;}
    buffer+=chunk;
    if(/[\r\n]/.test(buffer)){done();resolve(JSON.parse(buffer.trim()));}
  });
  process.stdin.resume();
});
const headers={'OAI-Sites-Authorization':'Bearer '+input.token};
async function request(endpoint, options={}) {
  const response=await fetch(SITE+endpoint,{...options,headers:{...headers,...options.headers},signal:AbortSignal.timeout(180000)});
  if(!response.ok)throw new Error('Service request failed: '+endpoint+' ('+response.status+') '+(await response.text()).slice(0,300));
  return response.json();
}
const instructions=await request('/sync-instructions');
if(instructions.writer.path!=='/api/catalog/refresh')throw new Error('Unexpected writer path');
const update=await request(instructions.writer.path,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
const status=await request('/api/catalog/status');
const catalog=await request('/api/catalog');
if(!update.ok||status.capturedAt!==update.capturedAt||status.products!==update.products||status.directLinks!==status.products||catalog.products.length!==status.products)throw new Error('Refresh/readback mismatch');
for(const p of catalog.products)if(!p.woltUrl.endsWith('-itemid-'+p.id))throw new Error('Wrong direct link');
const report={verifiedAt:new Date().toISOString(),...update,readbackVerified:true,directLinks:status.directLinks,instructionsAccessible:true};
fs.writeFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../data/live-sync-report.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
