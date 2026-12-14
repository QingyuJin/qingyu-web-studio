import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const read = name => readFileSync(name, 'utf8')
export async function migrate(exec, baseline = false) {
  await exec(read('scripts/portfolio/fixtures.sql'))
  for (const file of readdirSync('supabase/migrations').sort()) {
    if (!/^\d+_(platform_foundation|floworder_|bookcrm_|quoteflow_)/.test(file) || (baseline && file.startsWith('202612'))) continue
    try {
      await exec(read('supabase/migrations/'+file).replace(/^create extension if not exists (?:pg_cron|pg_net).*;$/gm, ''))
    } catch(error) { console.error(file); throw error }
  }
}
if (process.argv[1].endsWith('database.mjs')) {
  const { PGlite } = await import('@electric-sql/pglite')
  const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto')
  const { btree_gist } = await import('@electric-sql/pglite/contrib/btree_gist')
  const { pgtap } = await import('@electric-sql/pglite-pgtap')
  const db = await PGlite.create({extensions:{pgcrypto,btree_gist,pgtap}})
  const suites = []
  try {
    await migrate(sql=>db.exec(sql), process.argv.includes('--baseline'))
    for(const name of ['quoteflow','bookcrm', ...(!process.argv.includes('--baseline') ? ['bookcrm_staff','line'] : [])]) {
      const path='supabase/tests/'+name+'.test.sql'
      const result = await db.exec(process.argv.includes('--baseline') ? execFileSync('git',['show','ebffd6d:'+path],{encoding:'utf8'}) : read(path))
      const rows = result.flatMap(s=>s.rows.flatMap(Object.values)).filter(v=>typeof v==='string')
      const fail = rows.filter(v=>v.startsWith('not ok'))
      const plan = Number(rows.find(v=>/^1\.\./.test(v))?.slice(3))
      const passed = rows.filter(v=>v.startsWith('ok ')).length
      suites.push({ path, plan, passed, assertions: rows.filter(v=>/^(not )?ok /.test(v)) })
      console.log(name,passed,'/',plan,fail)
      if(!plan || passed!==plan || fail.length) process.exitCode=1
    }
    if(process.argv.includes('--report')) {
      const baseline=process.argv.includes('--baseline')
      writeFileSync('docs/sql-'+(baseline?'baseline':'current')+'.json',JSON.stringify({baseline,suites},null,2)+'\n')
    }
  } catch(error) {
    console.error(error.message, error.where, error.detail)
    process.exitCode=1
  } finally { await db.close() }
}
