// Host-side contract tests for the v2 goal model: document validation, the
// runtime engine (stages, flows, loops, human gates, acceptance), edit locks,
// the store and v1 → v2 conversion. Pure functions, no browser.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { validateDoc, issuesMessage, DEFAULT_MAX_ITERATIONS } from '../lib/model.js'
import {
  submitPlan, approvePlan, discardDraft, focusPlan, nextPlan, stagePlan, confirmPlan, releasePlan, editPlan, view, activeFocus,
} from '../lib/engine.js'
import { createStore } from '../lib/store.js'
import { convertV1 } from '../lib/convert.js'

const failures = []
let passed = 0
const check = (name, ok, detail) => {
  if (ok) {
    passed += 1
    console.log('PASS', name)
  } else {
    failures.push(name + (detail === undefined ? '' : ` — ${detail}`))
    console.log('FAIL', name, detail === undefined ? '' : detail)
  }
}
const T = (name, fn) => {
  try {
    fn()
    check(name, true)
  } catch (error) {
    check(name, false, error?.message ?? String(error))
  }
}
const ok = (res, label = 'expected success') => {
  assert.equal(res?.ok, true, `${label}: ${res?.code ?? '?'} ${res?.message ?? JSON.stringify(res)}`)
  return res
}
const err = (res, code, label = '') => {
  assert.equal(res?.ok, false, `${label}: expected failure ${code} but got ok (${res?.message})`)
  assert.equal(res.code, code, `${label}: expected ${code}, got ${res.code} (${res.message})`)
  return res
}

function baseDoc(over = {}) {
  return {
    id: 'sample-plan', version: 2, revision: 1, title: 'Sample plan',
    createdAt: '2026-12-15T00:00:00.000Z', updatedAt: '2026-12-15T00:00:00.000Z',
    goals: [
      {
        id: 'g1', title: 'Goal one', parent: null, stage: 'planned', accept: [],
        flows: [
          {
            id: 'f1', title: 'Main flow', status: 'idle', cursor: null, iterations: {}, results: {}, releases: [],
            items: [
              { type: 'step', id: 'a', kind: 'task', title: 'Do a' },
              { type: 'loop', id: 'l1', title: 'Retry until ok', until: [{ kind: 'predicate', text: 'ok' }], maxIterations: 10, items: [
                { type: 'step', id: 'b', kind: 'task', title: 'Attempt' },
                { type: 'step', id: 'chk', kind: 'check', title: 'Check result' },
              ] },
              { type: 'step', id: 'c', kind: 'task', title: 'Finish' },
              { type: 'step', id: 'h', kind: 'human', title: 'Approve' },
            ],
          },
        ],
      },
    ],
    run: { status: 'draft', focus: null, seq: 0, confirmations: {}, judgements: [] },
    ...over,
  }
}
const at = (n) => new Date(Date.parse('2026-12-15T00:00:00.000Z') + n * 1000)

// ---------------------------------------------------------------- validation

T('valid base document', () => {
  const check1 = validateDoc(baseDoc())
  assert.equal(check1.ok, true, issuesMessage(check1.issues))
})

T('step acceptance and check-condition ref survive submit + validation', () => {
  const doc = baseDoc()
  doc.goals[0].flows[0].items[0].acceptance = 'The output file exists'
  doc.goals[0].accept = [{ kind: 'check', text: 'checks pass', ref: 'chk' }]
  const checked = validateDoc(doc)
  assert.equal(checked.ok, true, issuesMessage(checked.issues))
  const shape = {
    title: 'Shape',
    goals: [{
      title: 'G',
      accept: [{ kind: 'check', text: 'checks pass', ref: 'chk' }],
      flows: [{ title: 'F', items: [{ type: 'step', id: 'chk', kind: 'check', title: 'Check', acceptance: 'Suite exits 0' }] }],
    }],
  }
  const submitted = ok(submitPlan(null, shape, { id: 'shape', now: at(0) }))
  const step = submitted.doc.goals[0].flows[0].items[0]
  assert.equal(step.acceptance, 'Suite exits 0')
  assert.equal(submitted.doc.goals[0].accept[0].ref, 'chk')
  const bad = structuredClone(shape)
  bad.goals[0].accept[0] = { kind: 'check', text: 'checks pass', stepId: 'chk' }
  err(submitPlan(null, bad, { id: 'bad', now: at(0) }), 'INVALID_MODEL')
})

T('duplicate ids rejected', () => {
  const doc = baseDoc()
  doc.goals[0].flows[0].items[0].id = 'l1'
  const v = validateDoc(doc)
  assert.equal(v.ok, false)
  assert.ok(v.issues.some((i) => /duplicate/i.test(i.message)), issuesMessage(v.issues))
})

T('bad loop maxIterations, nesting depth, predicate conditions rejected', () => {
  const doc = baseDoc()
  doc.goals[0].flows[0].items[1].maxIterations = 99
  doc.goals[0].flows[0].items[1].until = []
  const v = validateDoc(doc)
  assert.equal(v.ok, false)
  assert.ok(v.issues.some((i) => /maxIterations|at most/i.test(i.message) || /until/i.test(i.message)), issuesMessage(v.issues))
})

