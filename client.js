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
    const LAUNCH_SLOT = 'conversation.input.right'
    const LAUNCH_ID = 'plan-graph.launch'
    const LAUNCH_ORDER = 40
    const COMMAND_NAME = 'graphy'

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

    // ------------------------------------------------------------------ i18n
    // Namespace for the Goal board strings. DSH ships en + zh as baselines;
    // the plugin adds zh-Hant as an optional language pack for Traditional.
    const LOCALE_NS = PACKAGE + '/board'
    const STRINGS = {
      en: {
        viewLabel: 'Goal flow',
        tabTitle: 'Goal flow',
        modeTitle: 'Graphy Planner',
        modeTurnOn: 'Turn on Graphy Planner for this session',
        modeTurnOff: 'Turn off Graphy Planner for this session',
        modeUnavailable: 'Graphy Planner could not switch: the command service is unavailable',
        summary: '{goals} goals · {flows} flows',
        confirm: 'Confirm',
        confirmDone: 'Confirm done',
        moreMenu: 'More actions',
        clickConfirm: 'Click to confirm',
        confirmed: '✓ confirmed',
        acceptance: 'Acceptance',
        acceptanceLine: 'Acceptance: {text}',
        switchPlan: 'Switch plan',
        reload: 'Reload',
        refresh: 'Refresh',
        approveStart: 'Approve & start',
        discard: 'Discard',
        backToChat: 'Back to chat',
        exportWorkflow: 'Export workflow',
        workflowDownloaded: 'Downloaded {name}.workflow.json — a portable dsh.workflow capsule for this plan.',
        goalTag: 'GOAL',
        stageTag: 'RESULT',
        childOf: '↳ {title}',
        exitWhen: 'exit when every condition holds',
        noAcceptance: 'No goal-level acceptance criterion — the flow result decides.',
        legendFlow: 'flow start',
        legendStep: 'step (task / check / human)',
        legendLoop: 'loop with until-conditions',
        legendDep: 'parent goal link',
        loading: 'Loading…',
        noPlan: 'No plan yet',
        noPlanHint: 'Describe the work in the chat and ask the model to plan it with the goal planner (plan_goal_submit).',
        noPlanHint2: 'A draft appears here for you to approve — nothing runs before you press Approve.',
        emptyGoals: 'This plan has no goals.',
        draftBannerOpen: 'Draft — waiting for your approval. ',
        draftBannerMid: 'Nothing runs until you press ',
        draftBannerClose: '. Read the goals and flows below first; the model can still edit the draft if you ask for changes.',
        currentStep: '▶ Current step',
        runActiveNoFocus: 'Run active — no flow is focused yet. The model picks a flow with plan_goal_focus.',
        humanStepWaiting: 'This step waits for you. When it is done, click its card to confirm.',
        until: 'until',
        loopTitle: '⟳ loop {id} — {title}',
        loopMax: ' · max {n} it.',
        loopIterations: '⟳ {n} iter',
        failed: 'failed: {message}',
        blocked: 'Blocked: {reason}',
        condCheck: 'check step {stepId}',
        condPredicate: 'predicate: {text}',
        condHuman: 'human: {text}',
        rev: 'rev {revision}',
        runLabel: 'run: {status}',
        approveConfirm: 'Approve "{title}"? The model will start executing the plan; it can be edited but not discarded afterwards.',
        discardConfirm: 'Discard this draft? Its goals are marked dropped.',
        kindTask: 'task',
        kindCheck: 'check',
        kindHuman: 'human',
        kindStep: 'step',
        status_planned: 'Planned',
        status_active: 'Active',
        status_verify: 'Verify',
        status_achieved: 'Achieved',
        status_blocked: 'Blocked',
        status_dropped: 'Dropped',
        status_idle: 'Idle',
        status_draft: 'Draft',
        status_succeeded: 'Succeeded',
        status_failed: 'Failed',
        status_abandoned: 'Abandoned',
        status_done: 'Done',
      },
      zh: {
        viewLabel: '目标流程',
        tabTitle: '目标流程',
        modeTitle: 'Graphy Planner',
        modeTurnOn: '为此会话开启 Graphy Planner',
        modeTurnOff: '为此会话关闭 Graphy Planner',
        modeUnavailable: 'Graphy Planner 无法切换：命令服务不可用',
        summary: '{goals} 个目标 · {flows} 条流程',
        confirm: '确认',
        confirmDone: '确认完成',
        moreMenu: '更多操作',
        clickConfirm: '点击确认',
        confirmed: '✓ 已确认',
        acceptance: '验收标准',
        acceptanceLine: '验收标准：{text}',
        switchPlan: '切换计划',
        reload: '重新加载',
        refresh: '刷新',
        approveStart: '批准并开始',
        discard: '丢弃',
        backToChat: '返回对话',
        exportWorkflow: '导出工作流',
        workflowDownloaded: '已下载 {name}.workflow.json——这是该计划的可移植 dsh.workflow 胶囊。',
        goalTag: '目标',
        stageTag: '结果',
        childOf: '↳ {title}',
        exitWhen: '所有条件成立时退出',
        noAcceptance: '未设置目标级验收标准——由流程结果决定。',
        legendFlow: '流程起点',
        legendStep: '步骤（任务 / 检查 / 人工）',
        legendLoop: '带退出条件的循环',
        legendDep: '父目标连线',
        loading: '加载中…',
        noPlan: '还没有计划',
        noPlanHint: '在对话中描述你要做的事，并让模型用目标规划器规划（plan_goal_submit）。',
        noPlanHint2: '草稿会显示在这里等你批准——在你点击“批准”之前不会运行任何东西。',
        emptyGoals: '这个计划没有任何目标。',
        draftBannerOpen: '草稿 — 等待你的批准。',
        draftBannerMid: '在你点击 ',
        draftBannerClose: ' 之前不会运行。请先阅读下面的目标和流程；如果你要求修改，模型仍可编辑草稿。',
        currentStep: '▶ 当前步骤',
        runActiveNoFocus: '运行已开始——还没有聚焦的流程。模型会用 plan_goal_focus 选择一个流程。',
        humanStepWaiting: '这一步在等你。完成后，点击这个步骤卡片即可确认。',
        until: '直到',
        loopTitle: '⟳ 循环 {id} — {title}',
        loopMax: ' · 最多 {n} 次',
        loopIterations: '⟳ {n} 次迭代',
        failed: '失败：{message}',
        blocked: '已阻塞：{reason}',
        condCheck: '检查步骤 {stepId}',
        condPredicate: '断言：{text}',
        condHuman: '人工确认：{text}',
        rev: '修订 {revision}',
        runLabel: '运行：{status}',
        approveConfirm: '批准“{title}”？模型将开始执行这个计划；之后仍可编辑，但不能再丢弃。',
        discardConfirm: '丢弃这份草稿？它的目标会被标记为已丢弃。',
        kindTask: '任务',
        kindCheck: '检查',
        kindHuman: '人工',
        kindStep: '步骤',
        status_planned: '计划中',
        status_active: '进行中',
        status_verify: '验证',
        status_achieved: '已达成',
        status_blocked: '已阻塞',
        status_dropped: '已丢弃',
        status_idle: '空闲',
        status_draft: '草稿',
        status_succeeded: '已成功',
        status_failed: '已失败',
        status_abandoned: '已放弃',
        status_done: '已完成',
      },
      'zh-Hant': {
        viewLabel: '目標流程',
        tabTitle: '目標流程',
        modeTitle: 'Graphy Planner',
        modeTurnOn: '為此工作階段開啟 Graphy Planner',
        modeTurnOff: '為此工作階段關閉 Graphy Planner',
        modeUnavailable: 'Graphy Planner 無法切換：命令服務不可用',
        summary: '{goals} 個目標 · {flows} 條流程',
        confirm: '確認',
        confirmDone: '確認完成',
        moreMenu: '更多操作',
        clickConfirm: '點擊確認',
        confirmed: '✓ 已確認',
        acceptance: '驗收標準',
        acceptanceLine: '驗收標準：{text}',
        switchPlan: '切換計畫',
        reload: '重新載入',
        refresh: '重新整理',
        approveStart: '核准並開始',
        discard: '捨棄',
        backToChat: '返回對話',
        exportWorkflow: '匯出工作流程',
        workflowDownloaded: '已下載 {name}.workflow.json——這是此計畫的可攜式 dsh.workflow 膠囊。',
        goalTag: '目標',
        stageTag: '結果',
        childOf: '↳ {title}',
        exitWhen: '所有條件成立時退出',
        noAcceptance: '未設定目標級驗收標準——由流程結果決定。',
        legendFlow: '流程起點',
        legendStep: '步驟（任務 / 檢查 / 人工）',
        legendLoop: '帶退出條件的循環',
        legendDep: '父目標連線',
        loading: '載入中…',
        noPlan: '尚未有計畫',
        noPlanHint: '在對話中描述你要做的事，並讓模型用目標規劃器規劃（plan_goal_submit）。',
        noPlanHint2: '草稿會顯示在這裡等你核准——在你點擊「核准」之前不會執行任何東西。',
        emptyGoals: '這個計畫沒有任何目標。',
        draftBannerOpen: '草稿 — 等待你的核准。',
        draftBannerMid: '在你點擊 ',
        draftBannerClose: ' 之前不會執行。請先閱讀下面的目標與流程；如果你要求修改，模型仍可編輯草稿。',
        currentStep: '▶ 目前步驟',
        runActiveNoFocus: '執行已開始——尚未聚焦任何流程。模型會用 plan_goal_focus 選擇一個流程。',
        humanStepWaiting: '這一步在等你。完成後，點擊這個步驟卡片即可確認。',
        until: '直到',
        loopTitle: '⟳ 迴圈 {id} — {title}',
        loopMax: ' · 最多 {n} 次',
        loopIterations: '⟳ {n} 次迭代',
        failed: '失敗：{message}',
        blocked: '已阻塞：{reason}',
        condCheck: '檢查步驟 {stepId}',
        condPredicate: '斷言：{text}',
        condHuman: '人工確認：{text}',
        rev: '修訂 {revision}',
        runLabel: '執行：{status}',
        approveConfirm: '核准「{title}」？模型將開始執行這個計畫；之後仍可編輯，但不能再捨棄。',
        discardConfirm: '捨棄這份草稿？它的目標會被標記為已捨棄。',
        kindTask: '任務',
        kindCheck: '檢查',
        kindHuman: '人工',
        kindStep: '步驟',
        status_planned: '計畫中',
        status_active: '進行中',
        status_verify: '驗證',
        status_achieved: '已達成',
        status_blocked: '已阻塞',
        status_dropped: '已捨棄',
        status_idle: '閒置',
        status_draft: '草稿',
        status_succeeded: '已成功',
        status_failed: '已失敗',
        status_abandoned: '已放棄',
        status_done: '已完成',
      },
    }
    let translate = null
    function interpolate(template, vars) {
      const text = template == null ? '' : String(template)
      if (!vars) return text
      return text.replace(/\{(\w+)\}/g, (whole, key) => (vars[key] === undefined || vars[key] === null ? whole : String(vars[key])))
    }
    function tr(key, vars) {
      let text
      try {
        if (translate) text = translate(key, vars)
      } catch { text = undefined }
      if (text === undefined || text === null || text === key) text = STRINGS.en[key] !== undefined ? STRINGS.en[key] : key
      return interpolate(text, vars)
    }
    function statusLabel(status) {
      const key = 'status_' + status
      const label = tr(key)
      return label === key ? String(status == null ? '?' : status) : label
    }
    function kindLabel(kind) {
      if (kind === 'task') return tr('kindTask')
      if (kind === 'check') return tr('kindCheck')
      if (kind === 'human') return tr('kindHuman')
      return kind ? String(kind) : tr('kindStep')
    }

    // ------------------------------------------------------------------ styles
    const V = {
      bg: 'var(--dsw-alias-bg-base)',
      panel: 'var(--dsw-alias-bg-layer-1)',
      layer3: 'var(--dsw-alias-bg-layer-3)',
      card: 'var(--dsw-alias-card-fill)',
      border: 'var(--dsw-alias-border-l2)',
      borderSoft: 'var(--dsw-alias-border-l1)',
      text: 'var(--dsw-alias-label-primary)',
      secondary: 'var(--dsw-alias-label-secondary)',
      muted: 'var(--dsw-alias-label-tertiary)',
      dim: 'var(--dsw-alias-label-caption)',
      accent: 'var(--dsw-alias-state-business-primary)',
      green: 'var(--dsw-alias-state-success-primary)',
      amber: 'var(--dsw-alias-state-warn-primary)',
      red: 'var(--dsw-alias-state-error-primary)',
      purple: 'var(--dsw-alias-state-done-primary)',
      buttonFill: 'var(--dsw-alias-button-primary-fill)',
      buttonText: 'var(--dsw-alias-label-primary-foreground)',
      grid: 'color-mix(in srgb, var(--dsw-alias-label-tertiary) 16%, transparent)',
      rLg: 'var(--dsw-radius-lg)',
      rMd: 'var(--dsw-radius-md)',
      rSm: 'var(--dsw-radius-sm)',
    }
    const C = V
    const MONO = 'var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)'
    function tint(color, pct, base) {
      return 'color-mix(in srgb, ' + color + ' ' + pct + '%, ' + (base || 'transparent') + ')'
    }
    const S = {
      root: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: V.bg, color: V.text, fontSize: 13, boxSizing: 'border-box', fontFamily: 'inherit' },
      bar: { display: 'flex', alignItems: 'center', gap: 8, padding: '9px 14px', borderBottom: '1px solid ' + V.borderSoft, flexWrap: 'wrap', flex: '0 0 auto', background: V.bg },
      title: { fontSize: 14, fontWeight: 600, letterSpacing: 0.1, color: V.text },
      sub: { color: V.muted, fontSize: 12 },
      grow: { flex: 1 },
      btn: { background: 'transparent', color: V.secondary, border: 'none', borderRadius: V.rSm, padding: '4px 8px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' },
      btnPrimary: { background: V.buttonFill, color: V.buttonText, border: 'none', borderRadius: V.rSm, padding: '5px 12px', fontSize: 12, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' },
      select: { background: 'transparent', color: V.secondary, border: '1px solid ' + V.borderSoft, borderRadius: V.rMd, padding: '3px 8px', fontSize: 12, maxWidth: 260, cursor: 'pointer', fontFamily: 'inherit' },
      menu: { position: 'relative', flex: '0 0 auto' },
      menuBtn: { background: 'transparent', border: 'none', width: 28, height: 28, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 999, color: V.secondary, fontSize: 17, lineHeight: '16px', cursor: 'pointer', userSelect: 'none', fontFamily: 'inherit' },
      menuList: { position: 'absolute', right: 0, top: 'calc(100% + 4px)', minWidth: 168, padding: 4, background: V.layer3, border: '1px solid ' + V.border, borderRadius: V.rMd, boxShadow: '0 8px 24px rgba(0,0,0,0.16)', zIndex: 100, display: 'flex', flexDirection: 'column', gap: 2 },
      menuItem: { padding: '6px 10px', background: 'transparent', border: 'none', borderRadius: V.rSm, color: V.text, textAlign: 'left', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' },
      error: { margin: '8px 14px 0', padding: '8px 10px', background: tint(V.red, 10, V.bg), border: '1px solid ' + tint(V.red, 28), borderRadius: V.rMd, color: V.text, whiteSpace: 'pre-wrap', flex: '0 0 auto', fontSize: 12 },
      note: { margin: '8px 14px 0', padding: '6px 10px', background: tint(V.green, 10, V.bg), border: '1px solid ' + tint(V.green, 28), borderRadius: V.rMd, color: V.text, flex: '0 0 auto', fontSize: 12 },
      banner: { margin: '10px 14px 0', padding: '10px 12px', borderRadius: V.rMd, border: '1px solid ' + V.borderSoft, background: V.card, flex: '0 0 auto', lineHeight: 1.5 },
      empty: { padding: 30, textAlign: 'center', color: V.muted, lineHeight: 1.7 },
      stepKind: { fontSize: 10, color: V.muted, border: '1px solid ' + V.borderSoft, borderRadius: 6, padding: '0 5px', fontFamily: MONO },
      // flowchart shell
      canvas: {
        position: 'relative', flex: '1 1 auto', minHeight: 220, overflow: 'auto', background: V.bg,
      },
      chart: { position: 'relative', flex: '0 0 auto' },
      mono: { fontFamily: MONO, fontSize: 10.5, color: V.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
      legendBar: { display: 'flex', alignItems: 'center', gap: 14, padding: '6px 16px', background: V.bg, borderBottom: '1px solid ' + V.borderSoft, color: V.muted, fontSize: 10.5, flex: '0 0 auto', overflow: 'hidden', whiteSpace: 'nowrap' },
      legendItem: { display: 'inline-flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' },
      legendLine: { display: 'inline-block', width: 20, height: 2, borderRadius: 2 },
      legendDiamond: { display: 'inline-block', width: 10, height: 10, borderRadius: 3, border: '1px dashed ' + V.purple, boxSizing: 'border-box' },
      legendDep: { display: 'inline-block', width: 20, height: 0, borderTop: '2px solid ' + V.muted },
      // goal node
      goal: {
        position: 'absolute', zIndex: 12, background: V.card, border: '1px solid ' + V.border, borderLeft: '3px solid ' + V.accent,
        borderRadius: V.rMd, padding: '10px 14px', boxSizing: 'border-box', boxShadow: '0 1px 2px rgba(0,0,0,0.06)', overflow: 'hidden',
      },
      goalKicker: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
      goalTag: { fontFamily: MONO, fontSize: 9.5, letterSpacing: 1.1, color: V.dim, textTransform: 'uppercase' },
      goalTitle: { fontSize: 14, fontWeight: 600, lineHeight: 1.4, margin: '5px 0 5px', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' },
      goalMeta: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2, minWidth: 0 },
      // flow origin
      origin: {
        position: 'absolute', zIndex: 12, display: 'flex', alignItems: 'center', gap: 8,
        borderRadius: 999, padding: '0 12px', boxSizing: 'border-box', border: '1px solid ' + V.border, background: V.card,
        color: V.text, overflow: 'hidden',
      },
      flowDot: { width: 7, height: 7, borderRadius: 99, flex: '0 0 auto' },
      flowName: { fontSize: 12, fontWeight: 600, lineHeight: 1.25, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      flowSub: { fontSize: 10, lineHeight: 1.3, color: V.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      // step node
      step: {
        position: 'absolute', zIndex: 14, background: V.card, border: '1px solid ' + V.border, borderRadius: V.rMd,
        padding: '7px 11px 6px', boxSizing: 'border-box', overflow: 'hidden', boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
      },
      stepFocus: { background: tint(V.accent, 10, V.bg), border: '1px solid ' + tint(V.accent, 55), boxShadow: '0 0 0 1px ' + tint(V.accent, 22) },
      stepDone: { background: tint(V.green, 8, V.bg), borderColor: tint(V.green, 32) },
      stepFailed: { background: tint(V.red, 8, V.bg), borderColor: tint(V.red, 32) },
      stepAction: { cursor: 'pointer' },
      stepRow: { display: 'flex', alignItems: 'center', gap: 5, height: 14, overflow: 'hidden' },
      stepKindLabel: { fontSize: 9.5, fontWeight: 650, letterSpacing: 0.4, textTransform: 'uppercase', whiteSpace: 'nowrap' },
      stepTitle: { fontSize: 12.5, fontWeight: 600, lineHeight: 1.3, margin: '2px 0 1px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
      stepId: { fontFamily: MONO, fontSize: 10, color: V.dim, lineHeight: 1.25, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
      stepHint: { marginLeft: 'auto', fontFamily: MONO, fontSize: 9.5, color: V.accent, whiteSpace: 'nowrap', flex: '0 0 auto' },
      // loop region
      loopBox: { position: 'absolute', boxSizing: 'border-box', border: '1px dashed ' + tint(V.purple, 55), borderRadius: V.rMd, background: tint(V.purple, 5, V.bg), pointerEvents: 'auto' },
      loopHead: { position: 'absolute', left: 12, right: 12, top: 8, display: 'flex', alignItems: 'baseline', gap: 6, overflow: 'hidden', lineHeight: 1.3 },
      loopTitle: { fontSize: 11.5, fontWeight: 650, color: V.purple, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: '0 1 auto', minWidth: 0 },
      loopMax: { fontSize: 10.5, color: V.muted, whiteSpace: 'nowrap', flex: '0 0 auto' },
      untilRow: { display: 'flex', alignItems: 'center', gap: 6, height: 22, overflow: 'hidden' },
      untilAction: { cursor: 'pointer' },
      untilText: { flex: 1, fontSize: 10.5, lineHeight: 1.3, color: V.secondary, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
      rowHint: { fontFamily: MONO, fontSize: 9.5, color: V.muted, flex: '0 0 auto' },
      // acceptance gate
      gate: {
        position: 'absolute', zIndex: 12, background: V.card, border: '1px solid ' + V.border, borderRadius: V.rMd,
        padding: '8px 12px', boxSizing: 'border-box', overflow: 'hidden',
      },
      gateHead: { fontSize: 9.5, letterSpacing: 0.8, textTransform: 'uppercase', color: V.muted, height: 18, lineHeight: '18px', marginBottom: 6, fontWeight: 650 },
      gateRow: { display: 'flex', alignItems: 'center', gap: 6, height: 22, overflow: 'hidden' },
      gateRowAction: { cursor: 'pointer', borderRadius: 6 },
      gateText: { flex: 1, fontSize: 11.5, lineHeight: 1.35, color: V.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
      gateEmpty: { fontSize: 11, height: 22, lineHeight: '22px', color: V.dim, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
      gateBtn: { background: 'transparent', color: V.accent, border: 'none', borderRadius: V.rSm, padding: '0 4px', fontSize: 10, lineHeight: '16px', cursor: 'pointer', fontFamily: 'inherit', flex: '0 0 auto' },
    }

    const STAGE_COLORS = {
      planned: V.muted,
      active: V.accent,
      verify: V.amber,
      achieved: V.green,
      blocked: V.red,
      dropped: V.dim,
      idle: V.muted,
      succeeded: V.green,
      failed: V.red,
      abandoned: V.dim,
      draft: V.amber,
      done: V.green,
    }
    const KIND_COLORS = { task: V.accent, check: V.amber, human: V.purple }
    const FLOW_EDGE = { active: V.accent, succeeded: V.green, failed: V.red, abandoned: V.dim, idle: V.border, draft: V.amber }

    function Pill(text, color, key, extra) {
      return h('span', { key, style: Object.assign({ display: 'inline-block', padding: '1px 7px', borderRadius: 999, fontSize: 10.5, fontWeight: 500, color, border: '1px solid ' + tint(color, 28), background: tint(color, 12), whiteSpace: 'nowrap' }, extra || null) }, text)
    }


    function condText(cond) {
      if (!cond || typeof cond !== 'object') return '?'
      if (cond.kind === 'check') return tr('condCheck', { stepId: cond.ref !== undefined ? cond.ref : cond.stepId })
      if (cond.kind === 'predicate') return tr('condPredicate', { text: cond.text ?? '' })
      if (cond.kind === 'human') return tr('condHuman', { text: cond.text ?? '' })
      return String(cond.kind ?? '?')
    }

    // Wipe focus highlight: find focused step by id inside the focused flow.
    function isFocusedStep(focused, goalId, flowId, stepId) {
      return focused && focused.goalId === goalId && focused.flowId === flowId && focused.stepId === stepId
    }

    function checkPassed(goal, ref) {
      if (!goal || ref === undefined || ref === null) return false
      const flows = Array.isArray(goal.flows) ? goal.flows : []
      for (const flow of flows) {
        const result = flow && flow.results && flow.results[ref]
        if (result && result.outcome === 'pass') return true
      }
      return false
    }

    function flowIterations(flow) {
      if (!flow || !flow.iterations || typeof flow.iterations !== 'object') return 0
      return Object.values(flow.iterations).reduce((a, b) => a + (Number(b) || 0), 0)
    }

    // ------------------------------------------------------------- flow layout
    // Every node is laid out once in logical pixels; the SVG edge layer and
    // absolutely-positioned HTML nodes share the same coordinates.
    const L = {
      padX: 16, padY: 24, padRight: 16, goalW: 220, goalH: 112,
      originW: 116, originH: 38, stepW: 180, stepH: 60,
      gateW: 184, gap: 14, merge: 16, laneGap: 16, rowGap: 28,
      loopPad: 14, loopHead: 30, loopBodyGap: 24, loopTail: 8, untilRow: 22,
      loopRoute: 12, loopSide: 7, loopEntry: 18,
      // Goals are positioned by dependency depth: prerequisite goals sit in
      // left columns and the goal they support sits to the right. Each column
      // keeps the gate -> goal pair together. The gap after a gate doubles as
      // the vertical lane where dependency arrows turn into the goal's left edge.
      goalColumnGap: 36, goalColumnSpacing: 8,
      depLaneInset: 16, depLaneStep: 7, depLaneClear: 4,
      depCorner: 8, depAnchorInset: 10, depAnchorGap: 12,
    }

    function gateHeight(goal) {
      const rows = Math.max(1, (Array.isArray(goal.accept) ? goal.accept : []).length)
      return 40 + rows * 22
    }

    function shiftY(geo, dy) {
      if (!dy) return geo
      for (const box of geo.boxes || []) {
        box.y += dy; box.cy += dy
        if (box.footerTop !== undefined) box.footerTop += dy
      }
      for (const node of geo.nodes || []) { node.y += dy; node.cy += dy }
      for (const edge of geo.edges || []) { edge.from[1] += dy; edge.to[1] += dy }
      return geo
    }

    function layoutLoop(loop, x, centerY, depth) {
      const items = Array.isArray(loop.items) ? loop.items : []
      const until = Array.isArray(loop.until) ? loop.until : []
      const inner = layoutList(items, x + L.loopPad, 0, depth + 1)
      const innerH = inner.height || 0
      const footerH = until.length > 0 ? L.untilRow * until.length : 0
      const h = L.loopHead + innerH + L.loopBodyGap + footerH + L.loopTail
      const w = Math.max(224, (inner.width || 0) + L.loopPad * 2)
      const y = centerY - h / 2
      const shift = y + L.loopHead + innerH / 2
      shiftY(inner, shift)
      const box = {
        type: 'loop', item: loop, depth, x, y, w, h, cy: centerY,
        until, footerH, footerTop: y + L.loopHead + innerH + L.loopBodyGap,
      }
      const routed = []
      if (inner.first && inner.last) {
        const first = inner.first, last = inner.last
        routed.push({
          kind: 'loopback',
          from: [last.x + last.w / 2, last.y + last.h],
          to: [first.x, first.y + first.h - L.loopEntry],
          routeX: first.x - L.loopSide,
          routeY: y + L.loopHead + innerH + L.loopRoute,
        })
      }
      return { boxes: [box].concat(inner.boxes), nodes: inner.nodes, edges: inner.edges.concat(routed), first: box, last: box, width: w, height: h }
    }

    function layoutList(items, startX, centerY, depth) {
      const boxes = [], nodes = [], edges = []
      let cursorX = startX
      let maxH = 0
      let prev = null
      let first = null
      let last = null
      const list = Array.isArray(items) ? items : []
      list.forEach((item, index) => {
        let geo
        if (item && item.type === 'loop') {
          geo = layoutLoop(item, cursorX, centerY, depth)
        } else {
          const node = { type: 'step', item, index, x: cursorX, y: centerY - L.stepH / 2, w: L.stepW, h: L.stepH, cy: centerY }
          nodes.push(node)
          geo = { boxes: [], nodes: [], edges: [], first: node, last: node, width: L.stepW, height: L.stepH }
        }
        for (const box of geo.boxes || []) boxes.push(box)
        for (const n of geo.nodes || []) nodes.push(n)
        for (const e of geo.edges || []) edges.push(e)
        if (prev && geo.first) {
          edges.push({ kind: 'seq', from: [prev.x + prev.w, prev.cy], to: [geo.first.x, geo.first.cy] })
        }
        if (!first && geo.first) first = geo.first
        if (geo.last) { prev = geo.last; last = geo.last }
        maxH = Math.max(maxH, geo.height || 0)
        cursorX += (geo.width || 0) + L.gap
      })
      return { boxes, nodes, edges, first, last, width: list.length > 0 ? Math.max(0, cursorX - startX - L.gap) : 0, height: maxH }
    }

    function layoutFlow(doc) {
      const goals = Array.isArray(doc.goals) ? doc.goals : []
      const boxes = [], nodes = [], edges = []
      let top = L.padY
      const originX = L.padX
      const chainX = originX + L.originW + L.gap
      const plans = []
      for (const goal of goals) {
        const flows = Array.isArray(goal.flows) ? goal.flows : []
        const gH = gateHeight(goal)
        const sized = flows.map((flow) => {
          const geo = layoutList(flow.items, chainX, 0, 1)
          return { flow, height: geo.height || 0, end: geo.last ? geo.last.x + geo.last.w : chainX }
        })
        const maxEnd = sized.reduce((m, x) => Math.max(m, x.end), chainX)
        const laneHs = sized.map((x) => Math.max(L.originH, x.height))
        const lanesTotal = laneHs.reduce((a, b) => a + b, 0) + Math.max(0, flows.length - 1) * L.laneGap
        const clusterH = Math.max(gH, L.goalH, lanesTotal, L.originH)
        plans.push({ goal, flows, sized, gH, laneHs, lanesTotal, clusterH, top, centerY: top + clusterH / 2, maxEnd })
        top += clusterH + L.rowGap
      }
      const byId = {}
      for (const plan of plans) byId[plan.goal.id] = plan

      // A goal's depth is the longest chain of goals that depend on it. Parents
      // therefore land in a column to the right of all their prerequisites.
      const rankMemo = new Map()
      const rankOf = (plan, seen) => {
        if (rankMemo.has(plan.goal.id)) return rankMemo.get(plan.goal.id)
        if (seen.has(plan.goal.id)) return 0
        seen.add(plan.goal.id)
        let rank = 0
        for (const child of plans) {
          if (child.goal.parent === plan.goal.id) rank = Math.max(rank, rankOf(child, seen) + 1)
        }
        seen.delete(plan.goal.id)
        rankMemo.set(plan.goal.id, rank)
        return rank
      }
      let maxRank = 0
      for (const plan of plans) {
        plan.rank = rankOf(plan, new Set())
        maxRank = Math.max(maxRank, plan.rank)
      }

      // Each column keeps its chains, its acceptance gate, and its goal in one
      // unit. A column is pushed right only as far as its own chain width and
      // the previous column's goal require.
      const colEnd = new Array(maxRank + 1).fill(chainX)
      for (const plan of plans) colEnd[plan.rank] = Math.max(colEnd[plan.rank], plan.maxEnd)
      const gateCols = []
      const goalCols = []
      let rightEdge = null
      for (let rank = 0; rank <= maxRank; rank++) {
        let gx = colEnd[rank] + L.merge
        if (rightEdge !== null) gx = Math.max(gx, rightEdge + L.goalColumnSpacing)
        gateCols[rank] = gx
        goalCols[rank] = gx + L.gateW + L.goalColumnGap
        rightEdge = goalCols[rank] + L.goalW
      }
      for (const plan of plans) {
        plan.gateX = gateCols[plan.rank]
        plan.goalX = goalCols[plan.rank]
      }

      // Parent links follow flowchart connector rules: each leaves its
      // prerequisite at the midpoint of the right edge, runs horizontally to
      // its own vertical lane in the parent's gate -> goal gutter, turns with
      // rounded elbows, and enters the parent's left edge horizontally.
      // Sibling goals get separate evenly spaced entry anchors and nested
      // lanes so the paths never share a stroke.
      const groupByParent = new Map()
      for (const child of plans) {
        if (!child.goal.parent) continue
        const parent = byId[child.goal.parent]
        if (!parent) continue
        let group = groupByParent.get(parent.goal.id)
        if (!group) {
          group = { parent, links: [] }
          groupByParent.set(parent.goal.id, group)
        }
        group.links.push({ child, fromY: child.centerY })
      }
      const deps = Array.from(groupByParent.values())
      const laneSpan = L.goalColumnGap - L.depLaneInset - L.depLaneClear
      const anchorSpan = L.goalH - L.depAnchorInset - (L.goalH / 2 + 8)
      for (const group of deps) {
        group.links.sort((a, b) => a.fromY - b.fromY || a.child.goal.id.localeCompare(b.child.goal.id))
        const count = group.links.length
        const step = count > 1 ? Math.min(L.depAnchorGap, anchorSpan / (count - 1)) : 0
        const laneStep = count > 1 ? Math.min(L.depLaneStep, laneSpan / (count - 1)) : 0
        const baseY = group.parent.centerY + L.goalH / 2 - L.depAnchorInset
        group.links.forEach((link, index) => {
          // Keep sibling entry anchors in the same top-to-bottom order as
          // their source goals, so paths never cross each other.
          link.targetY = baseY - (count - 1 - index) * step
        })
        // Lanes are allocated left to right. A path that travels upward
        // (its source is below the parent) takes the leftmost remaining
        // lane, in source order. A path that travels downward takes the
        // rightmost remaining lane, so the two families nest without
        // crossing. With one direction only, the topmost source ends up
        // nearest the parent when moving down and furthest when moving up.
        const movingUp = group.links.filter((link) => link.fromY >= link.targetY)
        const movingDown = group.links.filter((link) => link.fromY < link.targetY).reverse()
        const laneOrder = movingUp.concat(movingDown)
        laneOrder.forEach((link, laneIndex) => {
          link.laneX = group.parent.goalX - L.depLaneInset - (count - 1 - laneIndex) * laneStep
        })
      }

      for (const plan of plans) {
        const { goal, flows, sized, gH, laneHs, lanesTotal, clusterH, top: rowTop, centerY, gateX, goalX } = plan
        let laneTop = rowTop + (clusterH - lanesTotal) / 2
        const inletLo = centerY - gH / 2 + 14
        const inletHi = centerY + gH / 2 - 14
        let rawInlets = []
        let inletProbe = laneTop
        for (let index = 0; index < sized.length; index++) {
          rawInlets.push(inletProbe + laneHs[index] / 2)
          inletProbe += laneHs[index] + L.laneGap
        }
        let inlets = rawInlets.map((y) => Math.max(inletLo, Math.min(inletHi, y)))
        const inletSpaced = inlets.every((y, index) => index === 0 || y - inlets[index - 1] >= 12)
        if (sized.length === 1) inlets = [centerY]
        else if (!inletSpaced) inlets = rawInlets.map((_, index) => inletLo + (inletHi - inletLo) * (index + 1) / (sized.length + 1))
        sized.forEach((sizedFlow, index) => {
          const flow = sizedFlow.flow
          const laneH = laneHs[index]
          const cy = laneTop + laneH / 2
          const color = FLOW_EDGE[flow.status] || FLOW_EDGE.idle
          const placed = layoutList(flow.items, chainX, cy, 1)
          const activeFlow = flow.status === 'active' || flow.status === 'draft' || flow.status === 'failed'
          for (const e of placed.edges) { e.color = e.kind === 'loopback' ? V.purple : color; e.goalId = goal.id; e.flowId = flow.id }
          for (const b of placed.boxes) { b.goalId = goal.id; b.flowId = flow.id; boxes.push(b) }
          for (const n of placed.nodes) { n.goalId = goal.id; n.flowId = flow.id; nodes.push(n) }
          for (const e of placed.edges) edges.push(e)
          const origin = { type: 'flow', flow, goal, x: originX, y: cy - L.originH / 2, w: L.originW, h: L.originH, cy }
          nodes.push(origin)
          if (placed.first) edges.push({ kind: 'flow', from: [originX + L.originW, cy], to: [placed.first.x, placed.first.cy], color })
          const lastEnd = placed.last ? placed.last.x + placed.last.w : originX + L.originW
          edges.push({ kind: 'gate', from: [lastEnd, cy], to: [gateX, inlets[index]], color, flowId: flow.id, goalId: goal.id, active: activeFlow })
          laneTop += laneH + L.laneGap
        })
        const gate = { type: 'gate', goal, x: gateX, y: centerY - gH / 2, w: L.gateW, h: gH, cy: centerY }
        const head = { type: 'goal', goal, x: goalX, y: centerY - L.goalH / 2, w: L.goalW, h: L.goalH, cy: centerY }
        nodes.push(gate, head)
        edges.push({ kind: 'stage', from: [gateX + L.gateW, centerY], to: [goalX, centerY], color: STAGE_COLORS[goal.stage] || V.muted, active: goal.stage === 'active' })
      }
      for (const group of deps) {
        for (const link of group.links) {
          edges.push({
            kind: 'dep',
            from: [link.child.goalX + L.goalW, link.fromY], to: [group.parent.goalX, link.targetY],
            laneX: link.laneX, corner: L.depCorner,
            color: STAGE_COLORS[link.child.goal.stage] || V.muted,
            fromGoalId: link.child.goal.id, toGoalId: group.parent.goal.id,
          })
        }
      }
      const width = goals.length > 0 ? rightEdge + L.padRight : 0
      const height = goals.length > 0 ? Math.max(top - L.rowGap + L.padY, 160) : 160
      return { width, height, boxes, nodes, edges }
    }

    function edgePath(edge) {
      const x1 = edge.from[0], y1 = edge.from[1], x2 = edge.to[0], y2 = edge.to[1]
      if (edge.kind === 'dep') {
        const laneX = edge.laneX, dy = y2 - y1
        if (Math.abs(dy) < 0.5) return `M ${x1} ${y1} L ${x2} ${y2}`
        const r = Math.min(edge.corner || 8, Math.abs(dy) / 2)
        const side = dy > 0 ? 1 : -1
        let d = `M ${x1} ${y1} L ${laneX - r} ${y1} Q ${laneX} ${y1} ${laneX} ${y1 + side * r}`
        const stopY = y2 - side * r
        if (Math.abs(stopY - (y1 + side * r)) > 0.5) d += ` L ${laneX} ${stopY}`
        return d + ` Q ${laneX} ${y2} ${laneX + r} ${y2} L ${x2} ${y2}`
      }
      if (edge.kind === 'loopback') {
        const rx = edge.routeX, ry = edge.routeY
        return `M ${x1} ${y1} L ${x1} ${ry} L ${rx} ${ry} L ${rx} ${y2} L ${x2} ${y2}`
      }
      if (edge.kind === 'flow' || edge.kind === 'gate') {
        if (Math.abs(y2 - y1) < 0.5) return `M ${x1} ${y1} L ${x2} ${y2}`
        const bend = Math.max(8, Math.min(72, Math.abs(x2 - x1) * 0.45))
        return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`
      }
      return `M ${x1} ${y1} L ${x2} ${y2}`
    }

    function arrowPoints(x, y, direction) {
      if (direction === 'left') return `${x},${y} ${x + 8},${y - 4.2} ${x + 8},${y + 4.2}`
      return `${x},${y} ${x - 8},${y - 4.2} ${x - 8},${y + 4.2}`
    }

    // ------------------------------------------------------------ flow render
    function FlowLegend() {
      return h('div', { style: { display: 'flex', alignItems: 'center', gap: 14 } },
        h('span', { style: S.legendItem }, h('span', { style: { ...S.legendLine, background: V.accent } }), tr('legendFlow')),
        h('span', { style: S.legendItem }, h('span', { style: { ...S.legendLine, background: V.border } }), tr('legendStep')),
        h('span', { style: S.legendItem }, h('span', { style: { color: V.purple, fontSize: 13, lineHeight: '13px' } }, '↻'), tr('legendLoop')),
        h('span', { style: S.legendItem }, h('span', { style: S.legendDep }), tr('legendDep')))
    }

    function confirmKey(fire) {
      return (event) => {
        if (event && (event.key === 'Enter' || event.key === ' ')) {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          fire()
        }
      }
    }

    function GoalNode(props) {
      const { goal, style, parentTitle } = props
      const color = STAGE_COLORS[goal.stage] || V.muted
      const reason = goal.stage === 'blocked' ? goal.blockReason : goal.stage === 'dropped' ? goal.dropReason : ''
      return h('div', { 'data-goal-node': goal.id, style: Object.assign({}, S.goal, style, { borderLeftColor: color }), title: [goal.title, goal.intent, reason].filter(Boolean).join('\n') },
        h('div', { style: S.goalKicker },
          h('span', { style: S.goalTag }, tr('goalTag')),
          Pill(statusLabel(goal.stage), color, 'stage')),
        h('div', { style: S.goalTitle }, goal.title),
        h('div', { style: S.goalMeta },
          h('span', { style: S.mono }, goal.id),
          goal.parent
            ? h('span', { style: { ...S.mono, color: V.secondary }, title: parentTitle || goal.parent }, tr('childOf', { title: parentTitle || goal.parent }))
            : null))
    }

    function FlowOriginNode(props) {
      const { flow, style, focused } = props
      const color = STAGE_COLORS[flow.status] || V.muted
      const total = flowIterations(flow)
      const focusedFlow = focused && focused.flowId === flow.id
      return h('div', { style: Object.assign({}, S.origin, style, { borderColor: tint(color, 45), background: tint(color, 10, V.card), boxShadow: focusedFlow ? '0 0 0 1px ' + tint(V.accent, 40) : undefined }), title: (flow.title || flow.id) + ' · ' + statusLabel(flow.status) },
        h('span', { style: Object.assign({}, S.flowDot, { background: color }) }),
        h('div', { style: { minWidth: 0, flex: 1 } },
          h('div', { style: S.flowName }, flow.title || flow.id),
          h('div', { style: Object.assign({}, S.flowSub, { color: focusedFlow ? V.accent : V.muted }) }, statusLabel(flow.status) + (total > 0 ? ' · ' + tr('loopIterations', { n: total }) : ''))))
    }

    function StepNode(props) {
      const { item, goal, flow, style, focused, runAction, busy, api, sessionId } = props
      const result = flow && flow.results && item && item.id !== undefined ? flow.results[item.id] : null
      const outcome = result && result.outcome
      const focusedHere = isFocusedStep(focused, goal.id, flow.id, item.id)
      const releases = Array.isArray(flow.releases) ? flow.releases : []
      const released = releases.includes(item.id)
      const kindColor = KIND_COLORS[item.kind] || V.muted
      const stateStyle = focusedHere ? S.stepFocus : outcome === 'pass' ? S.stepDone : outcome === 'fail' ? S.stepFailed : null
      const title = [item.title, item.instruction, item.acceptance ? tr('acceptanceLine', { text: item.acceptance }) : '', item.note].filter(Boolean).join('\n')
      const mark = focusedHere ? '▶' : outcome === 'pass' ? '✓' : outcome === 'fail' ? '✗' : item.kind === 'human' && released ? '✓' : ''
      const actionable = item.kind === 'human' && focusedHere && !released && !busy && !!runAction
      const fire = () => { if (actionable) runAction(() => api.release(sessionId, { goalId: goal.id, flowId: flow.id, stepId: item.id })) }
      const nodeProps = {
        style: Object.assign({}, S.step, style, stateStyle || null, actionable ? S.stepAction : null),
        title: actionable ? title + '\n' + tr('clickConfirm') : title,
      }
      if (actionable) {
        nodeProps.role = 'button'
        nodeProps.tabIndex = 0
        nodeProps['aria-label'] = item.title + ' — ' + tr('confirmDone')
        nodeProps.onClick = fire
        nodeProps.onKeyDown = confirmKey(fire)
      }
      return h('div', nodeProps,
        h('div', { style: S.stepRow },
          h('span', { style: { color: focusedHere ? V.accent : kindColor, fontSize: 9, width: 10, flex: '0 0 auto' } }, focusedHere ? '▶' : '●'),
          h('span', { style: Object.assign({}, S.stepKindLabel, { color: kindColor }) }, kindLabel(item.kind)),
          h('span', { style: { flex: 1 } }),
          mark && !(item.kind === 'human' && focusedHere && !released) ? h('span', { style: { color: focusedHere ? V.accent : outcome === 'fail' ? V.red : V.green, fontSize: 11, fontWeight: 650, flex: '0 0 auto' } }, mark === '✓' ? tr('confirmed') : mark) : null,
          actionable ? h('span', { style: S.stepHint, title: tr('clickConfirm') }, tr('confirm')) : null),
        h('div', { style: S.stepTitle }, item.title ?? item.id ?? '?'),
        h('div', { style: S.stepId }, item.id ?? ''))
    }

    function LoopBox(props) {
      const { box, goal, flow, style, doc, runAction, busy, api, sessionId } = props
      const loop = box.item
      const until = Array.isArray(loop.until) ? loop.until : []
      const run = doc.run || {}
      const focusFlowId = run.focus && run.focus.flowId
      return h('div', { style: Object.assign({}, S.loopBox, style, { zIndex: 2 + (box.depth || 1) }), title: tr('loopTitle', { id: loop.id ?? '', title: loop.title ?? '' }) },
        h('div', { style: S.loopHead },
          h('span', { style: { color: V.purple, fontWeight: 700, fontSize: 12 } }, '↻'),
          h('span', { style: S.loopTitle }, loop.title ?? loop.id ?? tr('legendLoop')),
          loop.maxIterations ? h('span', { style: S.loopMax }, tr('loopMax', { n: loop.maxIterations })) : null),
        until.length > 0 ? h('div', { style: { position: 'absolute', left: 12, right: 12, top: box.footerTop - box.y } },
          until.map((cond, ci) => {
            const key = `until:${goal.id}:${flow.id}:${loop.id}:${ci}`
            const confirmed = (run.confirmations || {})[key] === true
            const checked = cond.kind === 'check' && checkPassed(goal, cond.ref)
            const canConfirm = cond.kind === 'human' && !!runAction && run.status === 'active' && focusFlowId === flow.id
            const ok = confirmed || checked
            const actionable = canConfirm && !confirmed && !busy
            const fire = () => { if (actionable) runAction(() => api.confirm(sessionId, { scope: 'until', goalId: goal.id, flowId: flow.id, loopId: loop.id, index: ci })) }
            const row = { key: 'u' + ci, style: Object.assign({}, S.untilRow, actionable ? S.untilAction : null), title: actionable ? tr('clickConfirm') : (cond.text || '') }
            if (actionable) {
              row.role = 'button'
              row.tabIndex = 0
              row.onClick = fire
              row.onKeyDown = confirmKey(fire)
            }
            return h('div', row,
              h('span', { style: { color: ok ? V.green : V.purple, fontSize: 11, width: 10, flex: '0 0 auto' } }, cond.kind === 'predicate' ? '◇' : ok ? '✓' : '○'),
              h('span', { style: S.untilText }, condText(cond)),
              actionable ? h('span', { style: S.rowHint }, tr('confirm')) : null)
          })) : null)
    }

    function GateNode(props) {
      const { goal, style, doc, runAction, busy, api, sessionId } = props
      const accept = Array.isArray(goal.accept) ? goal.accept : []
      const run = doc.run || {}
      const confirmations = run.confirmations || {}
      return h('div', { style: Object.assign({}, S.gate, style) },
        h('div', { style: S.gateHead }, tr('acceptance')),
        accept.length === 0
          ? h('div', { style: S.gateEmpty, title: tr('noAcceptance') }, tr('noAcceptance'))
          : accept.map((cond, i) => {
              const confirmed = cond.kind === 'human' && confirmations[`accept:${goal.id}:${i}`] === true
              const checked = cond.kind === 'check' && checkPassed(goal, cond.ref)
              const ok = confirmed || checked
              const canConfirm = cond.kind === 'human' && !!runAction && run.status === 'active' && !confirmed
              const actionable = canConfirm && !busy
              const fire = () => { if (actionable) runAction(() => api.confirm(sessionId, { scope: 'accept', goalId: goal.id, index: i })) }
              const row = { key: 'a' + i, style: Object.assign({}, S.gateRow, actionable ? S.gateRowAction : null), title: actionable ? tr('clickConfirm') : (cond.text || '') }
              if (actionable) {
                row.role = 'button'
                row.tabIndex = 0
                row.onClick = fire
                row.onKeyDown = confirmKey(fire)
              }
              return h('div', row,
                h('span', { style: { color: ok ? V.green : cond.kind === 'human' ? V.purple : V.amber, fontSize: 11, width: 10, flex: '0 0 auto' } }, cond.kind === 'predicate' ? '◇' : ok ? '✓' : '○'),
                h('span', { style: S.gateText, title: cond.text || '' }, condText(cond)),
                actionable ? h('span', { style: S.rowHint }, tr('confirm')) : null)
            }))
    }

    function FlowView(props) {
      const { doc, focused, runAction, busy, api, sessionId } = props
      const layout = layoutFlow(doc)
      const pos = (n) => ({ left: n.x, top: n.y, width: n.w, height: n.h })
      const flowByKey = {}
      const goalsById = {}
      for (const g of doc.goals) {
        goalsById[g.id] = g
        for (const f of g.flows || []) flowByKey[g.id + '/' + f.id] = { goal: g, flow: f }
      }
      return h('div', { style: { display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 } },
        h('div', { style: S.legendBar }, h(FlowLegend)),
        h('div', { style: S.canvas, role: 'group', 'aria-label': tr('tabTitle') },
          h('div', { style: Object.assign({}, S.chart, { width: layout.width, height: layout.height }), 'data-flowchart': '1' },
            layout.boxes.map((box, index) => {
              const pair = flowByKey[box.goalId + '/' + box.flowId] || {}
              if (!pair.goal || !pair.flow) return null
              return h(LoopBox, { key: 'loop' + index, box, goal: pair.goal, flow: pair.flow, style: pos(box), doc, runAction, busy, api, sessionId })
            }),
            h('svg', {
              width: layout.width, height: layout.height, viewBox: `0 0 ${layout.width} ${layout.height}`,
              style: { position: 'absolute', left: 0, top: 0, zIndex: 6, pointerEvents: 'none', overflow: 'visible' },
              'aria-hidden': 'true',
            }, layout.edges.map((edge, index) => h('g', { key: 'e' + index },
              h('path', {
                d: edgePath(edge), fill: 'none', stroke: edge.color || V.border,
                strokeWidth: edge.kind === 'gate' && edge.active ? 2 : edge.kind === 'stage' || edge.kind === 'dep' ? 1.8 : 1.5,
                strokeLinecap: 'round', strokeLinejoin: 'round',
                opacity: edge.kind === 'dep' ? 0.9 : 0.95,
              }),
              h('polygon', { points: arrowPoints(edge.to[0], edge.to[1], 'right'), fill: edge.color || V.border })))),
            layout.nodes.map((node, index) => {
              if (node.type === 'goal') {
                const parent = node.goal.parent ? goalsById[node.goal.parent] : null
                return h(GoalNode, { key: 'goal' + index, goal: node.goal, style: Object.assign({}, pos(node), { zIndex: 12 }), parentTitle: parent ? parent.title : null })
              }
              if (node.type !== 'flow') return null
              return h(FlowOriginNode, { key: 'flow' + index, flow: node.flow, style: Object.assign({}, pos(node), { zIndex: 12 }), focused })
            }),
            layout.nodes.map((node, index) => {
              if (node.type === 'step') {
                const pair = flowByKey[node.goalId + '/' + node.flowId] || {}
                if (!pair.goal || !pair.flow) return null
                return h(StepNode, { key: 'step' + index, item: node.item, goal: pair.goal, flow: pair.flow, style: Object.assign({}, pos(node), { zIndex: 14 }), focused, runAction, busy, api, sessionId })
              }
              if (node.type === 'gate') {
                return h(GateNode, { key: 'gate' + index, goal: node.goal, style: Object.assign({}, pos(node), { zIndex: 12 }), doc, runAction, busy, api, sessionId })
              }
              return null
            }))))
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
      const [workflow, setWorkflow] = useState(null)
      const docRef = useRef(null)
      const selectedRef = useRef(null)
      selectedRef.current = selected

      const loadPlan = useCallback(async (id, silent) => {
        try {
          const res = await api.load(sessionId, id)
          docRef.current = res.doc
          setDoc(res.doc)
          setWorkflow(res.workflow || null)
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
          else { setDoc(null); docRef.current = null; setWorkflow(null) }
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

      const [menuOpen, setMenuOpen] = useState(false)
      const menu = [
        h('button', { key: 'reload', style: S.menuItem, disabled: busy, onClick: () => { setMenuOpen(false); runAction(async () => { await refreshList(true); return {} }) } }, tr('reload')),
      ]
      if (doc && workflow) menu.push(h('button', { key: 'export', style: S.menuItem, disabled: busy, onClick: () => { setMenuOpen(false); downloadWorkflow() } }, tr('exportWorkflow')))
      if (doc && doc.run.status === 'draft') menu.push(h('button', { key: 'discard', style: Object.assign({}, S.menuItem, { color: V.red }), disabled: busy, onClick: () => { setMenuOpen(false); if (window.confirm(tr('discardConfirm'))) runAction(() => api.discard(sessionId, doc.id)) } }, tr('discard')))
      if (props.openView) menu.push(h('button', { key: 'chat', style: S.menuItem, onClick: () => { setMenuOpen(false); props.openView('chat', '') } }, tr('backToChat')))

      const header = h('div', { style: S.bar },
        h('span', { style: S.title }, tr('tabTitle')),
        doc ? h('span', { style: S.sub }, doc.title + '  ·  ' + tr('rev', { revision: doc.revision })) : null,
        doc ? h('span', { style: S.sub }, tr('summary', { goals: Array.isArray(doc.goals) ? doc.goals.length : 0, flows: (Array.isArray(doc.goals) ? doc.goals : []).reduce((n, g) => n + (Array.isArray(g.flows) ? g.flows.length : 0), 0) })) : null,
        doc ? Pill(tr('runLabel', { status: statusLabel(doc.run.status) }), STAGE_COLORS[doc.run.status] || V.muted, 'run') : null,
        h('span', { style: S.grow }),
        plans.length > 0 ? h('select', { style: S.select, value: selected || '', onChange: onSelect, title: tr('switchPlan') },
          plans.map((p) => h('option', { key: p.id, value: p.id }, p.title + ' (' + p.id + ')'))) : null,
        doc && doc.run.status === 'draft' ? h('button', { style: S.btnPrimary, disabled: busy, onClick: () => { if (window.confirm(tr('approveConfirm', { title: doc.title }))) runAction(() => api.approve(sessionId, doc.id)) } }, tr('approveStart')) : null,
        h('div', { style: S.menu },
          h('button', { style: S.menuBtn, onClick: () => setMenuOpen((v) => !v), title: tr('moreMenu'), 'aria-haspopup': 'menu', 'aria-expanded': menuOpen ? 'true' : 'false' }, '⋯'),
          menuOpen ? h('div', { style: S.menuList, role: 'menu' }, menu) : null))

      if (loading) return h('div', { style: S.root }, header, h('div', { style: S.empty }, tr('loading')))
      if (!doc) {
        return h('div', { style: S.root }, header,
          error ? h('div', { style: S.error }, error) : null,
          h('div', { style: S.empty },
            h('div', { style: { fontSize: 14, color: C.text, marginBottom: 6 } }, tr('noPlan')),
            tr('noPlanHint'),
            h('br'), tr('noPlanHint2')))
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

      function downloadWorkflow() {
        if (!workflow) return
        try {
          const blob = new Blob([JSON.stringify(workflow, null, 2)], { type: 'application/json' })
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = (workflow.name || 'graphy-plan') + '.workflow.json'
          document.body.appendChild(a)
          a.click()
          a.remove()
          setTimeout(() => URL.revokeObjectURL(url), 4000)
          setNote(tr('workflowDownloaded', { name: workflow.name || 'graphy-plan' }))
        } catch (e) {
          setError(e.message || String(e))
        }
      }

      return h('div', { style: S.root, 'data-ready': '1' },
        header,
        error ? h('div', { style: S.error }, error) : null,
        note ? h('div', { style: S.note }, note) : null,
        doc.run.status === 'draft'
          ? h('div', { style: S.banner }, h('b', null, tr('draftBannerOpen')), tr('draftBannerMid'), h('b', null, tr('approveStart')), tr('draftBannerClose'))
          : null,
        focusStep
          ? h('div', { style: S.banner },
              h('div', { style: { display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' } },
                h('span', { style: { color: C.accent, fontWeight: 650 } }, tr('currentStep')),
                h('span', { style: S.sub }, focusGoal.id + ' / ' + focusFlow.id + ' / ' + focusStep.id),
                h('span', { style: S.stepKind }, focusStep.kind)),
              h('div', { style: { fontWeight: 600, margin: '3px 0' } }, focusStep.title),
              focusStep.instruction ? h('div', { style: { color: C.muted, lineHeight: 1.5, whiteSpace: 'pre-wrap' } }, focusStep.instruction) : null,
              focusStep.acceptance ? h('div', { style: { color: C.green, lineHeight: 1.45, marginTop: 3, fontSize: 12 } }, tr('acceptanceLine', { text: focusStep.acceptance })) : null,
              focusStep.kind === 'human' ? h('div', { style: { marginTop: 6 } }, h('span', { style: { color: C.amber, fontSize: 12 } }, tr('humanStepWaiting'))) : null)
          : doc.run.status === 'active' && doc.run.focus === null
            ? h('div', { style: S.banner }, h('span', { style: S.sub }, tr('runActiveNoFocus')))
            : null,
        (Array.isArray(doc.goals) ? doc.goals.length : 0) === 0
          ? h('div', { style: S.empty }, tr('emptyGoals'))
          : h(FlowView, { doc, focused, runAction, busy, api, sessionId }))
    }

    // ---------------------------------------------------------------- module
    return {
      inject: ['slots', 'locale', 'remote'],
      apply(ctx) {
        function lookup(key) {
          try {
            if (ctx && typeof ctx.get === 'function') { const found = ctx.get(key); if (found) return found }
          } catch { /* ignore */ }
          try { return ctx ? ctx[key] : undefined } catch { return undefined }
        }
        translate = null
        const locale = lookup('locale')
        if (locale) {
          try {
            const removeLanguage = locale.addLanguage({ id: 'zh-Hant', label: '繁體中文', fallback: 'zh' })
            if (typeof removeLanguage === 'function' && typeof ctx.effect === 'function') ctx.effect(() => removeLanguage, 'plan-graph: zh-Hant language')
          } catch { /* already registered, or the locale service is read-only */ }
          try {
            const bound = locale.bind(LOCALE_NS)
            if (typeof bound === 'function') translate = bound
            let removeStrings
            try {
              removeStrings = locale.register(LOCALE_NS, STRINGS)
            } catch {
              // If the service refuses the optional zh-Hant dictionary, keep
              // the two required baselines working.
              removeStrings = locale.register(LOCALE_NS, { en: STRINGS.en, zh: STRINGS.zh })
            }
            if (typeof removeStrings === 'function' && typeof ctx.effect === 'function') ctx.effect(() => removeStrings, 'plan-graph: board strings')
          } catch { translate = null }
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

        // -------- the planner switch, beside the model selector --------
        // Arming is a command, not a remote panel method: `/graphy` and
        // `/graphy off` go through the same command service a person types
        // into, and the host's session projection paints this button.
        function commandService() {
          try {
            const gateway = lookup('remote')
            const nested = gateway && gateway.commands
            if (nested && typeof nested.execute === 'function') return nested
          } catch { /* namespace is not a property on every gateway */ }
          try {
            const direct = lookup('remote.commands')
            if (direct && typeof direct.execute === 'function') return direct
          } catch { /* namespace not mounted */ }
          return null
        }

        let flipping = false
        function toggleMode(armed, sessionId) {
          const id = typeof sessionId === 'string' ? sessionId : ''
          if (!id || flipping) return Promise.resolve(false)
          const commands = commandService()
          if (!commands) {
            try { console.warn('plan-graph: ' + tr('modeUnavailable')) } catch { /* ignore */ }
            return Promise.resolve(false)
          }
          flipping = true
          const line = armed ? '/' + COMMAND_NAME + ' off' : '/' + COMMAND_NAME
          return Promise.resolve()
            .then(() => commands.execute(id, line, []))
            .then((result) => {
              if (result && typeof result === 'object' && result.ok === false) {
                const failure = result.error && typeof result.error === 'object' ? result.error : {}
                try { console.warn('plan-graph: could not switch the planner', failure.message || failure.code) } catch { /* ignore */ }
                return false
              }
              return true
            })
            .catch((error) => {
              try { console.warn('plan-graph: could not switch the planner', error) } catch { /* ignore */ }
              return false
            })
            .then((moved) => { flipping = false; return moved })
        }

        const LAUNCH_CSS = [
          '.pgl-wrap{display:contents}',
          '.pgl{display:inline-flex;align-items:center;justify-content:center;height:26px;padding:0 9px;gap:6px;border:1px solid var(--dsw-alias-border-l2);border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1;cursor:pointer;white-space:nowrap;font-family:inherit}',
          '.pgl:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
          '.pgl:active{background:var(--dsw-alias-interactive-bg-active)}',
          '.pgl:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
          '.pgl.is-armed{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 10%, transparent)}',
          '.pgl.is-armed:hover{background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 16%, transparent)}',
          '.pgl__mark{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-caption)}',
          '.pgl.is-armed .pgl__mark{background:var(--dsw-alias-state-success-primary)}',
          '.pgl:disabled{opacity:.6;cursor:default}',
        ].join('')

        function Launcher(props) {
          const project = props && typeof props.useProjection === 'function' ? props.useProjection('plangraph') : null
          const armed = !!(project && project.active === true)
          const [pending, setPending] = useState(false)
          const label = tr('modeTitle') + ' — ' + tr(armed ? 'modeTurnOff' : 'modeTurnOn')
          const flip = () => {
            if (pending || flipping) return
            setPending(true)
            Promise.resolve(toggleMode(armed, props && props.sessionId)).then((moved) => {
              try { setPending(false) } catch { /* component may be gone */ }
              if (!moved) { try { console.warn(tr('modeUnavailable')) } catch { /* ignore */ } }
            })
          }
          return h('span', { className: 'pgl-wrap' },
            h('style', { dangerouslySetInnerHTML: { __html: LAUNCH_CSS } }),
            h('button', {
              type: 'button',
              className: 'pgl' + (armed ? ' is-armed' : ''),
              'data-pg': 'launcher-switch',
              'data-armed': armed ? '1' : '0',
              title: label,
              'aria-label': label,
              'aria-pressed': armed ? 'true' : 'false',
              disabled: pending,
              onClick: flip,
            },
            h('span', { className: 'pgl__mark', 'aria-hidden': 'true' }),
            h('span', { className: 'pgl__text' }, tr('modeTitle'))))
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
              label: () => tr('viewLabel'),
            }, PlanView))
          } catch (error) {
            try { console.warn('plan-graph: cannot register the Goal board tab', error) } catch { /* ignore */ }
          }
          try {
            slots.inject(LAUNCH_SLOT, () => slots.register({
              name: LAUNCH_SLOT,
              id: LAUNCH_ID,
              order: LAUNCH_ORDER,
              locale: LOCALE_NS,
              label: () => tr('modeTitle'),
            }, Launcher))
          } catch (error) {
            try { console.warn('plan-graph: cannot register the planner switch', error) } catch { /* ignore */ }
          }
        }
      },
    }
  },
})
