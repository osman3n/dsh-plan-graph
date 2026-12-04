/* Runs every test in this directory and reports one verdict.
 *
 * Each test is a standalone Node script that prints its own lines and exits
 * non-zero on failure. This runner deliberately trusts only the exit code: a
 * grep for "FAIL" once matched expected error strings inside tests that were
 * passing, and it sent a whole sweep chasing nothing.
 */
import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const files = readdirSync(here)
  .filter((name) => (name.endsWith('.mjs') || name.endsWith('.cjs')) && name !== 'run-all.mjs')
  .sort()

let failed = 0
const failures = []
for (const name of files) {
  const started = Date.now()
  const run = spawnSync(process.execPath, [join(here, name)], { encoding: 'utf8', cwd: join(here, '..') })
  const ms = Date.now() - started
  if (run.status === 0) {
    console.log(`  ok   ${name.padEnd(24)} ${String(ms).padStart(5)}ms`)
  } else {
    failed++
    failures.push({ name, stdout: run.stdout || '', stderr: run.stderr || '' })
    console.log(`  FAIL ${name.padEnd(24)} ${String(ms).padStart(5)}ms  exit=${run.status}`)
  }
}
for (const f of failures) {
  console.log(`\n--- ${f.name} ---`)
  const lines = (f.stdout + f.stderr).split('\n').filter((line) => /FAIL|✗|Error|Cannot find/.test(line))
  console.log(lines.slice(0, 6).join('\n') || '(no matching lines; run it directly)')
}
console.log(`\n${files.length - failed}/${files.length} tests passed`)
process.exit(failed === 0 ? 0 : 1)