T('parent cycle rejected', () => {
  const doc = baseDoc()
  doc.goals.push({ id: 'g2', title: 'Goal two', parent: 'g3', stage: 'planned', accept: [], flows: [{ id: 'f2', title: 'Main', status: 'idle', cursor: null, iterations: {}, results: {}, releases: [], items: [{ type: 'step', id: 'x', kind: 'task', title: 'X' }] }] })
  doc.goals.push({ id: 'g3', title: 'Goal three', parent: 'g2', stage: 'planned', accept: [], flows: [{ id: 'f3', title: 'Main', status: 'idle', cursor: null, iterations: {}, results: {}, releases: [], items: [{ type: 'step', id: 'y', kind: 'task', title: 'Y' }] }] })
  const v = validateDoc(doc)
  assert.equal(v.ok, false)
  assert.ok(v.issues.some((i) => /cycle|ancestor|parent/i.test(i.message)), issuesMessage(v.issues))
})

T('achieved requires succeeded flow and settled children', () => {
  const doc = baseDoc()
  doc.goals[0].stage = 'achieved'
  const v = validateDoc(doc)
  assert.equal(v.ok, false)
})

T('check condition ref must be a check step', () => {
  const doc = baseDoc()
  doc.goals[0].flows[0].items[1].until = [{ kind: 'check', ref: 'nope', text: 'nope' }]
  const v = validateDoc(doc)
  assert.equal(v.ok, false)
  assert.ok(v.issues.some((i) => /nope|check/i.test(i.message)), issuesMessage(v.issues))
})

T('active flow cursor must resolve to a step', () => {
  const doc = baseDoc()
  doc.run.status = 'active'
  doc.run.focus = { goalId: 'g1', flowId: 'f1' }
  doc.goals[0].stage = 'active'
  doc.goals[0].flows[0].status = 'active'
  doc.goals[0].flows[0].cursor = ['a']
  assert.equal(validateDoc(doc).ok, true, issuesMessage(validateDoc(doc).issues))
  doc.goals[0].flows[0].cursor = ['l1']
  const v = validateDoc(doc)
  assert.equal(v.ok, false)
  assert.ok(v.issues.some((i) => /step/i.test(i.message)), issuesMessage(v.issues))
})

T('draft cannot hold a focus', () => {
  const doc = baseDoc()
  doc.run.focus = { goalId: 'g1', flowId: 'f1' }
  assert.equal(validateDoc(doc).ok, false)
})

// ---------------------------------------------------------------- submit / approve

T('submit creates a draft with generated ids and status draft', () => {
  const res = ok(submitPlan(null, {
    title: 'Ship v2',
    goals: [{ title: 'Root', flows: [{ title: 'Main', items: [{ kind: 'task', title: 'One' }, { kind: 'task', title: 'Two' }] }] }],
  }, { id: 'ship-v2', now: at(0) }))
  assert.equal(res.doc.run.status, 'draft')
  assert.equal(res.doc.goals[0].id, 'g1')
  assert.equal(res.doc.goals[0].flows[0].id, 'f1')
  assert.equal(res.doc.goals[0].flows[0].status, 'idle')
  assert.equal(res.doc.goals[0].stage, 'planned')
  assert.deepEqual(res.doc.goals[0].flows[0].items.map((i) => i.id), ['s1', 's2'])
  assert.equal(res.doc.revision, 1)
  assert.equal(validateDoc(res.doc).ok, true, issuesMessage(validateDoc(res.doc).issues))
})

T('invalid submit returns INVALID_MODEL', () => {
  err(submitPlan(null, { title: 'Bad', goals: [{ title: 'Root', flows: [] }] }, { id: 'bad', now: at(0) }), 'INVALID_MODEL')
})

T('resubmit replaces draft and bumps revision; edit refused once approved', () => {
  const first = ok(submitPlan(null, { title: 'First', goals: [{ title: 'Root', flows: [{ title: 'Main', items: [{ kind: 'task', title: 'One' }] }] }] }, { id: 'p', now: at(0) })).doc
  const second = ok(submitPlan(first, { title: 'Second', goals: [{ title: 'Root', flows: [{ title: 'Main', items: [{ kind: 'task', title: 'One' }] }] }] }, { id: 'p', now: at(1) })).doc
  assert.equal(second.revision, 2)
  assert.equal(second.title, 'Second')
  const approved = ok(approvePlan(second, { now: at(2) })).doc
  assert.equal(approved.run.status, 'active')
  err(submitPlan(approved, { title: 'Third', goals: [{ title: 'Root', flows: [{ title: 'Main', items: [{ kind: 'task', title: 'One' }] }] }] }, { id: 'p', now: at(3) }), 'BUSY')
})

T('approve requires at least one flow', () => {
  const doc = baseDoc()
  doc.goals[0].flows = []
  const res = approvePlan(doc, { now: at(0) })
  assert.equal(res.ok, false)
})

// ---------------------------------------------------------------- running

