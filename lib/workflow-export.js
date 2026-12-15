// Graphy Planner → dsh.workflow export.
//
// A plan is a goal tree with alternative flows, bounded loops and until-conditions.
// This module turns one validated plan into a self-contained `dsh.workflow` v1
// capsule: a manifest plus a plain JavaScript function body for the harness
// workflow engine. The exported body is a fresh run template: it walks every
// goal (children before parents), tries the flows in order, runs loops until
// their conditions hold or maxIterations is exhausted, and reports the result.
// Saved run progress in the planner is deliberately not carried over.
//
// Node APIs are used only at export time (writing the files). The generated
// body uses only the native workflow hooks: args, agent, phase, log.

import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const WORKFLOW_DIR = '.dsh/workflows'
const FLOW_NAME_PREFIX = 'graphy-'
const MAX_NAME_LENGTH = 64
const MAX_INTENT_LENGTH = 400
const DEFAULT_MAX_ITERATIONS = 10
const RESULT_FIELDS = { outcome: true, evidence: true }
const JUDGE_FIELDS = { holds: true, evidence: true, justification: true }

function cleanId(id) {
  const text = typeof id === 'string' && id.trim() !== '' ? id.trim() : 'plan'
  const cleaned = text.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '')
  return cleaned === '' ? 'plan' : cleaned
}

/** Workflow name: `graphy-<plan id>`, sanitised, at most 64 chars. */
export function workflowName(doc) {
  const room = MAX_NAME_LENGTH - FLOW_NAME_PREFIX.length
  return FLOW_NAME_PREFIX + cleanId(doc?.id).slice(0, room)
}

/** Children before parents: parents can settle only after their children. */
export function goalOrder(doc) {
  const goals = Array.isArray(doc?.goals) ? doc.goals : []
  const byParent = new Map()
  for (const goal of goals) {
    const key = goal.parent ?? null
    if (!byParent.has(key)) byParent.set(key, [])
    byParent.get(key).push(goal)
  }
  const seen = new Set()
  const order = []
  const visit = (goal) => {
    if (!goal || seen.has(goal.id)) return
    seen.add(goal.id)
    for (const child of byParent.get(goal.id) ?? []) visit(child)
    order.push(goal)
  }
  for (const root of byParent.get(null) ?? []) visit(root)
  // Cycles are refused by the model validator; keep a defensive tail anyway.
  for (const goal of goals) visit(goal)
  return order
}

function planLiteral(doc, order) {
  const goals = (Array.isArray(doc.goals) ? doc.goals : []).map((goal) => ({
    id: goal.id,
    title: goal.title,
    parent: goal.parent ?? null,
    intent: goal.intent ?? '',
    accept: goal.accept ?? [],
    flows: (goal.flows ?? []).map((flow) => ({
      id: flow.id,
      title: flow.title,
      items: flow.items ?? [],
    })),
  }))
  const plan = {
    id: doc.id,
    title: doc.title,
    revision: doc.revision ?? 1,
    order: order.map((goal) => goal.id),
    goals,
  }
  return JSON.stringify(plan, null, 2).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}

const STEP_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    outcome: { type: 'string', enum: ['pass', 'fail'] },
    evidence: { type: 'string' },
  },
  required: ['outcome', 'evidence'],
})

const JUDGE_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    holds: { type: 'boolean' },
    evidence: { type: 'string' },
    justification: { type: 'string' },
  },
  required: ['holds', 'evidence', 'justification'],
})

