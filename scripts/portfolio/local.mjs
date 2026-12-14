// Disposable stack. Never use existing Supabase URLs, credentials or accounts.
import { randomBytes, createHmac } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createServer, request } from 'node:http'
import { mkdtempSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import EmbeddedPostgres from 'embedded-postgres'
import { migrate } from './database.mjs'

const secret = () => randomBytes(32).toString('hex')
const password = secret()
const restSecret = secret()
const encode = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const claims = encode({alg:'HS256',typ:'JWT'})+'.'+encode({role:'service_role',exp:Math.floor(Date.now()/1000)+86400})
const key = claims+'.'+createHmac('sha256',restSecret).update(claims).digest('base64url')
const host = '127.0.0.1'
if(process.platform==='win32') process.env.Path=resolve('scripts/portfolio/node_modules/@embedded-postgres/windows-x64/native/bin')+';'+process.env.Path
const origin = 'http://'+host+':5173'
const url = 'http://'+host+':54121'
const pg = new EmbeddedPostgres({
  databaseDir: mkdtempSync(resolve(tmpdir(),'qingyu-')), user:'postgres', password,
  port:55481, persistent:false, postgresFlags:['-h',host], initdbFlags:['--encoding=UTF8','--locale=C'],
  onLog:msg=>{ if (/FATAL|ERROR/.test(msg)) console.error(msg.slice(0,250)) }
})
const children = []
let closing = false
async function stop(code=0) {
  if(closing) return
  closing = true
  for(const child of children.reverse()) child.kill()
  gateway.close()
  await pg.stop()
  process.exit(code)
}
function start(cwd,executable,args,settings={}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(PATH|HOME|USERPROFILE|TEMP|TMP|WINDIR|SYSTEMROOT|COMSPEC|PATHEXT|LOCALAPPDATA|APPDATA|PROGRAMFILES|NUMBER_OF_PROCESSORS)$/i.test(k)))
  const child=spawn(executable,args,{cwd,windowsHide:true,stdio:['pipe','inherit','inherit'],env:{...env,NEXT_TELEMETRY_DISABLED:'1',...settings}})
  children.push(child)
  child.on('error',e=>{ console.error(e.message); void stop(1) })
  child.on('exit',(code,signal)=>{ if(!closing) {console.error('Unexpected exit:',cwd,code,signal); void stop(1)} })
}
const files = new Map()
const gateway = createServer(async (req,res)=>{
  if(req.headers.apikey!==key) return res.writeHead(403).end()
  if(req.url.startsWith('/rest/v1/')) {
    const upstream=request({hostname:host,port:54122,path:req.url.slice(8),method:req.method,headers:req.headers},r=>{
      res.writeHead(r.statusCode,r.headers)
      r.pipe(res)
    })
    upstream.on('error',()=>res.writeHead(503).end())
    return req.pipe(upstream)
  }
  // Storage fixture is private to this process, indexed by the application's own object paths.
  const bucket = '/storage/v1/object/quoteflow'
  if(!req.url.startsWith(bucket)) return res.writeHead(404).end()
  const path = req.url.split('?')[0]
  if(req.method==='GET') return files.has(path) ? res.writeHead(200).end(files.get(path)) : res.writeHead(404).end()
  const parts = []
  for await(const part of req) parts.push(part)
  if(req.method==='POST') files.set(path,Buffer.concat(parts))
  if(req.method==='DELETE') for(const name of JSON.parse(Buffer.concat(parts)).prefixes) files.delete(bucket+'/'+name)
  res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({Key:path}))
})
process.on('SIGINT',()=>stop())
process.on('SIGTERM',()=>stop())
// When started by verify.mjs, release the disposable database even if the parent exits.
if (process.send) process.on('disconnect',()=>stop())
try {
  const rest=process.env.POSTGREST_BIN || resolve('node_modules/.portfolio/postgrest.exe')
  if(!existsSync(rest)) throw Error('Install PostgREST first. See docs/portfolio-upgrade.md')
  await pg.initialise()
  await pg.start()
  const db=pg.getPgClient('postgres',host)
  await db.connect()
  await migrate(sql=>db.query(sql))
  await db.query("create role portfolio login noinherit password '"+password+"'; grant service_role to portfolio; grant usage on schema public to service_role; grant select on all tables in schema public to service_role")
  // Desktop, mobile, resets and parallel HTTP suites share one loopback IP.
  // Raise only the disposable fixture's sandbox creation quota.
  await db.query(`alter function public.floworder_consume_rate_limit(text,text,integer,integer) rename to local_rate_limit;
    create function public.floworder_consume_rate_limit(request_scope text,request_subject_hash text,max_requests int,window_seconds int)
    returns jsonb language sql as $$select public.local_rate_limit($1,$2,case when $1 like '%sandbox%' then 60 else $3 end,$4)$$;
    revoke all on function public.floworder_consume_rate_limit(text,text,int,int) from public;
    grant execute on function public.floworder_consume_rate_limit(text,text,int,int) to service_role;`)
  await db.end()
  start('.',rest,[],{PGRST_DB_URI:'postgres://portfolio:'+password+'@127.0.0.1:55481/postgres',PGRST_SERVER_HOST:host,PGRST_SERVER_PORT:'54122',PGRST_JWT_SECRET:restSecret,PGRST_DB_SCHEMAS:'public',PGRST_LOG_LEVEL:'error'})
  gateway.listen(54121,host)
  const common = {BOOKCRM_PROXY_SECRET:secret(),QUOTEFLOW_PROXY_SECRET:secret(),PORTFOLIO_LOCAL:'1'}
  start('apps/api',process.execPath,['dist/main.js'],{...common,PORT:'4012',SUPABASE_URL:url,SUPABASE_SERVICE_ROLE_KEY:key,SUPABASE_PUBLISHABLE_KEY:'local-only-fixture-placeholder',WEB_ORIGIN:origin,LOG_LEVEL:'error'})
  const isDev = process.argv.includes('--dev')
  if (!process.argv.includes('--no-rag')) {
    start('.',process.env.PORTFOLIO_PYTHON || (process.platform==='win32' ? 'python3.12.exe':'python3'),
      ['-B','apps/legacy/rag-engine/qingyu-rag/portfolio.py','serve'],{PYTHONUTF8:'1'})
  }
  start('apps/web',process.execPath,['node_modules/next/dist/bin/next',isDev?'dev':'start','-H',host,'-p','3510'],{
    ...common,NEXT_PUBLIC_API_URL:'http://127.0.0.1:4012',NEXT_PUBLIC_SUPABASE_URL:url,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'local-only-fixture-placeholder',FLOWORDER_PUBLIC_ORIGIN:origin
  })
  await delay(1500)
  start('apps/legacy',process.execPath,['node_modules/vite/bin/vite.js',...(isDev?[]:['preview']),'--host',host,'--port','5173','--strictPort'],{VITE_PORTFOLIO_LOCAL:'1'})
  console.log('Local portfolio:',origin+'/works?lang=en')
  // A local stop file allows headless test jobs to shut down all children cleanly.
  const flag=resolve('node_modules/.portfolio/stop-'+process.pid)
  console.log('Stop file:',flag)
  setInterval(()=>{if(existsSync(flag)) void stop()},1000)
} catch(e) {console.error(e.message,e.detail); await stop(1)}