T('focus → pass → loop → exit → human gate → achieved → done', () => {
  let res = ok(submitPlan(null, { title: 'Run', goals: [{ id: 'g1', title: 'Goal', flows: [{ id: 'f1', title: 'Main', items: [
    { type: 'step', id: 'a', kind: 'task', title: 'Do a' },
    { type: 'loop', id: 'l1', title: 'Retry', until: [{ kind: 'predicate', text: 'ok' }], items: [{ type: 'step', id: 'b', kind: 'task', title: 'Try' }, { type: 'step', id: 'chk', kind: 'check', title: 'Check' }] },
    { type: 'step', id: 'c', kind: 'task', title: 'Finish' },
    { type: 'step', id: 'h', kind: 'human', title: 'Approve' },
  ] }] }] }, { id: 'run', now: at(0) }))
  assert.equal(res.doc.version, 2)
  // nothing runs before approval
  err(nextPlan(res.doc, { outcome: 'pass' }, { now: at(1) }), 'NOT_APPROVED')
  err(focusPlan(res.doc, { goalId: 'g1', flowId: 'f1' }, { now: at(1) }), 'NOT_APPROVED')
  let doc = ok(approvePlan(res.doc, { now: at(1) })).doc
  err(nextPlan(doc, { outcome: 'pass' }, { now: at(2) }), 'NO_FOCUS')
  doc = ok(focusPlan(doc, { goalId: 'g1', flowId: 'f1' }, { now: at(2) })).doc
  assert.equal(doc.goals[0].stage, 'active')
  assert.equal(doc.goals[0].flows[0].status, 'active')
  assert.deepEqual(doc.goals[0].flows[0].cursor, ['a'])
  doc = ok(nextPlan(doc, { outcome: 'pass', evidence: 'done' }, { now: at(3) })).doc
  assert.deepEqual(doc.goals[0].flows[0].cursor, ['l1', 'b'])
  assert.equal(doc.goals[0].flows[0].iterations.l1, 1)
  doc = ok(nextPlan(doc, { outcome: 'pass' }, { now: at(4) })).doc
  assert.deepEqual(doc.goals[0].flows[0].cursor, ['l1', 'chk'])
  doc = ok(nextPlan(doc, { outcome: 'pass', evidence: 'not yet' }, { now: at(5) })).doc
  // predicate did not hold: another iteration from b
  assert.deepEqual(doc.goals[0].flows[0].cursor, ['l1', 'b'])
  assert.equal(doc.goals[0].flows[0].iterations.l1, 2)
  doc = ok(nextPlan(doc, { outcome: 'pass' }, { now: at(6) })).doc
  doc = ok(nextPlan(doc, { outcome: 'pass', justification: 'verified ok' }, { now: at(7) })).doc
  assert.deepEqual(doc.goals[0].flows[0].cursor, ['c'])
  assert.equal(doc.run.judgements.length, 1)
  assert.equal(doc.run.judgements[0].loopId, 'l1')
  doc = ok(nextPlan(doc, { outcome: 'pass' }, { now: at(8) })).doc
  assert.deepEqual(doc.goals[0].flows[0].cursor, ['h'])
  // human step waits for confirmation
  err(nextPlan(doc, { outcome: 'pass' }, { now: at(9) }), 'HUMAN_WAIT')
  err(nextPlan(doc, { outcome: 'fail' }, { now: at(9) }), 'HUMAN_WAIT')
  const released = ok(releasePlan(doc, {}, { now: at(10) }))
  assert.equal(released.wake, true)
  doc = released.doc
  res = ok(nextPlan(doc, { outcome: 'pass' }, { now: at(11) }))
  assert.equal(res.doc.run.status, 'done')
  assert.equal(res.doc.goals[0].stage, 'achieved')
  assert.equal(res.doc.goals[0].flows[0].status, 'succeeded')
  assert.equal(activeFocus(res.doc), null)
  err(nextPlan(res.doc, { outcome: 'pass' }, { now: at(12) }), 'FINISHED')
  err(focusPlan(res.doc, { goalId: 'g1', flowId: 'f1' }, { now: at(12) }), 'FINISHED')
})

T('loop exhaustion fails the flow and blocks the goal', () => {
  let doc = ok(submitPlan(null, { title: 'Loop', goals: [{ id: 'g1', title: 'Goal', flows: [{ id: 'f1', title: 'Main', items: [
    { type: 'loop', id: 'l1', title: 'Retry', maxIterations: 2, until: [{ kind: 'predicate', text: 'ok' }], items: [{ type: 'step', id: 'b', kind: 'task', title: 'Try' }] },
  ] }] }] }, { id: 'loop', now: at(0) })).doc
  doc = ok(approvePlan(doc, { now: at(1) })).doc
  doc = ok(focusPlan(doc, { goalId: 'g1', flowId: 'f1' }, { now: at(2) })).doc
  assert.equal(doc.goals[0].flows[0].iterations.l1, 1)
  doc = ok(nextPlan(doc, { outcome: 'pass' }, { now: at(3) })).doc
  assert.equal(doc.goals[0].flows[0].iterations.l1, 2)
  // second failing pass exhausts the loop (iteration 2 >= max 2)
  const res = ok(nextPlan(doc, { outcome: 'pass' }, { now: at(4) }))
  assert.equal(res.doc.goals[0].flows[0].status, 'failed')
  assert.match(res.doc.goals[0].flows[0].failure, /loop_exhausted/)
  assert.equal(res.doc.goals[0].stage, 'blocked')
  assert.equal(res.doc.run.status, 'active')
  assert.equal(activeFocus(res.doc), null)
  err(nextPlan(res.doc, { outcome: 'pass' }, { now: at(5) }), 'NO_FOCUS')
})