function runtimeSource() {
  return `const PLAN = __PLAN_LITERAL__;
const GOALS = PLAN.goals;
const GOALS_BY_ID = {};
for (const goal of GOALS) GOALS_BY_ID[goal.id] = goal;
const MAX_ITERATIONS_DEFAULT = ${DEFAULT_MAX_ITERATIONS};
const STEP_SCHEMA = ${STEP_SCHEMA};
const JUDGE_SCHEMA = ${JUDGE_SCHEMA};

function errorText(error) {
  return error && error.message ? String(error.message) : String(error);
}

function line(value) {
  return value === undefined || value === null ? '' : String(value);
}

function describe(goal, flow, step, loops) {
  const parts = [];
  parts.push('Plan: "' + line(PLAN.title) + '" (plan id ' + line(PLAN.id) + ', revision ' + line(PLAN.revision) + ')');
  parts.push('Goal: ' + goal.id + ' — ' + goal.title);
  if (goal.intent) parts.push('Goal intent: ' + goal.intent);
  if (goal.parent) parts.push('Parent goal: ' + goal.parent);
  if (flow) parts.push('Flow: ' + flow.id + ' — ' + flow.title);
  if (step) parts.push('Step: ' + step.id + ' (' + step.kind + ') — ' + step.title);
  if (loops && loops.length) parts.push('Loop path: ' + loops.join(' > '));
  return parts.join('\\n');
}

function stepPrompt(step, goal, flow, loops) {
  const parts = [describe(goal, flow, step, loops)];
  if (step.kind === 'human') {
    parts.push('', 'This is a HUMAN CHECKPOINT in the plan. Do not perform the work yourself and do not decide on behalf of the user.');
    parts.push('The user must explicitly confirm this step. Return outcome "pass" ONLY when the conversation already contains the user\\'s explicit confirmation for this exact step; otherwise return outcome "fail" with evidence starting "waiting for explicit user confirmation: ".');
    if (step.instruction) parts.push('What the user is confirming: ' + step.instruction);
  } else if (step.kind === 'check') {
    parts.push('', 'This is a CHECK step. Verify the claim from real evidence (run the command, read the file, inspect the test result). Do not take the claim on trust.');
    if (step.instruction) parts.push('What to check: ' + step.instruction);
  } else {
    parts.push('', 'You are the worker for this TASK step. Do the work now with the tools available to you; do not only describe what should be done.');
    if (step.instruction) parts.push('Instruction: ' + step.instruction);
  }
  if (step.acceptance) parts.push('Acceptance: ' + step.acceptance);
  if (Array.isArray(step.tools) && step.tools.length) parts.push('Preferred tools for this step: ' + step.tools.join(', '));
  if (step.note) parts.push('Note: ' + step.note);
  parts.push('', 'Finish by returning the structured object: outcome is "pass" only when this step is genuinely complete (for a human step: explicitly confirmed), with concrete evidence; otherwise "fail" with the exact blocker as evidence.');
  return parts.join('\\n');
}

function judgePrompt(cond, goal, flow, steps) {
  const evidence = {};
  for (const key of Object.keys(steps)) {
    const entry = steps[key];
    evidence[key] = { kind: entry.kind, outcome: entry.outcome, evidence: entry.evidence };
  }
  const parts = [describe(goal, flow, null, null)];
  parts.push('Condition (' + cond.kind + '): ' + line(cond.text));
  if (cond.ref) parts.push('Referenced step: ' + cond.ref);
  parts.push('Evidence recorded so far (JSON): ' + JSON.stringify(evidence));
  if (cond.kind === 'human') {
    parts.push('This is a HUMAN condition. holds=true ONLY when the conversation contains the user\\'s explicit confirmation for this exact condition. Never confirm on the user\\'s behalf; when unsure, return holds=false and say why in justification.');
  } else {
    parts.push('Judge this predicate against the evidence and the work actually done. holds=true only when the evidence genuinely supports it. justification is required and must explain why.');
  }
  parts.push('Return the structured object {holds, evidence, justification}.');
  return parts.join('\\n');
}

function normalizeStepResult(raw, error) {
  if (error) return { outcome: 'fail', evidence: 'agent call failed: ' + errorText(error) };
  if (!raw || typeof raw !== 'object') return { outcome: 'fail', evidence: 'the agent returned no structured result' };
  const outcome = raw.outcome === 'pass' ? 'pass' : 'fail';
  const evidence = typeof raw.evidence === 'string' ? raw.evidence : '';
  return { outcome: outcome, evidence: evidence };
}

function normalizeVerdict(raw, error) {
  if (error) return { holds: false, evidence: '', justification: 'judge failed: ' + errorText(error) };
  if (!raw || typeof raw !== 'object') return { holds: false, evidence: '', justification: 'the judge returned no structured result' };
  return {
    holds: raw.holds === true,
    evidence: typeof raw.evidence === 'string' ? raw.evidence : '',
    justification: typeof raw.justification === 'string' ? raw.justification : '',
  };
}

async function runStep(step, goal, flow, phaseName, loops, report) {
  let raw = null;
  let failure = null;
  try {
    raw = await agent(stepPrompt(step, goal, flow, loops), { label: goal.id + '/' + flow.id + '/' + step.id, phase: phaseName, schema: STEP_SCHEMA });
  } catch (error) {
    failure = error;
  }
  const result = normalizeStepResult(raw, failure);
  report.steps[step.id] = { kind: step.kind, title: step.title, outcome: result.outcome, evidence: result.evidence };
  if (result.outcome !== 'pass') {
    return { ok: false, failure: { stepId: step.id, kind: step.kind, title: step.title, evidence: result.evidence || 'step reported fail' } };
  }
  return { ok: true };
}

async function evaluateConditions(conditions, goal, flow, steps, phaseName) {
  const rows = [];
  const list = Array.isArray(conditions) ? conditions : [];
  for (let index = 0; index < list.length; index += 1) {
    const cond = list[index];
    if (!cond || typeof cond !== 'object') continue;
    if (cond.kind === 'check') {
      let found = null;
      if (cond.ref) {
        const entry = steps[cond.ref];
        if (entry && entry.kind === 'check') found = entry;
      } else {
        for (const key of Object.keys(steps)) {
          const entry = steps[key];
          if (entry.kind === 'check' && entry.outcome === 'pass') { found = entry; break; }
        }
      }
      rows.push({
        index: index,
        kind: 'check',
        text: line(cond.text),
        ref: cond.ref || null,
        holds: !!(found && found.outcome === 'pass'),
        detail: found ? found.evidence : 'no passing result recorded' + (cond.ref ? ' for check step ' + cond.ref : ' for any check step'),
      });
      continue;
    }
    let raw = null;
    let failure = null;
    try {
      raw = await agent(judgePrompt(cond, goal, flow, steps), {
        label: goal.id + '/' + flow.id + '/' + (cond.kind === 'human' ? 'judge-human#' : 'judge-predicate#') + index,
        phase: phaseName,
        schema: JUDGE_SCHEMA,
      });
    } catch (error) {
      failure = error;
    }
    const verdict = normalizeVerdict(raw, failure);
    rows.push({
      index: index,
      kind: cond.kind,
      text: line(cond.text),
      holds: verdict.holds,
      evidence: verdict.evidence,
      justification: verdict.justification,
    });
  }
  return { ok: rows.every((row) => row.holds), rows: rows };
}

async function runItems(items, goal, flow, phaseName, loops, report) {
  const list = Array.isArray(items) ? items : [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'loop') {
      const max = Number.isSafeInteger(item.maxIterations) && item.maxIterations > 0 ? item.maxIterations : MAX_ITERATIONS_DEFAULT;
      let executed = 0;
      let satisfied = false;
      let bodyFailure = null;
      let rows = [];
      while (executed < max) {
        executed += 1;
        const body = await runItems(item.items, goal, flow, phaseName, loops.concat([item.id + '#iter' + executed]), report);
        if (!body.ok) { bodyFailure = body.failure; break; }
        const verdict = await evaluateConditions(item.until, goal, flow, report.steps, phaseName);
        rows = verdict.rows;
        if (verdict.ok) { satisfied = true; break; }
      }
      report.loops.push({ loopId: item.id, title: item.title, iterations: executed, maxIterations: max, satisfied: satisfied, until: rows });
      if (!satisfied) {
        const evidence = bodyFailure
          ? 'loop body failed at step ' + bodyFailure.stepId + ': ' + bodyFailure.evidence
          : 'until-conditions not satisfied after ' + executed + ' iteration(s)';
        return { ok: false, failure: { loopId: item.id, title: item.title, evidence: evidence } };
      }
      continue;
    }
    if (item.type === 'step') {
      const stepResult = await runStep(item, goal, flow, phaseName, loops, report);
      if (!stepResult.ok) return stepResult;
    }
  }
  return { ok: true };
}

async function runGoal(goal, goalReports) {
  const phaseName = goal.id + ' · ' + goal.title;
  try { phase(phaseName); } catch (error) { /* phase is optional */ }
  const report = { goalId: goal.id, title: goal.title, parent: goal.parent || null, status: 'blocked', achieved: false, flow: null, flows: [], unmet: [] };
  const aggregate = {};
  for (const flow of Array.isArray(goal.flows) ? goal.flows : []) {
    const flowReport = { flowId: flow.id, title: flow.title, status: 'failed', steps: {}, loops: [], failure: null };
    const outcome = await runItems(flow.items, goal, flow, phaseName, [], flowReport);
    if (outcome.ok) flowReport.status = 'succeeded';
    else flowReport.failure = outcome.failure;
    report.flows.push(flowReport);
    for (const key of Object.keys(flowReport.steps)) aggregate[key] = flowReport.steps[key];
    if (flowReport.status !== 'succeeded') {
      log('Goal ' + goal.id + ' / flow ' + flow.id + ' failed: ' + JSON.stringify(flowReport.failure));
      continue;
    }
    report.flow = flow.id;
    const kids = GOALS.filter((candidate) => candidate.parent === goal.id);
    const unsettled = [];
    for (const kid of kids) {
      const kidReport = goalReports[kid.id];
      if (!kidReport || !(kidReport.status === 'achieved' || kidReport.status === 'dropped')) {
        unsettled.push(kid.id + ' (' + (kidReport ? kidReport.status : 'not run') + ')');
      }
    }
    const acceptance = await evaluateConditions(goal.accept, goal, flow, aggregate, phaseName);
    report.accept = acceptance.rows;
    const unmet = [];
    for (const row of acceptance.rows) {
      if (!row.holds) unmet.push('acceptance #' + row.index + ': ' + (row.text || row.kind));
    }
    for (const kid of unsettled) unmet.push('child goal not settled: ' + kid);
    if (unmet.length === 0) {
      report.status = 'achieved';
      report.achieved = true;
      log('Goal ' + goal.id + ' achieved via flow ' + flow.id + '.');
    } else {
      report.status = 'verify';
      report.unmet = unmet;
      log('Goal ' + goal.id + ' not achieved: ' + unmet.join('; '));
    }
    break;
  }
  if (report.status === 'blocked') {
    report.unmet = ['all flows failed'];
    log('Goal ' + goal.id + ' is blocked: all flows failed.');
  }
  goalReports[goal.id] = report;
  return report;
}

async function main() {
  log('Graphy Planner workflow "' + line(PLAN.title) + '": running all goals fresh (saved planner progress is ignored).');
  const goalReports = {};
  const goals = [];
  for (const id of PLAN.order) {
    const goal = GOALS_BY_ID[id];
    if (!goal) continue;
    goals.push(await runGoal(goal, goalReports));
  }
  const achieved = goals.length > 0 && goals.every((goal) => goal.status === 'achieved');
  return { plan: { id: PLAN.id, title: PLAN.title, revision: PLAN.revision }, goals: goals, achieved: achieved };
}

return await main();
`
}

