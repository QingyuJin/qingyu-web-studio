// Only the pinned release's synthetic sandbox SQL. Never check out or launch its services.
import { execFileSync } from "node:child_process"
import { writeFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto"
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist"
import { pgtap } from "@electric-sql/pglite-pgtap"
import { migrate } from "./database.mjs"

const revision = "13dade93d6e7445707642ec00c8000eb59a4037f"
const targets = [
  { name: "fieldops", pattern: /^20260829000[1-4]_fieldops_\w+\.sql$/, count: 4 },
  { name: "servicedesk", pattern: /^202609030000(?:0[1-9]|10)_servicedesk_\w+\.sql$/, count: 10 },
]
const report = { revision, scope: "In-memory SQL tests only", suites: [] }

// No partial-clone downloads, alternate object replacements or external diff filters.
function git(...args) {
  return execFileSync("git", ["--no-lazy-fetch", "--no-replace-objects", "-c", "protocol.allow=never", ...args],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
}
function source(path) {
  return git("show", "--no-ext-diff", "--no-textconv", revision + ":" + path)
}
function sandboxFiles(target) {
  const names = git("ls-tree", "--name-only", revision + ":supabase/migrations")
    .split(/\r?\n/).filter(name => target.pattern.test(name)).sort()
  if (names.length !== target.count) throw new Error("missing migrations")
  const files = names.map(name => source("supabase/migrations/" + name))
  const test = source("supabase/tests/" + target.name + ".test.sql")
  const sql = files.join("\n") + "\n" + test
  if (!sql.includes("虛構") || !test.includes(target.name + "_create_sandbox(") ||
      !/rollback;\s*$/i.test(test) || /\b(?:dblink|http_post|http_get|http_request|pg_read_file|pg_read_binary_file|lo_import|lo_export|file_fdw|postgres_fdw|program)\b/i.test(sql)) {
    throw new Error("unverified sandbox")
  }
  return { files, test }
}

const db = await PGlite.create({ extensions: { pgcrypto, btree_gist, pgtap } })
let stage = "local foundation"
try {
  // The existing fixture implements cron.schedule as a metadata-only insert.
  await migrate(sql => db.exec(sql))
  for (const target of targets) {
    const result = { name: target.name, status: "unverified" }
    report.suites.push(result)
    stage = "local Git object unavailable or sandbox not verified"
    const { files, test } = sandboxFiles(target)
    stage = "migration"
    for (const file of files) {
      await db.exec(file.replace(/^create extension if not exists pg_cron with schema pg_catalog;$/gim, ""))
    }
    stage = "pgTAP"
    const rows = (await db.exec(test)).flatMap(r => r.rows.flatMap(Object.values))
      .filter(v => typeof v === "string")
    result.planned = Number(rows.find(line => /^1\.\.\d+/.test(line))?.slice(3)) || 0
    result.passed = rows.filter(line => /^ok \d+/.test(line)).length
    const failed = rows.some(line => /^not ok /.test(line))
    if (failed || !result.planned || result.planned !== result.passed) {
      result.status = "failed"
      process.exitCode = 1
    } else result.status = "passed"
  }
} catch (error) {
  const reason = error.code && /^[0-9A-Z]{5}$/.test(error.code) ? stage + " (" + error.code + ")" : stage
  for (const target of targets) {
    const suite = report.suites.find(item => item.name === target.name)
    if (!suite) report.suites.push({ name: target.name, status: "unverified", reason: report.suites[0]?.reason || reason })
    else if (suite.status === "unverified") suite.reason = reason
  }
  process.exitCode = 1
} finally {
  await db.close()
  writeFileSync("docs/secondary-sql.json", JSON.stringify(report, null, 2) + "\n")
  console.log(report)
}