T('step fail fails the flow; a second flow can still succeed', () => {
  let doc = ok(submitPlan(null, { title: 'Two flows', goals: [{ id: 'g1', title: 'Goal', flows: [
    { id: 'f1', title: 'Plan A', items: [{ type: 'step', id: 'a', kind: 'task', title: 'Try A' }] },
    { id: 'f2', title: 'Plan B', items: [{ type: 'step', id: 'b', kind: 'task', title: 'Try B' }] },
  ] }] }, { id: 'flows', now: at(0) })).doc
  doc = ok(approvePlan(doc, { now: at(1) })).doc
  doc = ok(focusPlan(doc, { goalId: 'g1', flowId: 'f1' }, { now: at(2) })).doc
  let res = ok(nextPlan(doc, { outcome: 'fail', evidence: 'broke' }, { now: at(3) }))
  doc = res.doc
  assert.equal(doc.goals[0].flows[0].status, 'failed')
  assert.equal(doc.goals[0].stage, 'planned')
  assert.equal(doc.run.focus, null)
  assert.equal(doc.run.status, 'active')
  // restart the failed flow
  doc = ok(focusPlan(doc, { goalId: 'g1', flowId: 'f1' }, { now: at(4) })).doc
  assert.equal(doc.goals[0].flows[0].status, 'active')
  assert.deepEqual(doc.goals[0].flows[0].results, {})
  // focus the idle alternative
  doc = ok(focusPlan(doc, { goalId: 'g1', flowId: 'f2' }, { now: at(5) })).doc
  res = ok(nextPlan(doc, { outcome: 'pass' }, { now: at(6) }))
  assert.equal(res.doc.goals[0].flows[1].status, 'succeeded')
  assert.equal(res.doc.goals[0].stage, 'achieved')
  assert.equal(res.doc.run.status, 'done')
})

T('predicate loop until needs justification; check until uses the passed check', () => {
  let doc = ok(submitPlan(null, { title: 'Check loop', goals: [{ id: 'g1', title: 'Goal', flows: [{ id: 'f1', title: 'Main', items: [
    { type: 'loop', id: 'l1', title: 'Retry', until: [{ kind: 'check', ref: 'chk', text: 'check passed' }], items: [{ type: 'step', id: 'chk', kind: 'check', title: 'Check' }] },
  ] }] }] }, { id: 'checkloop', now: at(0) })).doc
  doc = ok(approvePlan(doc, { now: at(1) })).doc
  doc = ok(focusPlan(doc, { goalId: 'g1', flowId: 'f1' }, { now: at(2) })).doc
  const res = ok(nextPlan(doc, { outcome: 'pass', evidence: 'tests green' }, { now: at(3) }))
  // check passed → until holds → loop exits → flow finished without accept → achieved
  assert.equal(res.doc.goals[0].flows[0].status, 'succeeded')
  assert.equal(res.doc.goals[0].stage, 'achieved')
})

T('human until condition gates the loop and resumes after confirmation', () => {
  let doc = ok(submitPlan(null, { title: 'Human loop', goals: [{ id: 'g1', title: 'Goal', flows: [{ id: 'f1', title: 'Main', items: [
    { type: 'loop', id: 'l1', title: 'Retry', until: [{ kind: 'predicate', text: 'ok' }, { kind: 'human', text: 'I confirm it is fine' }], items: [{ type: 'step', id: 'b', kind: 'task', title: 'Try' }] },
  ] }] }] }, { id: 'hloop', now: at(0) })).doc
  doc = ok(approvePlan(doc, { now: at(1) })).doc
  doc = ok(focusPlan(doc, { goalId: 'g1', flowId: 'f1' }, { now: at(2) })).doc
  const before = JSON.stringify(doc)
  err(nextPlan(doc, { outcome: 'pass', justification: 'I say ok' }, { now: at(3) }), 'HUMAN_WAIT')
  // refusal leaves the document untouched
  assert.equal(JSON.stringify(doc), before)
  err(confirmPlan(doc, { scope: 'until', goalId: 'g1', flowId: 'f1', loopId: 'l1', index: 0 }, { now: at(4) }), 'NOT_HUMAN_CONDITION')
  const confirmed = ok(confirmPlan(doc, { scope: 'until', goalId: 'g1', flowId: 'f1', loopId: 'l1', index: 1 }, { now: at(4) }))
  assert.equal(confirmed.wake, true)
  doc = confirmed.doc
  const res = ok(nextPlan(doc, { outcome: 'pass', justification: 'I say ok' }, { now: at(5) }))
  assert.equal(res.doc.goals[0].flows[0].status, 'succeeded')
  assert.equal(res.doc.run.status, 'done')
})