/** Compile a validated plan into a dsh.workflow capsule. Throws on invalid plans. */
export function buildWorkflow(doc) {
  if (!doc || typeof doc !== 'object') throw new Error('workflow export needs a plan')
  if (typeof doc.title !== 'string' || doc.title.trim() === '') throw new Error('workflow export needs a plan title')
  if (!Array.isArray(doc.goals) || doc.goals.length === 0) throw new Error('workflow export needs at least one goal')
  const order = goalOrder(doc)
  const name = workflowName(doc)
  const script = runtimeSource().replace('__PLAN_LITERAL__', planLiteral(doc, order))
  // Validate the generated body now so an export never writes a broken capsule.
  try {
    // eslint-disable-next-line no-new-func
    new Function('args', 'agent', 'phase', 'log', 'return (async function () {\n' + script + '\n})')
  } catch (error) {
    throw new Error('workflow export produced an invalid script: ' + error.message)
  }
  const intent = (doc.title || '').trim().slice(0, MAX_INTENT_LENGTH)
  const whenToUse =
    'Run the "' + (doc.title || doc.id) + '" goal plan exported from Graphy Planner. It executes ' + order.length + ' goal(s) children-first, tries each flow in order, runs bounded loops until their until-conditions hold, and reports what was achieved.'
  const phases = order.map((goal) => ({ title: goal.id + ' · ' + goal.title, detail: typeof goal.intent === 'string' ? goal.intent : '' }))
  const tags = ['graphy-planner', 'goal-plan']
  const manifest = {
    kind: 'dsh.workflow',
    version: 1,
    name,
    intent,
    whenToUse,
    inputs: [],
    phases,
    tags,
    scriptFile: './' + name + '.workflow.js',
  }
  const capsule = {
    kind: 'dsh.workflow',
    version: 1,
    name,
    intent,
    whenToUse,
    inputs: [],
    phases,
    tags,
    script,
  }
  return {
    name,
    intent,
    order: order.map((goal) => goal.id),
    manifest,
    capsule,
    script,
    manifestName: name + '.workflow.json',
    scriptName: name + '.workflow.js',
  }
}

