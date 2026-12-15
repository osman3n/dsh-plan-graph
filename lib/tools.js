// The v2 model tools: six tools over the goal-model engine.
// A refusal is a normal tool result {ok:false, code, message}; nothing is written.

import { editPlan, focusPlan, nextPlan, stagePlan, submitPlan, view } from './engine.js'
import { issuesMessage } from './model.js'
import { writeWorkflow } from './workflow-export.js'

const TEXT = (text) => [{ type: 'text', text }]
const OK_SCHEMA = { type: 'object', additionalProperties: true }

const conditionSchema = {
  type: 'object',
  description:
    'A condition. {kind:"check", text, ref} uses a passing check step ({ref} names a check step in the same flow, or inside the loop body for until); {kind:"predicate", text} is judged by you with a justification; {kind:"human", text} waits for the person to confirm.',
  properties: {
    kind: { type: 'string', enum: ['check', 'predicate', 'human'] },
    ref: { type: 'string', description: 'for check conditions: the id of a check step in the same flow (inside the loop body for until)' },
    text: { type: 'string', description: 'what the condition means (shown in the Goal board)' },
  },
  required: ['kind', 'text'],
}

const stepSchema = {
  type: 'object',
  description: 'A step of work. type:"step". id is optional (host assigns s1, s2…).',
  properties: {
    type: { type: 'string', enum: ['step'] },
    id: { type: 'string' },
    kind: { type: 'string', enum: ['task', 'check', 'human'], description: 'task does work; check proves something; human waits for the person.' },
    title: { type: 'string', description: '1..120 chars' },
    instruction: { type: 'string', description: 'What to do in this step.' },
    acceptance: { type: 'string', description: 'What evidence makes the step pass (max 500 chars; shown on the board and in the policy section).' },
    tools: { type: 'array', items: { type: 'string' }, description: 'OPTIONAL tool allowlist for this step; omit = any tool allowed. Use only for steps that must stay strictly scoped.' },
    note: { type: 'string' },
  },
  required: ['type', 'kind', 'title'],
}

const loopSchema = {
  type: 'object',
  description: 'A loop. type:"loop". Items run in order; after an iteration, until conditions decide stop/continue.',
  properties: {
    type: { type: 'string', enum: ['loop'] },
    id: { type: 'string' },
    title: { type: 'string' },
    items: { type: 'array', items: { type: 'object' }, description: 'Steps and nested loops.' },
    until: { type: 'array', items: conditionSchema, description: 'At least one condition; a loop needs a stop condition.' },
    maxIterations: { type: 'integer', minimum: 1, maximum: 20, description: '1..20 (default 10); exhaustion fails the flow.' },
  },
  required: ['type', 'title', 'items', 'until'],
}

const planSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', description: 'optional lowercase slug; host derives one from the title.' },
    title: { type: 'string' },
    meta: {
      type: 'object',
      properties: {
        description: { type: 'string' },
        enforcement: { type: 'string', enum: ['enforce', 'advisory'] },
      },
    },
    goals: {
      type: 'array',
      description: 'At least one goal. Each goal: {id?, title, parent?, intent?, accept?: Condition[], flows: Flow[]}.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          parent: { type: ['string', 'null'], description: 'parent goal id (goal tree / decomposition)' },
          intent: { type: 'string' },
          accept: { type: 'array', items: conditionSchema },
          flows: {
            type: 'array',
            description: 'One or more alternative ways to achieve the goal.',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                title: { type: 'string' },
                items: { type: 'array', items: { type: 'object' }, description: 'Steps and loops (see stepSchema/loopSchema).' },
              },
              required: ['title', 'items'],
            },
          },
        },
        required: ['title', 'flows'],
      },
    },
  },
  required: ['title', 'goals'],
}

const READ_HINT =
  'Call plan_goal_read when unsure of ids or state; every refusal from these tools says exactly what to fix.'

function toolError(res) {
  const out = { ok: false, code: res.code ?? 'ERROR', message: res.message ?? 'refused' }
  if (res.details !== undefined) out.details = res.details
  return out
}