T('acceptance: check, predicate and human conditions gate achieved', () => {
  let doc = ok(submitPlan(null, { title: 'Accept', goals: [{ id: 'g1', title: 'Goal', accept: [
    { kind: 'check', ref: 'chk', text: 'checks pass' },
    { kind: 'predicate', text: 'quality is good' },
    { kind: 'human', text: 'user signs off' },
  ], flows: [{ id: 'f1', title: 'Main', items: [{ type: 'step', id: 'chk', kind: 'check', title: 'Check' }] }] }] }, { id: 'accept', now: at(0) })).doc
  doc = ok(approvePlan(doc, { now: at(1) })).doc
  doc = ok(focusPlan(doc, { goalId: 'g1', flowId: 'f1' }, { now: at(2) })).doc
  let res = ok(nextPlan(doc, { outcome: 'pass' }, { now: at(3) }))
  doc = res.doc
  assert.equal(doc.goals[0].stage, 'verify')
  assert.equal(doc.run.status, 'active')
  err(stagePlan(doc, { goalId: 'g1', stage: 'achieved' }, { now: at(4) }), 'ACCEPTANCE_UNMET')
  const c = ok(confirmPlan(doc, { scope: 'accept', goalId: 'g1', index: 2 }, { now: at(4) }))
  assert.equal(c.wake, true)
  doc = c.doc
  err(stagePlan(doc, { goalId: 'g1', stage: 'achieved' }, { now: at(5) }), 'NEEDS_JUSTIFICATION')
  res = ok(stagePlan(doc, { goalId: 'g1', stage: 'achieved', justification: 'reviewed and good' }, { now: at(6) }))
  assert.equal(res.doc.goals[0].stage, 'achieved')
  assert.equal(res.doc.run.status, 'done')
})

T('child goals: parent cannot achieve until children settle; focus reaches child', () => {
  let doc = ok(submitPlan(null, { title: 'Tree', goals: [
    { id: 'g1', title: 'Parent', flows: [{ id: 'f1', title: 'Main', items: [{ type: 'step', id: 'a', kind: 'task', title: 'Do' }] }] },
    { id: 'g2', title: 'Child', parent: 'g1', flows: [{ id: 'f2', title: 'Main', items: [{ type: 'step', id: 'b', kind: 'task', title: 'Do' }] }] },
  ] }, { id: 'tree', now: at(0) })).doc
  doc = ok(approvePlan(doc, { now: at(1) })).doc
  doc = ok(focusPlan(doc, { goalId: 'g1', flowId: 'f1' }, { now: at(2) })).doc
  let res = ok(nextPlan(doc, { outcome: 'pass' }, { now: at(3) }))
  doc = res.doc
  assert.equal(doc.goals[0].stage, 'verify')
  err(stagePlan(doc, { goalId: 'g1', stage: 'achieved', justification: 'x' }, { now: at(4) }), 'CHILDREN_UNFINISHED')
  doc = ok(focusPlan(doc, { goalId: 'g2', flowId: 'f2' }, { now: at(5) })).doc
  doc = ok(nextPlan(doc, { outcome: 'pass' }, { now: at(6) })).doc
  assert.equal(doc.goals[1].stage, 'achieved')
  assert.equal(doc.run.status, 'active')
  res = ok(stagePlan(doc, { goalId: 'g1', stage: 'achieved', justification: 'x' }, { now: at(7) }))
  assert.equal(res.doc.run.status, 'done')
})

T('blocked and dropped goals; blocked child stops parent achieved', () => {
  let doc = ok(submitPlan(null, { title: 'Block', goals: [
    { id: 'g1', title: 'Parent', flows: [{ id: 'f1', title: 'Main', items: [{ type: 'step', id: 'a', kind: 'task', title: 'Do' }] }] },
    { id: 'g2', title: 'Child', parent: 'g1', flows: [{ id: 'f2', title: 'Main', items: [{ type: 'step', id: 'b', kind: 'task', title: 'Do' }] }] },
  ] }, { id: 'block', now: at(0) })).doc
  doc = ok(approvePlan(doc, { now: at(1) })).doc
  doc = ok(focusPlan(doc, { goalId: 'g1', flowId: 'f1' }, { now: at(2) })).doc
  doc = ok(nextPlan(doc, { outcome: 'pass' }, { now: at(3) })).doc
  err(stagePlan(doc, { goalId: 'g2', stage: 'blocked' }, { now: at(4) }), 'NEEDS_REASON')
  doc = ok(stagePlan(doc, { goalId: 'g2', stage: 'blocked', reason: 'waiting on vendor' }, { now: at(4) })).doc
  assert.equal(doc.goals[1].stage, 'blocked')
  err(stagePlan(doc, { goalId: 'g1', stage: 'achieved', justification: 'x' }, { now: at(5) }), 'CHILDREN_UNFINISHED')
  // resume by focusing the blocked goal's flow
  doc = ok(focusPlan(doc, { goalId: 'g2', flowId: 'f2' }, { now: at(6) })).doc
  assert.equal(doc.goals[1].stage, 'active')
  err(stagePlan(doc, { goalId: 'g2', stage: 'dropped' }, { now: at(7) }), 'NEEDS_REASON')
  doc = ok(stagePlan(doc, { goalId: 'g2', stage: 'dropped', reason: 'not needed' }, { now: at(7) })).doc
  assert.equal(activeFocus(doc), null)
  const res = ok(stagePlan(doc, { goalId: 'g1', stage: 'achieved', justification: 'x' }, { now: at(8) }))
  assert.equal(res.doc.run.status, 'done')
})

