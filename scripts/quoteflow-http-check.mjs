import assert from 'node:assert/strict';
import {existsSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs';
const origin=process.env.QUOTEFLOW_TEST_API ?? 'http://localhost:4012';
const output='outputs/quoteflow';mkdirSync(output,{recursive:true});
const checks=[];
const pass=(name)=>{checks.push(name);console.log(`PASS ${name}`);};
async function call(path,{token,role='sales',body,status=200,raw=false}={}){
  const r=await fetch(`${origin}/${path}`,{signal:AbortSignal.timeout(40000),method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',...(token?{'x-quoteflow-demo-token':token,'x-quoteflow-role':role}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(r.status!==status)throw new Error(`${path.replace(/public\/[^/]+/,'public/[redacted]')}: expected ${status}, got ${r.status} ${(await r.text()).slice(0,200)}`);
  return raw?Buffer.from(await r.arrayBuffer()):r.json();
}
const sessionFile=`${output}/http-sessions.local`;
let sessions=existsSync(sessionFile)?JSON.parse(readFileSync(sessionFile,'utf8')):null;
if(!sessions || sessions.origin!==origin){sessions={origin,first:await call('quoteflow/demo/sandboxes',{body:{},status:201}),second:await call('quoteflow/demo/sandboxes',{body:{},status:201})};writeFileSync(sessionFile,JSON.stringify(sessions));}
const {first,second}=sessions,token=first.token;
const base=`organizations/${first.organization_id}/quoteflow`;
await call(`${base}/snapshot`,{status:401});
await call(`organizations/${second.organization_id}/quoteflow/snapshot`,{token,status:403});pass('unauthenticated and cross-tenant access denied');
const data=await call(`${base}/snapshot`,{token});
assert.equal(data.catalog.length,120);assert.equal(data.accounts.filter(a=>a.role==='sales').length,3);assert.equal(data.accounts.filter(a=>a.role==='manager').length,2);pass('real sandbox catalog and team seeded');
const customer=data.customers.find(c=>c.name==='明盛室內設計');
const body={customer_id:customer.id,title:'HTTP 安全驗收浴室',valid_until:new Date(Date.now()+86400000*14).toISOString().slice(0,10),tax_rule_id:data.rules.find(r=>r.kind==='tax'&&Number(r.value)===5).id,discount_percent:0,notes:'安全驗收',payment_terms:'訂金30%，完工驗收付款',items:data.catalog.filter(c=>c.sku.startsWith('BATH-')).map(c=>({catalog_id:c.id,quantity:c.sku==='BATH-004'?18:['BATH-001','BATH-002','BATH-003'].includes(c.sku)?6:1,rule_ids:[]}))};
await call(`${base}/preview`,{token,body:{...body,items:[{catalog_id:body.items[0].catalog_id,quantity:-1}]},status:400});
await call(`${base}/preview`,{token,body:{...body,items:[{catalog_id:body.items[0].catalog_id,quantity:1,unit_price:1}]},status:403});pass('invalid quantity and Sales price override denied');
const created=await call(`${base}/quotes`,{token,body,status:201});const quote=`${base}/quotes/${created.id}`;
const version={version_id:created.version_id};
const detail=await call(quote,{token});assert.equal(detail.versions[0].total,135135);assert.equal(detail.versions[0].snapshot.total_cost,84600);pass('create and persisted cost/tax calculation');
const amy=data.accounts.find(a=>a.name==='陳怡安 Amy');
await call(`${base}/accounts`,{token,role:'admin',body:{id:amy.id,can_view_cost:false},status:201});
try {const safe=await call(quote,{token});assert.ok(!JSON.stringify(safe).match(/"(?:unit_cost|total_cost|margin|margin_percent|cost)"/));pass('Sales cost permission removes nested costs');}
finally {await call(`${base}/accounts`,{token,role:'admin',body:{id:amy.id,can_view_cost:true},status:201});}
await call(`${base}/settings`,{token,body:data.settings,status:403});pass('Sales cannot change company settings');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aT1EAAAAASUVORK5CYII=','base64');
await call(`${quote}/files`,{token,body:{...version,filename:'invalid.png',content_type:'image/png',base64:Buffer.from('<script>alert(1)</script>').toString('base64')},status:400});
const privateFile=await call(`${quote}/files`,{token,body:{...version,filename:'內部照片.png',content_type:'image/png',base64:png.toString('base64'),public_to_customer:false},status:201});
const publicFile=await call(`${quote}/files`,{token,body:{...version,filename:'現場照片.png',content_type:'image/png',base64:png.toString('base64'),public_to_customer:true},status:201});
const fileDetail=await call(quote,{token});const internalId=fileDetail.files.find(f=>f.file.original_filename==='內部照片.png').id;const publicId=fileDetail.files.find(f=>f.file.original_filename==='現場照片.png').id;
assert.ok(privateFile&&publicFile);const share=await call(`${quote}/share`,{token,body:version,status:201});const digest=share.url.split('/').pop();const publicBase=`quoteflow/public/${digest}`;
const published=await call(publicBase);assert.equal(published.files.length,1);assert.ok(!JSON.stringify(published).match(/"(?:unit_cost|total_cost|margin|margin_percent|cost)"/));pass('public quote omits cost and internal files');
await call(`${publicBase}/files/${internalId}`,{status:404});const downloaded=await call(`${publicBase}/files/${publicId}`,{raw:true});assert.equal(downloaded.toString('hex'),png.toString('hex'));pass('storage file access scoped to version/public permission');
const pdf=await call(`${publicBase}/pdf`,{raw:true});assert.equal(pdf.subarray(0,5).toString(),'%PDF-');writeFileSync(`${output}/verified-bathroom.pdf`,pdf);pass('persisted public PDF download');
await call(`${quote}/deliver`,{token,body:{...version,channel:'email',recipient:'nobody@example.com'},status:400});pass('sandbox never sends external email');
await call(`${publicBase}/view`,{body:{},status:201});
await call(`${publicBase}/respond`,{body:{...version,kind:'revision_requested',customer_name:'王先生',message:'馬桶先拿掉。'},status:201});
const revised=await call(`${quote}/versions`,{token,body:{...body,base_version_id:created.version_id,items:body.items.filter(i=>i.catalog_id!==data.catalog.find(c=>c.sku==='BATH-006').id)},status:201});
await call(publicBase,{status:404});await call(`${quote}/versions`,{token,body:{...body,base_version_id:created.version_id},status:409});pass('old link revoked and stale revision rejected');
const share2=await call(`${quote}/share`,{token,body:{version_id:revised.version_id},status:201});const public2=`quoteflow/public/${share2.url.split('/').pop()}`;
await call(`${public2}/respond`,{body:{version_id:revised.version_id,kind:'accepted',customer_name:'王先生'},status:201});
await call(`${quote}/project`,{token,body:{version_id:revised.version_id},status:201});
const final=await call(quote,{token});assert.equal(final.quote.status,'accepted');assert.equal(final.versions.length,2);assert.equal(final.versions[0].total,122010);assert.equal(final.versions[1].total,135135);assert.equal(final.projects.length,1);assert.ok(final.audit.length>=8);pass('revision acceptance project audit and persistence');
writeFileSync(`${output}/http-verification.json`,JSON.stringify({at:new Date().toISOString(),origin,organization_id:first.organization_id,quote_id:created.id,checks},null,2));
console.log(`${checks.length} HTTP acceptance checks passed.`);