export function createTools(bridge) {
  const config = bridge.config ?? {}

  async function open(exec, args) {
    const store = bridge.storeFor(exec?.agent)
    if (store === undefined) return { failure: toolError({ code: 'NO_SESSION', message: 'no workspace session: the goal planner needs a session with a working directory' }) }
    const id = (typeof args?.id === 'string' && args.id.length > 0 ? args.id : typeof args?.graphId === 'string' && args.graphId.length > 0 ? args.graphId : bridge.attached(exec?.agent))
    if (typeof id !== 'string') return { failure: toolError({ code: 'NO_PLAN', message: 'no goal plan is attached to this session; propose one with plan_goal_submit first' }) }
    const res = await store.read(id)
    if (res.ok !== true) return { failure: toolError(res) }
    return { store, id, doc: res.doc }
  }

  async function commit(exec, store, res) {
    if (res.ok !== true) return toolError(res)
    const written = await store.write(res.doc)
    if (written.ok !== true) return toolError(written)
    bridge.setDoc(exec?.agent, res.doc)
    const extra = {}
    for (const key of Object.keys(res)) if (!['ok', 'doc', 'message'].includes(key)) extra[key] = res[key]
    return { ok: true, message: res.message, ...extra, board: view(res.doc) }
  }

  function base(name, description, parameters, output, execute) {
    return { name, description, parameters, output: { schema: OK_SCHEMA, render: (_req, value) => TEXT(String(value?.message ?? '')), ...output }, execute }
  }

  const submit = base(
    'plan_goal_submit',
    READ_HINT +
      ' Create or revise a goal plan. The full plan is validated; every problem is returned at once. A plan is: {id?, title, meta?, goals:[{id?, title, parent?, intent?, accept?, flows:[{id?, title, items:[...]}]}]}. ' +
      'A goal is reached through ANY ONE of its flows (alternative routes); flows contain steps and loops; loops repeat until their until-conditions are met. ' +
      'Steps and loops: step = {type:"step", id?, kind:"task"|"check"|"human", title, instruction?, acceptance?, tools?, note?}; loop = {type:"loop", id?, title, items:[...], until:[conditions], maxIterations?}. ' +
      'A condition is {kind:"check", text, ref} (ref names a check step id in the same flow, or inside the loop body for until), {kind:"predicate", text} (you judge it with a justification) or {kind:"human", text} (a person confirms in the Goal board). Condition text is required. ' +
      'Goals have stages: planned→active→verify→achieved, or blocked/dropped. Nothing runs until the user approves the draft in the Goal board (Plan tab). ' +
      'plan_goal_submit replaces the draft; it is refused while a run is active unless the plan has finished. If editing a draft, prefer plan_goal_edit for small changes, or resubmit the whole plan.',
    { type: 'object', additionalProperties: false, properties: { plan: planSchema }, required: ['plan'] },
    {},
    async (args = {}, exec) => {
      const store = bridge.storeFor(exec?.agent)
      if (store === undefined) return toolError({ code: 'NO_SESSION', message: 'no workspace session: the goal planner needs a session with a working directory' })
      const plan = args?.plan
      let id = typeof plan?.id === 'string' && plan.id.length > 0 ? plan.id : undefined
      if (id === undefined) {
        // Revising a draft without repeating its id replaces that draft. The
        // attached plan is the one this session is working on; a finished or
        // absent plan means this submit starts a new one.
        const attachedId = bridge.attached(exec?.agent)
        const attachedRes = typeof attachedId === 'string' && attachedId.length > 0 ? await store.read(attachedId) : undefined
        if (attachedRes !== undefined && attachedRes.ok === true && attachedRes.doc.run.status === 'draft') id = attachedRes.doc.id
        else id = store.allocateId(typeof plan?.title === 'string' ? plan.title : 'goal-plan')
      }
      const existingRes = await store.read(id)
      const existing = existingRes.ok === true ? existingRes.doc : null
      const res = submitPlan(existing, plan, { id, now: new Date().toISOString() })
      if (res.ok !== true) return toolError(res)
      const out = await commit(exec, store, res)
      if (out.ok === true) {
        bridge.attach(exec?.agent, res.doc.id)
        out.graphId = res.doc.id
        out.revision = res.doc.revision
        out.status = res.doc.run.status
      }
      return out
    },
  )

  const read = base(
    'plan_goal_read',
    READ_HINT + ' Read the attached goal plan (or a named one with id): run status, goals with stages, flows with status and cursors, and the focused step. Returns the board plus the full document.',
    { type: 'object', additionalProperties: false, properties: { id: { type: 'string', description: 'optional plan id; defaults to the attached plan' } } },
    {},
    async (args = {}, exec) => {
      const store = bridge.storeFor(exec?.agent)
      if (store === undefined) return toolError({ code: 'NO_SESSION', message: 'no workspace session' })
      const id = typeof args?.id === 'string' && args.id.length > 0 ? args.id : bridge.attached(exec?.agent)
      if (typeof id !== 'string') {
        const listing = store.list()
        return { ok: false, code: 'NO_PLAN', message: `no plan is attached to this session. Plans in this workspace: ${listing.map((g) => `${g.id} (${g.title})`).join(', ') || 'none'}` }
      }
      const res = await store.read(id)
      if (res.ok !== true) return toolError(res)
      bridge.setDoc(exec?.agent, res.doc)
      return { ok: true, message: `${res.doc.title} — board:\n${JSON.stringify(view(res.doc))}`, board: view(res.doc), plan: res.doc, converted: res.converted === true }
    },
  )

  const focus = base(
    'plan_goal_focus',
    READ_HINT + ' Focus a flow to work on next: picks the first unfinished step of the flow and arms the step guard. Legal on planned/active/verify/blocked goals, on idle flows (and failed flows, which restart). A succeeded flow cannot be refocused; the goal is then in verify and needs plan_goal_stage achieved.',
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        goalId: { type: 'string' },
        flowId: { type: 'string' },
      },
      required: ['goalId', 'flowId'],
    },
    {},
    async (args = {}, exec) => {
      const opened = await open(exec, args)
      if (opened.failure) return opened.failure
      const res = focusPlan(opened.doc, args, { now: new Date().toISOString() })
      return commit(exec, opened.store, res)
    },
  )

  const next = base(
    'plan_goal_next',
    READ_HINT + ' Finish the focused step with a verdict: outcome "pass" or "fail" plus evidence. pass on a task step marks it done and moves to the next item; the last step of a flow succeeds the flow and stages the goal verify (or achieved when acceptance is trivially met). fail fails the flow (not the goal): another flow may be focused. ' +
      'In a loop: after the last item the until conditions are checked — check conditions use passing check steps in the flow, predicate conditions must be justified, human conditions wait for the person. Exhausting maxIterations fails the flow. ' +
      'A human step that is not yet confirmed by the person refuses with HUMAN_WAIT. Confirmations are done by the user in the Goal board; the model cannot confirm its own steps.',
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        outcome: { type: 'string', enum: ['pass', 'fail'] },
        evidence: { type: 'string', description: 'What was done and how it was verified (0..4000 chars).' },
        justification: { type: 'string', description: 'Required when a predicate condition made a loop stop/continue decision.' },
      },
      required: ['outcome'],
    },
    {},
    async (args = {}, exec) => {
      const opened = await open(exec, args)
      if (opened.failure) return opened.failure
      const res = nextPlan(opened.doc, args, { now: new Date().toISOString() })
      return commit(exec, opened.store, res)
    },
  )

  const edit = base(
    'plan_goal_edit',
    READ_HINT + ' Change the plan without resubmitting it: ops is a non-empty array of {op: ...}. All ops apply atomically; if any is refused nothing changes. ' +
      'Ops: ' +
      '{op:"add_goal", goal:{id?, title, parent?, intent?, accept?}}; ' +
      '{op:"update_goal", goalId, patch:{title?, intent?, parent?, accept?}}; ' +
      '{op:"remove_goal", goalId}; ' +
      '{op:"add_flow", goalId, flow:{id?, title, items?}}; ' +
      '{op:"update_flow", goalId, flowId, patch:{title}}; ' +
      '{op:"remove_flow", goalId, flowId}; ' +
      '{op:"add_item", goalId, flowId, item:{...step or loop}, parent?: [loopId...], index?}; ' +
      '{op:"update_item", goalId, flowId, itemId, patch:{...}}; ' +
      '{op:"remove_item", goalId, flowId, itemId}. ' +
      'Steps and loops: step = {type:"step", kind:"task"|"check"|"human", title, instruction?, acceptance?, tools?, note?}; loop = {type:"loop", title, items:[...], until:[conditions], maxIterations?}. ' +
      'During an active run: active or succeeded flows and terminal goals are locked for structural edits; tools allowlists, accept lists and parents are user-owned guardrails and refuse model edits. New flows may be added to a goal. Drafts are freely editable except nothing can remove the last goal.',
    {
      type: 'object',
      additionalProperties: false,
      properties: { ops: { type: 'array', items: { type: 'object' }, description: 'Edit operations; see description.' } },
      required: ['ops'],
    },
    {},
    async (args = {}, exec) => {
      const opened = await open(exec, args)
      if (opened.failure) return opened.failure
      const res = editPlan(opened.doc, args?.ops, { actor: 'model', now: new Date().toISOString() })
      return commit(exec, opened.store, res)
    },
  )

  const stage = base(
    'plan_goal_stage',
    READ_HINT + ' Set a goal stage to "blocked", "dropped" or "achieved". blocked needs a reason; dropped needs a reason; achieved needs the goal in verify or acceptance already met (evidence/justification). planned and active are not set by hand: focus a flow to start a goal. Terminal stages are achieved and dropped.',
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        goalId: { type: 'string' },
        stage: { type: 'string', enum: ['blocked', 'dropped', 'achieved'] },
        reason: { type: 'string' },
        justification: { type: 'string' },
        evidence: { type: 'string' },
      },
      required: ['goalId', 'stage'],
    },
    {},
    async (args = {}, exec) => {
      const opened = await open(exec, args)
      if (opened.failure) return opened.failure
      const res = stagePlan(opened.doc, args, { now: new Date().toISOString() })
      return commit(exec, opened.store, res)
    },
  )

  const exportWorkflow = base(
    'plan_goal_export',
    READ_HINT +
      ' Export the whole goal plan as a ready-to-run dsh.workflow. Writes <workspace>/.dsh/workflows/graphy-<plan id>.workflow.json and .workflow.js (a manifest plus a plain JavaScript body for the harness workflow engine). The export is a fresh-run template: saved planner progress and stages are not carried over. Goals run children-first; the flows of a goal are tried in order until one succeeds; loops repeat until their until-conditions hold or maxIterations is exhausted; acceptance and human conditions are judged by agents in the exported run. Document that human conditions and human steps still require the user\'s explicit confirmation.',
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'optional plan id; defaults to the plan attached to this session' },
      },
    },
    {},
    async (args = {}, exec) => {
      const opened = await open(exec, args)
      if (opened.failure) return opened.failure
      const res = await writeWorkflow(opened.doc, opened.store.root)
      if (res.ok !== true) return toolError(res)
      return {
        ok: true,
        message: `Exported workflow "${res.name}" to ${res.relativeManifest} and ${res.relativeScript}. It is now listed by the workflow kit as "${res.name}".`,
        name: res.name,
        workflowDir: res.dir,
        manifestFile: res.relativeManifest,
        scriptFile: res.relativeScript,
        board: view(opened.doc),
      }
    },
  )

  void config
  void issuesMessage
  // Only these seven are model-callable. Confirmations (human steps, human
  // acceptance conditions, human until-conditions) are user actions driven
  // solely by the Goal flow view through the panel service — never tools the model
  // could invoke to approve its own work.
  return { all: [submit, read, focus, next, edit, stage, exportWorkflow] }
}