T('draft discard ends the run and drops goals', () => {
  const doc = ok(submitPlan(null, { title: 'Draft', goals: [{ id: 'g1', title: 'Root', flows: [{ id: 'f1', title: 'Main', items: [{ type: 'step', id: 'a', kind: 'task', title: 'Do' }] }] }] }, { id: 'discard', now: at(0) })).doc
  const res = ok(discardDraft(doc, { now: at(1) }))
  assert.equal(res.doc.run.status, 'done')
  assert.equal(res.doc.goals[0].stage, 'dropped')
  assert.equal(validateDoc(res.doc).ok, true, issuesMessage(validateDoc(res.doc).issues))
})

// ---------------------------------------------------------------- edit locks

T('edit: model may add a new flow and steps to an unfocused flow while active', () => {
  let doc = ok(submitPlan(null, { title: 'Edit', goals: [{ id: 'g1', title: 'Goal', flows: [{ id: 'f1', title: 'Main', items: [{ type: 'step', id: 'a', kind: 'task', title: 'Do a' }] }] }] }, { id: 'edit', now: at(0) })).doc
  doc = ok(approvePlan(doc, { now: at(1) })).doc
  const res = ok(editPlan(doc, [
    { op: 'add_flow', goalId: 'g1', flow: { title: 'Fallback', items: [{ type: 'step', kind: 'task', title: 'Try B' }] } },
    { op: 'update_goal', goalId: 'g1', patch: { intent: 'ship it safely' } },
  ], { actor: 'model', now: at(2) }))
  assert.equal(res.doc.goals[0].flows.length, 2)
  assert.equal(res.doc.goals[0].flows[1].id, 'f2')
  assert.equal(res.doc.revision, 3)
})

T('edit: duplicate flow id is refused atomically', () => {
  const doc = ok(submitPlan(null, { title: 'Edit', goals: [{ id: 'g1', title: 'Goal', flows: [{ id: 'f1', title: 'Main', items: [{ type: 'step', id: 'a', kind: 'task', title: 'Do a' }] }] }] }, { id: 'edit2', now: at(0) })).doc
  const before = JSON.stringify(doc)
  const res = editPlan(doc, [
    { op: 'update_goal', goalId: 'g1', patch: { title: 'Renamed' } },
    { op: 'add_flow', goalId: 'g1', flow: { id: 'f1', title: 'dup' } },
  ], { actor: 'model', now: at(1) })
  err(res, 'INVALID_EDIT')
  assert.equal(JSON.stringify(doc), before)
})

T('edit: model cannot touch the focused or running flow, UI can', () => {
  let doc = ok(submitPlan(null, { title: 'Edit', goals: [{ id: 'g1', title: 'Goal', flows: [{ id: 'f1', title: 'Main', items: [
    { type: 'step', id: 'a', kind: 'task', title: 'Do a', tools: ['read_file'] },
    { type: 'step', id: 'b', kind: 'task', title: 'Do b' },
  ] }] }] }, { id: 'edit3', now: at(0) })).doc
  doc = ok(approvePlan(doc, { now: at(1) })).doc
  doc = ok(focusPlan(doc, { goalId: 'g1', flowId: 'f1' }, { now: at(2) })).doc
  err(editPlan(doc, [{ op: 'remove_item', goalId: 'g1', flowId: 'f1', itemId: 'a' }], { actor: 'model', now: at(3) }), 'INVALID_EDIT')
  err(editPlan(doc, [{ op: 'remove_item', goalId: 'g1', flowId: 'f1', itemId: 'b' }], { actor: 'model', now: at(3) }), 'INVALID_EDIT')
  err(editPlan(doc, [{ op: 'update_item', goalId: 'g1', flowId: 'f1', itemId: 'a', patch: { title: 'New' } }], { actor: 'model', now: at(3) }), 'INVALID_EDIT')
  err(editPlan(doc, [{ op: 'update_goal', goalId: 'g1', patch: { accept: [{ kind: 'human', text: 'x' }] } }], { actor: 'model', now: at(3) }), 'INVALID_EDIT')
  err(editPlan(doc, [{ op: 'update_goal', goalId: 'g1', patch: { parent: null } }], { actor: 'model', now: at(3) }), 'INVALID_EDIT')
  const ui = editPlan(doc, [{ op: 'update_item', goalId: 'g1', flowId: 'f1', itemId: 'b', patch: { title: 'New b' } }], { actor: 'ui', now: at(4) })
  ok(ui, 'ui edit')
  assert.equal(ui.doc.goals[0].flows[0].items[1].title, 'New b')
  const remove = editPlan(doc, [{ op: 'remove_item', goalId: 'g1', flowId: 'f1', itemId: 'b' }], { actor: 'ui', now: at(4) })
  // removing the item just after the cursor is allowed for the UI as long as the cursor stays valid
  ok(remove, 'ui remove')
})

