// Goal board — client half of Graphy Planner v2.
// One module: registers a "Goal board" tab in the Plan view. It reads/writes
// only through the Typert `plangraph` service (no file access, no chunks).

window.__ModuleLoader__.load({
  id: '@osman3n/dsh-plan-graph',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback } = React

    const PACKAGE = '@osman3n/dsh-plan-graph'
    const VIEW_SLOT = 'conversation.view'
    const VIEW_ID = 'plan-graph'
    const VIEW_ORDER = 35

    const identity = (value) => value
    const strictSchema = { parse: identity }
    const codec = (typeSymbol) => ({ mode: 'strict', typeSymbol, create: () => strictSchema })
    const PAYLOAD = { name: 'payload', wire: 'payload', source: 'json', acceptsUndefined: true, codec: codec(PACKAGE + '#plangraph/payload') }
    const METHODS = ['list', 'load', 'state', 'approve', 'discard', 'confirm', 'release']
    const CONTRIBUTION = {
      package: PACKAGE,
      descriptors: METHODS.map((method) => ({
        id: PACKAGE + '#plangraph/' + method,
        service: 'plangraph',
        namespace: 'plangraph',
        method,
        invocation: { kind: 'direct' },
        parameters: [PAYLOAD],
        result: codec(PACKAGE + '#plangraph/' + method + '/result'),
      })),
    }

    function makeError(code, message) {
      const error = new Error(message || code || 'call failed')
      if (code) error.code = code
      return error
    }

    function unwrap(value) {
      if (value === null || typeof value !== 'object') return {}
      return value
    }

    function unwrapResult(result) {
      if (result && typeof result === 'object' && result.ok === false) {
        const failure = result.error && typeof result.error === 'object' ? result.error : {}
        throw makeError(failure.code, failure.message || 'the call failed')
      }
      const value = result && typeof result === 'object' && 'value' in result ? result.value : result
      const payload = unwrap(value)
      if (payload.ok === false) throw makeError(payload.code, payload.message)
      return payload
    }

    // ------------------------------------------------------------------ styles
    const C = {
      bg: '#0f1216',
      panel: '#171b21',
      card: '#1b2028',
      border: '#2b323c',
      text: '#e7eaee',
      muted: '#97a2b0',
      accent: '#7aa2f7',
      green: '#7ee787',
      amber: '#e3b341',
      red: '#ff7b72',
      purple: '#b392f0',
    }
    const S = {
      root: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: C.bg, color: C.text, fontSize: 13, boxSizing: 'border-box' },
      bar: { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: `1px solid ${C.border}`, flexWrap: 'wrap', flex: '0 0 auto' },
      title: { fontSize: 15, fontWeight: 650, letterSpacing: 0.2 },
      sub: { color: C.muted, fontSize: 12 },
      grow: { flex: 1 },
      btn: { background: '#222a34', color: C.text, border: `1px solid ${C.border}`, borderRadius: 6, padding: '5px 11px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' },
      btnPrimary: { background: '#24406e', color: '#dbe7ff', border: '1px solid #3c66a8', borderRadius: 6, padding: '5px 12px', fontSize: 12, cursor: 'pointer', fontWeight: 600, fontFamily: 'inherit' },
      btnDanger: { background: '#3a1f22', color: '#ffc9c4', border: '1px solid #6b3438', borderRadius: 6, padding: '5px 11px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' },
      btnSmall: { background: '#222a34', color: '#cfe0ff', border: `1px solid #35507a`, borderRadius: 5, padding: '2px 8px', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit' },
      select: { background: '#222a34', color: C.text, border: `1px solid ${C.border}`, borderRadius: 6, padding: '4px 6px', fontSize: 12, maxWidth: 280 },
      error: { margin: '8px 14px 0', padding: '8px 10px', background: '#3a1f22', border: '1px solid #6b3438', borderRadius: 6, color: '#ffd1cc', whiteSpace: 'pre-wrap', flex: '0 0 auto' },
      note: { margin: '8px 14px 0', padding: '6px 10px', background: '#1c2a20', border: '1px solid #2f4a36', borderRadius: 6, color: '#c9f0cf', flex: '0 0 auto' },
      banner: { margin: '10px 14px 0', padding: '9px 12px', borderRadius: 8, border: `1px solid ${C.border}`, background: C.panel, flex: '0 0 auto' },
      columns: { display: 'flex', gap: 12, padding: 14, overflow: 'auto', flex: '1 1 auto', alignItems: 'flex-start' },
      col: { minWidth: 270, width: 300, flex: '0 0 auto', background: C.panel, border: `1px solid ${C.border}`, borderRadius: 10, padding: 10 },
      colHead: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, fontSize: 12, fontWeight: 650, letterSpacing: 0.3, textTransform: 'uppercase' },
      count: { color: C.muted, fontWeight: 400 },
      goal: { background: C.card, border: `1px solid ${C.border}`, borderRadius: 8, padding: 10, marginBottom: 10 },
      goalTitle: { fontWeight: 600, fontSize: 13.5, lineHeight: 1.35, marginBottom: 2 },
      goalId: { color: C.muted, fontSize: 11, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
      condRow: { display: 'flex', alignItems: 'flex-start', gap: 6, marginBottom: 3, lineHeight: 1.4 },
      flow: { marginTop: 8, paddingTop: 8, borderTop: `1px dashed ${C.border}` },
      flowHead: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 5 },
      flowTitle: { fontWeight: 600, fontSize: 12.5 },
      chain: { display: 'flex', flexDirection: 'column', gap: 4 },
      chip: { display: 'flex', alignItems: 'baseline', gap: 6, padding: '4px 7px', borderRadius: 6, background: '#131820', border: `1px solid ${C.border}`, lineHeight: 1.35 },
      chipFocus: { background: '#1d2d47', border: '1px solid #4d75b5' },
      loopBox: { margin: '3px 0', padding: '5px 6px 6px 8px', borderLeft: '2px solid #6a5acd', borderRadius: 4, background: '#141824' },
      loopTitle: { fontWeight: 600, fontSize: 11.5, color: '#c9bfff', marginBottom: 4 },
      tiny: { fontSize: 11, color: C.muted },
      stepKind: { fontSize: 10, color: C.muted, border: `1px solid ${C.border}`, borderRadius: 4, padding: '0 4px', fontFamily: 'ui-monospace, monospace' },
      empty: { padding: 30, textAlign: 'center', color: C.muted, lineHeight: 1.7 },
    }

    const STAGE_COLORS = {
      planned: '#9fb0c6',
      active: C.accent,
      verify: C.amber,
      achieved: C.green,
      blocked: C.red,
      dropped: '#7d8794',
      idle: '#9fb0c6',
      succeeded: C.green,
      failed: C.red,
      abandoned: '#7d8794',
      draft: C.amber,
      done: C.green,
    }
    const STAGE_ORDER = ['planned', 'active', 'verify', 'achieved', 'blocked', 'dropped']
    const STAGE_LABEL = { planned: 'Planned', active: 'Active', verify: 'Verify', achieved: 'Achieved', blocked: 'Blocked', dropped: 'Dropped' }
    const KIND_GLYPH = { task: 'task', check: 'check', human: 'human' }

    function Pill(text, color, key) {
      return h('span', { key, style: { display: 'inline-block', padding: '1px 7px', borderRadius: 99, fontSize: 10.5, fontWeight: 600, color, border: `1px solid ${color}55`, background: `${color}18`, whiteSpace: 'nowrap' } }, text)
    }

    function condText(cond) {
      if (!cond || typeof cond !== 'object') return '?'
      if (cond.kind === 'check') return `check step ${cond.stepId}`
      if (cond.kind === 'predicate') return `predicate: ${cond.text ?? ''}`
      if (cond.kind === 'human') return `human: ${cond.text ?? ''}`
      return String(cond.kind ?? '?')
    }

    // Wipe focus highlight: find focused step by id inside the focused flow.
    function isFocusedStep(focused, goalId, flowId, stepId) {
      return focused && focused.goalId === goalId && focused.flowId === flowId && focused.stepId === stepId
    }

    function FlowSteps(props) {
      const { goal, flow, doc, focused, runAction, busy } = props
      const items = Array.isArray(flow.items) ? flow.items : []
      const releases = Array.isArray(flow.releases) ? flow.releases : []
      function renderList(list, keyPrefix) {
        return list.map((item, index) => {
          const key = keyPrefix + '/' + (item.id ?? index)
          if (item.type === 'loop') {
            return h('div', { key, style: S.loopBox },
              h('div', { style: S.loopTitle }, `⟳ loop ${item.id ?? ''} — ${item.title ?? ''}${item.maxIterations ? ` · max ${item.maxIterations} it.` : ''}`),
              h('div', { style: S.chain }, renderList(Array.isArray(item.items) ? item.items : [], key)),
              h('div', { style: { marginTop: 5 } },
                (Array.isArray(item.until) ? item.until : []).map((cond, ci) => {
                  const confirmed = doc.run && doc.run.confirmations && doc.run.confirmations[`until:${goal.id}:${flow.id}:${item.id}:${ci}`] === true
                  const canConfirm = cond.kind === 'human' && runAction && doc.run.status === 'active' && doc.run.focus && doc.run.focus.flowId === flow.id
                  return h('div', { key: 'u' + ci, style: S.condRow },
                    h('span', { style: { color: confirmed ? C.green : C.purple, fontSize: 11, marginTop: 1 } }, confirmed ? '✓' : 'until'),
                    h('span', { style: { flex: 1, fontSize: 11, color: '#d5cdf7' } }, condText(cond)),
                    canConfirm && !confirmed
                      ? h('button', { style: S.btnSmall, disabled: busy, onClick: () => runAction(() => props.api.confirm(props.sessionId, { scope: 'until', goalId: goal.id, flowId: flow.id, loopId: item.id, index: ci })) }, 'Confirm')
                      : null)
                })),
            )
          }
          const focusedHere = isFocusedStep(focused, goal.id, flow.id, item.id)
          const released = releases.includes(item.id)
          return h('div', { key, style: Object.assign({}, S.chip, focusedHere ? S.chipFocus : null), title: [item.instruction, item.acceptance ? 'Acceptance: ' + item.acceptance : ''].filter(Boolean).join('\n') },
            h('span', { style: { color: focusedHere ? C.accent : C.muted, fontSize: 11, width: 12, flex: '0 0 auto' } }, focusedHere ? '▶' : '·'),
            h('span', { style: { flex: 1 } }, item.title ?? item.id ?? '?'),
            item.kind === 'human' && released ? h('span', { style: { color: C.green, fontSize: 11 } }, '✓ confirmed') : null,
            h('span', { style: S.stepKind }, KIND_GLYPH[item.kind] ?? item.kind ?? 'step'),
            item.kind === 'human' && focusedHere && !released && !busy && runAction
              ? h('button', { style: S.btnSmall, onClick: () => runAction(() => props.api.release(props.sessionId, { goalId: goal.id, flowId: flow.id, stepId: item.id })) }, 'Confirm done')
              : null)
        })
      }
      return h('div', { style: S.chain }, renderList(items, goal.id + '/' + flow.id))
    }

    function FlowBlock(props) {
      const { flow, goal, doc, focused } = props
      const iterations = flow.iterations && typeof flow.iterations === 'object' ? Object.values(flow.iterations).reduce((a, b) => a + (Number(b) || 0), 0) : 0
      return h('div', { style: S.flow },
        h('div', { style: S.flowHead },
          h('span', { style: S.flowTitle }, flow.title || flow.id),
          Pill(flow.status, STAGE_COLORS[flow.status] || C.muted, 'st'),
          iterations > 0 ? h('span', { style: S.tiny }, `⟳ ${iterations} iter`) : null,
          flow.failure ? h('span', { style: { fontSize: 11, color: C.red, flexBasis: '100%' } }, 'failed: ' + (typeof flow.failure === 'string' ? flow.failure : JSON.stringify(flow.failure))) : null),
        h(FlowSteps, { goal, flow, doc, focused, runAction: props.runAction, busy: props.busy, api: props.api, sessionId: props.sessionId }))
    }

    function GoalCard(props) {
      const { goal, doc, focused, runAction, busy } = props
      const accept = Array.isArray(goal.accept) ? goal.accept : []
      const confirmations = (doc.run && doc.run.confirmations) || {}
      return h('div', { style: S.goal, key: goal.id },
        h('div', { style: S.goalId }, goal.id + (goal.parent ? ' ↗ ' + goal.parent : '')),
        h('div', { style: S.goalTitle }, goal.title),
        goal.intent ? h('div', { style: { color: C.muted, fontSize: 12, lineHeight: 1.45, margin: '3px 0 5px' } }, goal.intent) : null,
        goal.blockReason ? h('div', { style: { color: C.red, fontSize: 12 } }, 'Blocked: ' + goal.blockReason) : null,
        goal.dropReason && goal.stage === 'dropped' ? h('div', { style: { color: C.muted, fontSize: 12 } }, goal.dropReason) : null,
        accept.length > 0
          ? h('div', { style: { margin: '4px 0 2px' } },
              h('div', { style: Object.assign({}, S.tiny, { marginBottom: 3 }) }, 'Acceptance'),
              accept.map((cond, i) => {
                const confirmed = confirmations[`accept:${goal.id}:${i}`] === true
                const isHuman = cond && cond.kind === 'human'
                const canConfirm = isHuman && !confirmed && runAction && (doc.run.status === 'active' || doc.run.status === 'done' ? doc.run.status === 'active' : false)
                return h('div', { key: 'a' + i, style: S.condRow },
                  h('span', { style: { color: confirmed ? C.green : C.muted, fontSize: 11, marginTop: 1 } }, confirmed ? '✓' : isHuman ? '☺' : '·'),
                  h('span', { style: { flex: 1, fontSize: 12, color: isHuman && !confirmed ? '#ffe3a3' : C.text } }, condText(cond)),
                  canConfirm ? h('button', { style: S.btnSmall, disabled: busy, onClick: () => runAction(() => props.api.confirm(props.sessionId, { scope: 'accept', goalId: goal.id, index: i })) }, 'Confirm') : null)
              }))
          : null,
        (Array.isArray(goal.flows) ? goal.flows : []).map((flow) =>
          h(FlowBlock, { key: flow.id, flow, goal, doc, focused, runAction, busy, api: props.api, sessionId: props.sessionId })))
    }

    // ------------------------------------------------------------------ board
    function GoalBoard(props) {
      const { api, sessionId } = props
      const [doc, setDoc] = useState(null)
      const [plans, setPlans] = useState([])
      const [selected, setSelected] = useState(null)
      const [error, setError] = useState('')
      const [note, setNote] = useState('')
      const [busy, setBusy] = useState(false)
      const [loading, setLoading] = useState(true)
      const docRef = useRef(null)
      const selectedRef = useRef(null)
      selectedRef.current = selected

      const loadPlan = useCallback(async (id, silent) => {
        try {
          const res = await api.load(sessionId, id)
          docRef.current = res.doc
          setDoc(res.doc)
          setError('')
        } catch (e) {
          if (!silent) setError(e.message || String(e))
        }
      }, [api, sessionId])

      const refreshList = useCallback(async (pickAttached) => {
        try {
          const res = await api.list(sessionId)
          const graphs = Array.isArray(res.graphs) ? res.graphs : []
          setPlans(graphs)
          let target = selectedRef.current
          if (pickAttached) {
            target = res.attached || (graphs[0] && graphs[0].id) || null
            setSelected(target)
          }
          if (target) await loadPlan(target, true)
          else { setDoc(null); docRef.current = null }
          setLoading(false)
        } catch (e) {
          setError(e.message || String(e))
          setLoading(false)
        }
      }, [api, sessionId, loadPlan])

      useEffect(() => {
        let alive = true
        refreshList(true)
        const timer = setInterval(async () => {
          if (!alive || !selectedRef.current) return
          try {
            const res = await api.state(sessionId, selectedRef.current)
            const current = docRef.current
            if (!current || res.revision !== current.revision) await loadPlan(selectedRef.current, true)
          } catch { /* transient */ }
        }, 2500)
        return () => { alive = false; clearInterval(timer) }
      }, [api, sessionId]) // eslint-disable-line

      const runAction = useCallback(async (fn) => {
        setBusy(true); setError(''); setNote('')
        try {
          const res = await fn()
          if (res && res.doc) { docRef.current = res.doc; setDoc(res.doc) }
          if (res && res.message) setNote(res.message)
        } catch (e) {
          setError(e.message || String(e))
        } finally { setBusy(false) }
      }, [])

      const onSelect = (event) => {
        const id = event.target.value
        setSelected(id)
        if (id) void loadPlan(id, false)
      }

      const header = h('div', { style: S.bar },
        h('span', { style: S.title }, 'Goal board'),
        doc ? h('span', { style: S.sub }, doc.title + '  ·  rev ' + doc.revision) : null,
        doc ? Pill('run: ' + doc.run.status, STAGE_COLORS[doc.run.status] || C.muted, 'run') : null,
        h('span', { style: S.grow }),
        plans.length > 0 ? h('select', { style: S.select, value: selected || '', onChange: onSelect, title: 'Switch plan' },
          plans.map((p) => h('option', { key: p.id, value: p.id }, p.title + ' (' + p.id + ')'))) : null,
        h('button', { style: S.btn, onClick: () => runAction(async () => { await refreshList(true); return {} }), disabled: busy, title: 'Reload' }, 'Refresh'),
        doc && doc.run.status === 'draft' ? h('button', { style: S.btnPrimary, disabled: busy, onClick: () => { if (window.confirm('Approve "' + doc.title + '"? The model will start executing the plan; it can be edited but not discarded afterwards.')) runAction(() => api.approve(sessionId, doc.id)) } }, 'Approve & start') : null,
        doc && doc.run.status === 'draft' ? h('button', { style: S.btnDanger, disabled: busy, onClick: () => { if (window.confirm('Discard this draft? Its goals are marked dropped.')) runAction(() => api.discard(sessionId, doc.id)) } }, 'Discard') : null,
        props.openView ? h('button', { style: S.btn, onClick: () => props.openView('chat', '') }, 'Back to chat') : null)

      if (loading) return h('div', { style: S.root }, header, h('div', { style: S.empty }, 'Loading…'))
      if (!doc) {
        return h('div', { style: S.root }, header,
          error ? h('div', { style: S.error }, error) : null,
          h('div', { style: S.empty },
            h('div', { style: { fontSize: 14, color: C.text, marginBottom: 6 } }, 'No plan yet'),
            'Describe the work in the chat and ask the model to plan it with the goal planner (plan_goal_submit).',
            h('br'), 'A draft appears here for you to approve — nothing runs before you press Approve.'))
      }

      const focused = doc.run && doc.run.focus ? { goalId: doc.run.focus.goalId, flowId: doc.run.focus.flowId, stepId: null } : null
      if (focused && doc.run.focus) {
        const g = doc.goals.find((x) => x.id === doc.run.focus.goalId)
        const f = g && g.flows.find((x) => x.id === doc.run.focus.flowId)
        // derive the current step id from the cursor path
        const walk = (items, cursor) => {
          if (!Array.isArray(items) || !Array.isArray(cursor) || cursor.length === 0) return null
          const [i, ...rest] = cursor
          const item = items[i]
          if (!item) return null
          if (rest.length === 0) return item.id
          if (item.type === 'loop') return walk(item.items, rest)
          return null
        }
        focused.stepId = f ? walk(f.items, f.cursor) : null
      }

      const goalsByStage = {}
      for (const g of doc.goals) { (goalsByStage[g.stage] = goalsByStage[g.stage] || []).push(g) }
      const activeStages = STAGE_ORDER.filter((s) => (goalsByStage[s] || []).length > 0)

      const focusGoal = focused ? doc.goals.find((x) => x.id === focused.goalId) : null
      const focusFlow = focusGoal ? focusGoal.flows.find((x) => x.id === focused.flowId) : null
      const findStep = (items, id) => {
        for (const it of items || []) {
          if (it.type === 'step' && it.id === id) return it
          if (it.type === 'loop') { const found = findStep(it.items, id); if (found) return found }
        }
        return null
      }
      const focusStep = focusFlow && focused && focused.stepId ? findStep(focusFlow.items, focused.stepId) : null

      return h('div', { style: S.root },
        header,
        error ? h('div', { style: S.error }, error) : null,
        note ? h('div', { style: S.note }, note) : null,
        doc.run.status === 'draft'
          ? h('div', { style: S.banner }, h('b', null, 'Draft — waiting for your approval. '), 'Nothing runs until you press ', h('b', null, 'Approve & start'), '. Read the goals and flows below first; the model can still edit the draft if you ask for changes.')
          : null,
        focusStep
          ? h('div', { style: S.banner },
              h('div', { style: { display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' } },
                h('span', { style: { color: C.accent, fontWeight: 650 } }, '▶ Current step'),
                h('span', { style: S.sub }, focusGoal.id + ' / ' + focusFlow.id + ' / ' + focusStep.id),
                h('span', { style: S.stepKind }, focusStep.kind)),
              h('div', { style: { fontWeight: 600, margin: '3px 0' } }, focusStep.title),
              focusStep.instruction ? h('div', { style: { color: C.muted, lineHeight: 1.5, whiteSpace: 'pre-wrap' } }, focusStep.instruction) : null,
              focusStep.acceptance ? h('div', { style: { color: C.green, lineHeight: 1.45, marginTop: 3, fontSize: 12 } }, 'Acceptance: ' + focusStep.acceptance) : null,
              focusStep.kind === 'human' ? h('div', { style: { marginTop: 6 } }, h('span', { style: { color: C.amber, fontSize: 12 } }, 'This step waits for you. When it is done, press “Confirm done” in the step list below.')) : null)
          : doc.run.status === 'active' && doc.run.focus === null
            ? h('div', { style: S.banner }, h('span', { style: S.sub }, 'Run active — no flow is focused yet. The model picks a flow with plan_goal_focus.'))
            : null,
        activeStages.length === 0
          ? h('div', { style: S.empty }, 'This plan has no goals.')
          : h('div', { style: S.columns },
              activeStages.map((stage) =>
                h('div', { key: stage, style: S.col },
                  h('div', { style: Object.assign({}, S.colHead, { color: STAGE_COLORS[stage] || C.text }) },
                    STAGE_LABEL[stage] || stage, h('span', { style: S.count }, '(' + goalsByStage[stage].length + ')')),
                  goalsByStage[stage].map((goal) =>
                    h(GoalCard, { key: goal.id, goal, doc, focused, runAction, busy, api, sessionId })))))
      )
    }

    // ---------------------------------------------------------------- module
    return {
      inject: ['slots', 'remote'],
      apply(ctx) {
        function lookup(key) {
          try {
            if (ctx && typeof ctx.get === 'function') { const found = ctx.get(key); if (found) return found }
          } catch { /* ignore */ }
          try { return ctx ? ctx[key] : undefined } catch { return undefined }
        }
        let mounted = null
        function mountRemote() {
          if (mounted) return mounted
          const remote = lookup('remote')
          if (!remote || typeof remote.$mount !== 'function') {
            mounted = Promise.reject(makeError('', 'the client api gateway is unavailable; the Goal board is offline'))
            mounted.catch(() => {})
            return mounted
          }
          mounted = Promise.resolve().then(() => remote.$mount(CONTRIBUTION)).then((disposer) => {
            if (typeof disposer === 'function' && typeof ctx.effect === 'function') {
              try { ctx.effect(() => disposer, 'plan-graph: remote contribution') } catch { /* ignore */ }
            }
            return disposer
          })
          mounted.catch(() => {})
          return mounted
        }
        function callRemote(method, payload) {
          return mountRemote().then(() => {
            const remote = lookup('remote.plangraph')
            if (!remote || typeof remote[method] !== 'function') throw makeError('', 'remote plangraph.' + method + ' is unavailable')
            return remote[method](payload && typeof payload === 'object' ? payload : {})
          }).then(unwrapResult)
        }
        function withSession(payload, sessionId) {
          const next = Object.assign({}, payload || {})
          if (typeof sessionId === 'string' && sessionId.length > 0) next.sessionId = sessionId
          return next
        }
        const api = {
          list: (sessionId) => callRemote('list', withSession({}, sessionId)),
          load: (sessionId, id) => callRemote('load', withSession(typeof id === 'string' && id ? { graphId: id } : {}, sessionId)),
          state: (sessionId, id) => callRemote('state', withSession(typeof id === 'string' && id ? { graphId: id } : {}, sessionId)),
          approve: (sessionId, id) => callRemote('approve', withSession({ graphId: id }, sessionId)),
          discard: (sessionId, id) => callRemote('discard', withSession({ graphId: id }, sessionId)),
          confirm: (sessionId, payload) => callRemote('confirm', withSession(payload, sessionId)),
          release: (sessionId, payload) => callRemote('release', withSession(payload, sessionId)),
        }

        function PlanView(props) {
          const openView = props && typeof props.openView === 'function' ? props.openView : null
          return h(GoalBoard, { sessionId: props && props.sessionId, api, openView })
        }

        const slots = lookup('slots')
        if (slots && typeof slots.inject === 'function' && typeof slots.register === 'function') {
          try {
            slots.inject(VIEW_SLOT, () => slots.register({
              name: VIEW_SLOT,
              id: VIEW_ID,
              order: VIEW_ORDER,
              label: () => 'Goal board',
            }, PlanView))
          } catch (error) {
            try { console.warn('plan-graph: cannot register the Goal board tab', error) } catch { /* ignore */ }
          }
        }
      },
    }
  },
})