/** Write the capsule into <root>/.dsh/workflows/ (manifest + script file). */
export async function writeWorkflow(doc, root) {
  let built
  try {
    built = buildWorkflow(doc)
  } catch (error) {
    return { ok: false, code: 'WORKFLOW_INVALID', message: error.message }
  }
  if (typeof root !== 'string' || root.trim() === '') {
    return { ok: false, code: 'NO_WORKSPACE', message: 'workflow export needs a workspace directory' }
  }
  const dir = join(root, '.dsh', 'workflows')
  const manifestPath = join(dir, built.manifestName)
  const scriptPath = join(dir, built.scriptName)
  try {
    await mkdir(dir, { recursive: true })
    await writeFile(manifestPath, JSON.stringify(built.manifest, null, 2) + '\n', 'utf8')
    await writeFile(scriptPath, built.script, 'utf8')
  } catch (error) {
    return { ok: false, code: 'STORE_WRITE', message: 'could not write the workflow: ' + (error && error.message ? error.message : String(error)) }
  }
  return {
    ok: true,
    name: built.name,
    dir,
    manifestPath,
    scriptPath,
    relativeManifest: WORKFLOW_DIR + '/' + built.manifestName,
    relativeScript: WORKFLOW_DIR + '/' + built.scriptName,
    capsule: built.capsule,
    manifest: built.manifest,
    script: built.script,
  }
}

export const WORKFLOW_LIMIT = { maxScriptChars: 256 * 1024, workflowDir: WORKFLOW_DIR }
void RESULT_FIELDS
void JUDGE_FIELDS