T('edit: adding a step before the focused step is refused for the model', () => {
  let doc = ok(submitPlan(null, { title: 'Edit', goals: [{ id: 'g1', title: 'Goal', flows: [{ id: 'f1', title: 'Main', items: [
    { type: 'step', id: 'a', kind: 'task', title: 'Do a' },
    { type: 'step', id: 'b', kind: 'task', title: 'Do b' },
  ] }] }] }, { id: 'edit4', now: at(0) })).doc
  doc = ok(approvePlan(doc, { now: at(1) })).doc
  doc = ok(focusPlan(doc, { goalId: 'g1', flowId: 'f1' }, { now: at(2) })).doc
  doc = ok(nextPlan(doc, { outcome: 'pass' }, { now: at(3) })).doc
  assert.deepEqual(doc.goals[0].flows[0].cursor, ['b'])
  err(editPlan(doc, [{ op: 'add_item', goalId: 'g1', flowId: 'f1', index: 0, item: { type: 'step', kind: 'task', title: 'Inserted' } }], { actor: 'model', now: at(4) }), 'INVALID_EDIT')
  err(editPlan(doc, [{ op: 'add_item', goalId: 'g1', flowId: 'f1', index: 1, item: { type: 'step', kind: 'task', title: 'After' } }], { actor: 'model', now: at(4) }), 'INVALID_EDIT')
})

// ---------------------------------------------------------------- store

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'graphy-v2-'))

T('store writes, lists, reads and snapshots revisions', () => {
  const store = createStore({ dir: path.join(tmpRoot, 'store'), now: at(0) })
  const doc = ok(submitPlan(null, { title: 'Stored', goals: [{ id: 'g1', title: 'Root', flows: [{ id: 'f1', title: 'Main', items: [{ type: 'step', id: 'a', kind: 'task', title: 'Do' }] }] }] }, { id: 'stored', now: at(0) })).doc
  ok(store.write(doc), 'write')
  const read = store.read('stored')
  assert.equal(read.ok, true)
  assert.equal(read.doc.title, 'Stored')
  const listed = store.list()
  assert.equal(listed.length, 1)
  assert.equal(listed[0].id, 'stored')
  assert.equal(listed[0].status, 'draft')
  assert.equal(store.allocateId('Stored'), 'stored-2')
  const index = fs.readFileSync(path.join(tmpRoot, 'store', 'index.json'), 'utf8')
  assert.match(index, /"version": 2/)
  // refused documents never hit the disk
  const bad = { ...doc, id: 'bad-store', title: 'Bad', version: 2 }
  bad.goals = [{ id: 'g1', title: 'Root', stage: 'achieved', flows: [] }]
  err(store.write(bad), 'INVALID_MODEL')
  assert.equal(fs.existsSync(path.join(tmpRoot, 'store', 'bad-store.json')), false)
  const missing = store.read('none-such')
  err(missing, 'NOT_FOUND')
  assert.equal(store.list().length, 1)
})

T('store converts v1 on first read, keeping the original bytes', () => {
  const dir = path.join(tmpRoot, 'legacy')
  fs.mkdirSync(dir, { recursive: true })
  const v1 = {
    id: 'legacy', title: 'Legacy graph', revision: 3, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z',
    nodes: [
      { id: 'start', kind: 'task', title: 'Start', instruction: 'First' },
      { id: 'pick', kind: 'decide', title: 'Pick', instruction: 'Choose' },
      { id: 'x', kind: 'task', title: 'Path X' },
      { id: 'y', kind: 'task', title: 'Path Y' },
      { id: 'end', kind: 'check', title: 'End' },
    ],
    edges: [
      { id: 'e1', from: 'start', to: 'pick', kind: 'always' },
      { id: 'e2', from: 'pick', to: 'x', kind: 'option', label: 'A' },
      { id: 'e3', from: 'pick', to: 'y', kind: 'option', label: 'B' },
      { id: 'e4', from: 'x', to: 'end', kind: 'success' },
      { id: 'e5', from: 'y', to: 'end', kind: 'success' },
      { id: 'e6', from: 'end', to: 'start', kind: 'failure', condition: { tier: 'judged', text: 'tests failed' } },
    ],
  }
  const file = path.join(dir, 'legacy.json')
  fs.writeFileSync(file, JSON.stringify(v1), 'utf8')
  const store = createStore({ dir, now: at(0) })
  const read = store.read('legacy')
  assert.equal(read.ok, true, read.message)
  assert.equal(read.converted, true)
  const doc = read.doc
  assert.equal(doc.version, 2)
  assert.equal(validateDoc(doc).ok, true, issuesMessage(validateDoc(doc).issues))
  assert.equal(doc.goals.length, 1)
  assert.equal(doc.goals[0].flows.length, 2)
  const titles = doc.goals[0].flows.map((f) => f.items.map((i) => i.type === 'step' ? i.id : `loop(${i.id})`).join('>'))
  assert.ok(titles.some((t) => t.includes('loop(')), titles.join(' | '))
  // legacy status "review"-ish → draft in v2
  assert.equal(doc.run.status, 'draft')
  assert.equal(fs.existsSync(path.join(dir, 'revisions', 'legacy', 'v1-original.json')), true)
  // reading again: already v2, no conversion
  const again = store.read('legacy')
  assert.equal(again.ok, true)
  assert.equal(again.converted, false)
  // reset to plain v1 input when converted by hand to check result semantics
  const direct = convertV1({ ...v1, run: { status: 'review', cursor: null, seq: 0, reviewRounds: 0 } }, { id: 'legacy', now: at(0) })
  assert.equal(direct.ok, true)
})

T('store refuses path-like plan ids', () => {
  const store = createStore({ dir: path.join(tmpRoot, 'store') })
  err(store.read('../evil'), 'UNKNOWN_TARGET')
})

// ---------------------------------------------------------------- conversion

T('convertV1: linear graph becomes one flow with original node ids', () => {
  const v1 = {
    id: 'lin', title: 'Linear', revision: 1, nodes: [
      { id: 'start', kind: 'task', title: 'Start', instruction: 'go' },
      { id: 'next', kind: 'check', title: 'Next', tools: ['read_file'] },
      { id: 'delegate1', kind: 'delegate', title: 'Delegate' },
      { id: 'person', kind: 'human', title: 'Person' },
    ], edges: [
      { from: 'start', to: 'next', kind: 'always' }, { from: 'next', to: 'delegate1', kind: 'always' }, { from: 'delegate1', to: 'person', kind: 'always' },
    ],
  }
  const res = convertV1(v1, { id: 'lin', now: at(0) })
  assert.equal(res.ok, true)
  const doc = res.doc
  assert.equal(validateDoc(doc).ok, true, issuesMessage(validateDoc(doc).issues))
  const items = doc.goals[0].flows[0].items
  assert.deepEqual(items.map((i) => i.id), ['start', 'next', 'delegate1', 'person'])
  assert.deepEqual(items.map((i) => i.kind), ['task', 'check', 'task', 'human'])
  assert.deepEqual(items[1].tools, ['read_file'])
})

T('convertV1: loop back edge and branch become loop and two flows', () => {
  const v1 = {
    id: 'loopy', title: 'Loopy', revision: 2, nodes: [
      { id: 'plan', kind: 'task', title: 'Plan' },
      { id: 'build', kind: 'task', title: 'Build' },
      { id: 'verify', kind: 'check', title: 'Verify' },
      { id: 'ship', kind: 'task', title: 'Ship' },
    ], edges: [
      { from: 'plan', to: 'build', kind: 'always' },
      { from: 'build', to: 'verify', kind: 'always' },
      { from: 'verify', to: 'build', kind: 'failure', condition: { tier: 'judged', text: 'build failed' } },
      { from: 'verify', to: 'ship', kind: 'success' },
    ],
  }
  const res = convertV1(v1, { id: 'loopy', now: at(0) })
  assert.equal(res.ok, true)
  const doc = res.doc
  assert.equal(validateDoc(doc).ok, true, issuesMessage(validateDoc(doc).issues))
  const flows = doc.goals[0].flows
  assert.equal(flows.length, 2, JSON.stringify(flows.map((f) => f.items.map((i) => i.id))))
  const withLoop = flows.find((f) => f.items.some((i) => i.type === 'loop'))
  assert.ok(withLoop, 'expected a loop flow')
  const loop = withLoop.items.find((i) => i.type === 'loop')
  assert.deepEqual(loop.items.map((i) => i.id).sort(), ['build', 'verify'])
  assert.equal(loop.until[0].text, 'build failed')
  assert.equal(loop.maxIterations, DEFAULT_MAX_ITERATIONS)
})

T('convertV1 result is JSON-stable and independent of repeated calls', () => {
  const v1 = { id: 'same', title: 'Same', revision: 1, nodes: [{ id: 'a', kind: 'task', title: 'A' }], edges: [] }
  const one = convertV1(v1, { id: 'same', now: at(0) }).doc
  const two = convertV1(v1, { id: 'same', now: at(0) }).doc
  assert.equal(JSON.stringify(one), JSON.stringify(two))
})

// ---------------------------------------------------------------- summary

fs.rmSync(tmpRoot, { recursive: true, force: true })
console.log(`\nv2-model: ${passed} passed, ${failures.length} failed`)
if (failures.length > 0) {
  for (const f of failures) console.log(' -', f)
  process.exit(1)
}
