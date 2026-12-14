/**
 * Graphy Planner — client dictionaries.
 *
 * A package-local lazy chunk (see `client.js`). It is loaded with
 * `require.async('./client.locale.js')`, so it registers itself the way the
 * client module loader requires: one `__ModuleLoader__.load` call carrying the
 * package id and the `chunk` file name. It is NOT a package entry — `client.js`
 * is the only entry — and it exports nothing but data and two pure helpers.
 *
 * Why the tables live here and not in `locale/*.json`: the browser bundle
 * cannot read `locale/*.json` (the loader serves one script per package), so
 * `locale/en.json` and `locale/zh.json` carry the same strings as metadata for
 * the plugin manager and as the file `scripts/check-locale.mjs` diffs against.
 * This file is the browser's copy and must stay key-for-key identical; the
 * three-way key-parity check in the verification harness enforces that.
 */

window.__ModuleLoader__.load({
  id: '@osman3n/dsh-plan-graph',
  chunk: 'client.locale.js',
  factory() {
    const PACKAGE = '@osman3n/dsh-plan-graph';
    const NS = '@osman3n/dsh-plan-graph.canvas';

    /** English is the source of truth; every other table mirrors its keys. */
    const EN = {
      'meta.title': 'Graphy Planner',
      'meta.description':
        'An editable plan graph the agent has to follow: a durable plan file, four plan tools, and a host that refuses a move the graph does not allow.',

      'mode.title': 'Graphy Planner',
      'mode.description':
        'The plan is one graph before the run, the progress board during it, and the record afterwards.',
      'mode.enforce': 'Enforce',
      'mode.armed': 'Active for this session',
      'mode.unarmed': 'Not active for this session',
      'mode.advisory': 'Advisory',
      'mode.enforceHint': 'A tool outside the allowlist is denied.',
      'mode.advisoryHint': 'Nothing is denied: a tool outside the allowlist is recorded instead.',
      'mode.on': 'Graphy Planner is on for this session.',
      'mode.off': 'Graphy Planner is off for this session.',
      'mode.offForced': 'Graphy Planner is off. The unfinished run was recorded as aborted.',
      'mode.offRunning':
        'Graphy Planner is off. The run is still at {node} and resumes there when you turn the mode back on.',


      'runStatus.review': 'In review',
      'runStatus.running': 'Running',
      'runStatus.blocked': 'Blocked',
      'runStatus.completed': 'Completed',
      'runStatus.failed': 'Failed',
      'runStatus.aborted': 'Aborted',

      'nodeState.pending': 'Pending',
      'nodeState.current': 'Current',
      'nodeState.done': 'Done',
      'nodeState.failed': 'Failed',
      'nodeState.skipped': 'Skipped',

      'nodeKind.task': 'Task',
      'nodeKind.check': 'Check',
      'nodeKind.decide': 'Decision',
      'nodeKind.delegate': 'Delegate',
      'nodeKind.human': 'Human gate',

      'edgeKind.always': 'Always',
      'edgeKind.success': 'On success',
      'edgeKind.failure': 'On failure',
      'edgeKind.predicate': 'If condition',
      'edgeKind.option': 'Option',

      'condition.host': 'Host check',
      'condition.judged': 'Judged by the model',
      'condition.checkedBy': 'Checked by',
      'condition.mustHold': 'What must be true',
      'condition.pathLabel': 'File path',
      'condition.filePresent': 'File exists',
      'condition.fileAbsent': 'File does not exist',

      'action.approve': 'Approve',
      'action.approveAnyway': 'Approve without it',
      'action.keepPlanning': 'Keep planning',
      'action.open': 'Open',
      'action.save': 'Save',
      'action.saving': 'Saving…',
      'action.approving': 'Approving…',
      'editor.waiting': 'Still waiting on the app for {seconds}s. Nothing has been saved; reload the page if this lasts.',
      'action.keeping': 'Keeping…',
      'action.undo': 'Undo',
      'action.autoLayout': 'Auto-layout',
      'action.addNode': 'Add step',
      'action.delete': 'Delete',
      'action.deleteStep': 'Delete step',
      'action.close': 'Close',
      'action.closePane': 'Close the step pane',
      'action.dismissNotice': 'Dismiss this notice',
      'action.done': 'Done',
      'action.goal': 'Edit goal',
      'action.retry': 'Try again',
      'action.releaseGate': 'Continue the run',
      'action.refresh': 'Refresh',
      'action.cancel': 'Cancel',
      'action.discardChanges': 'Discard changes and reload',
      'action.discardAndClose': 'Discard changes and close',
      'action.discardAndLeave': 'Discard changes and leave',
      'action.fitToView': 'Fit to view',
      'action.zoomIn': 'Zoom in',
      'action.zoomOut': 'Zoom out',
      'action.redo': 'Redo',
      'action.hideLegend': 'Hide the legend',
      'action.foldLegend': 'Hide the legend key',
      'action.unfoldLegend': 'Show the legend key',
      'action.showLegend': 'Show the legend',
      'action.moveLegend': 'Drag to move the legend',
      'action.more': 'More actions',
      'action.newPlan': 'New plan',
      'action.confirmDelete': 'Delete for good',
      'action.openPlanner': 'Plan graph',

      'card.nodeCount': '{count} steps',

      'editor.title': 'Plan graph',
      'editor.edgeInspector': 'Connection details',
      'editor.connectTo': 'Connect to another step',
      'editor.connectPick': 'Pick a step to connect to…',
      'editor.connections': 'Connections',
      'editor.comesFrom': 'Comes from',
      'editor.goesTo': 'Goes to',
      'editor.noConnections': 'Nothing is connected to this step yet.',
      'editor.allLinked': 'This step already points at every other step.',
      'action.connect': 'Connect',
      'editor.titleField': 'Title',
      'action.revert': "Revert",
      'action.submit': "Submit",
      'editor.unsaved': "Unsaved",
      'editor.paneDirty': 'Save the step you are editing first.',
      'editor.nowTitle': "Now",
      'editor.moreFields': "Step details",
      'editor.notSet': "Not set:",
      'editor.rightClickHint': "Right-click a step to change its kind.",
      'editor.editInstruction': "Edit this step",
      'editor.instructionPlaceholder': "Say what this step has to do, in a sentence or two.",
      'editor.toolsHint': "One tool per line. Empty leaves the step unrestricted.",
      'editor.noInstruction': "No instruction yet",
      'editor.acceptance': "Acceptance",
      'editor.kindField': 'Kind',
      'editor.edgeRule': 'How this wire is taken',
      'editor.tools': "Allowed tools",
      'editor.note': "Note",
      'editor.label': 'Label',
      'editor.revision': 'Revision {revision}',
      'editor.nodeCount': '{nodes} steps, {edges} connections',
      'editor.addHere': 'Add a step here',
      'editor.changeKind': 'Change this step',
      'editor.emptyGraph': 'This plan has no steps yet. Use Add step to start one.',
      'editor.newStep': 'New step',
      'editor.newStepInstruction': 'Describe what happens in this step.',
      'editor.untitledPlan': 'Untitled plan',
      'editor.emptySelection': 'Select a step to edit it.',
      'editor.clipped': 'Part of this plan is off screen',
      'editor.moreProblems': '{count} more not shown. Fix these first, then save or approve.',
      'editor.keyboard':
        'n adds a step, Enter opens the step pane, Delete removes the selected step or connection, Escape closes that pane while you are in it and leaves the editor otherwise, the arrow keys move between steps, l lays the graph out, + and - zoom, 0 fits the graph to the view, Ctrl+Z undoes, Ctrl+Shift+Z redoes and Ctrl+S saves.',
      'editor.edgeFailed': 'Failed connection',
    'editor.takenPath': 'Taken path',
      'editor.untakenPath': 'Not taken',
      'editor.outsideAllowlist': 'Used a tool this step does not allow',
      'editor.canvas': 'Plan graph canvas',
      'editor.canvasList': 'Plan steps and connections, {steps} steps, {edges} connections',
      'editor.stepName': '{kind} step \u201c{title}\u201d, {state}',
      'editor.edgeName': '{kind} connection from \u201c{from}\u201d to \u201c{to}\u201d',
      'editor.edgeNameLabel': '{kind} connection \u201c{label}\u201d from \u201c{from}\u201d to \u201c{to}\u201d',
      'editor.port': 'Link port',
      'editor.legend': 'Legend',
      'editor.edgeHint': "Drag from a step's link port to another step to connect them.",
      'editor.keysFoot': 'n add · Enter open · Del delete · L layout · + − zoom · 0 fit · Ctrl+Z undo',
      'editor.waitingOnYou': 'Waiting for you',
      'editor.dirty': 'Unsaved changes',

      'review.title': 'Review this plan',
      'review.pending': 'Waiting for your decision. The run has not started.',
      'review.pendingMid': 'Waiting for your decision. The run is holding at this step.',
      'review.noGoal': 'Say what this plan is for, then decide.',
      'review.feedbackLabel': 'What should change?',
      'review.noteRequired': 'Say what should change first.',
      'review.feedbackPlaceholder': 'One line is enough.',
      'review.noteUnsent': 'Approving leaves this sentence unsent. Keep planning is what sends it.',

      'card.submitted': 'Submitted a plan graph',
      'card.edited': 'Edited the plan graph',
      'card.advanced': 'Advanced the plan graph',
      'card.advancedTo': 'Moved to {node}',
      'card.gatedHeadline': 'Paused the plan graph',
      'card.gated': 'Waiting at the human gate: {node}',
      'card.blockedHeadline': 'Stopped the plan graph',
      'card.blocked': 'Blocked at {node}',

      'empty.noGraphs': 'No plans yet.',
      'empty.noGraphsBody': 'A plan is the steps an agent will take, in order. Turn Graphy on in the composer, or start one here.',
      'loading.graph': 'Loading the plan graph…',

      'error.PLAN_GRAPH_INVALID': 'The plan has {count} problem(s). Fix them, then save or approve it.',
      'error.PLAN_GRAPH_NOT_FOUND': 'That plan graph no longer exists on disk.',
      'error.PLAN_GRAPH_NO_START': 'No step is left without an incoming connection, or more than one is, so the run has nowhere to start.',
      'error.PLAN_GRAPH_NOT_RUNNING': 'No run is active on this graph.',
      'error.PLAN_GRAPH_STALE_REVISION': 'Revision {baseRevision} is no longer current; the graph is at revision {revision}. Reload to continue.',
      'error.PLAN_GRAPH_NO_ELIGIBLE_EDGE':
        'This step has no exit for that outcome. The run did not move.',
      'error.PLAN_GRAPH_CONDITION_FALSE': 'That condition is false, so the connection cannot be taken.',
      'error.PLAN_GRAPH_JUDGEMENT_REQUIRED':
        'This connection needs a judgement note of at least 20 characters.',
      'error.PLAN_GRAPH_AMBIGUOUS_EDGE': 'Two conditions are true here. Only one can be taken.',
      'error.PLAN_GRAPH_CHOICE_REQUIRED': 'This step is a decision. Pick an option to continue.',
      'error.PLAN_GRAPH_HUMAN_GATE': 'This step waits for a person. Only the user can release it.',
      'error.PLAN_GRAPH_LOCKED': 'The run needs this step. Nothing was written.',
      'error.PLAN_GRAPH_DECIDE_NEEDS_BRANCHES': 'A decision needs at least two branches. Add them first.',
      'error.PLAN_GRAPH_BUSY': 'This graph already has a run in progress.',
      'error.PLAN_GRAPH_TOO_MANY_NODES':
        'This plan already has {count} steps, which is the limit. Delete one to add another.',
      'error.PLAN_GRAPH_TOO_MANY_EDGES':
        'This plan already has {count} connections, which is the limit. Delete one to add another.',
      'error.PLAN_GRAPH_RUN_TOO_LONG':
        'The run reached its step limit. Edit the graph to break the loop, or abort.',
      'error.PLAN_GRAPH_STORE_WRITE':
        'The graph file could not be written. The previous file is intact.',
      'error.PLAN_GRAPH_RUN_ACTIVE':
        'This plan is still running or paused, so it cannot be deleted. Finish the run, or stop it first.',
      'error.PLAN_GRAPH_NO_SESSION': 'No workspace session, so there is nowhere to store a graph.',
      'action.expand': 'Expand with AI',
      'action.framing': 'Draft start and result',
      'editor.phrase': 'Rough note',
      'editor.phraseHint': 'A few words are enough; the model writes the step.',
      'editor.phraseRun': 'Write the step',
      'editor.startField': 'Start',
      'editor.expectedResult': 'Expected result',
      'editor.startBadge': 'Start',
      'editor.endBadge': 'Finish',
      'editor.startAndEndBadge': 'Start \u00b7 Finish',
      'editor.startHint': 'Where this plan starts, e.g. the suite is green.',
      'editor.expectedResultHint': 'What it must produce, in one sentence.',
      'editor.phraseEmpty': 'Type a few words first.',
      'editor.phraseWorking': 'Thinking',
      'editor.phraseApplied': 'Applied. Undo reverts it.',
      'error.PLAN_GRAPH_NO_MODEL': 'No usable model reply, so nothing was changed.',
      'error.generic': 'Something went wrong.'
    };

    const ZH = {
      'meta.title': 'Graphy Planner',
      'meta.description':
        '一个 agent 必须遵循的可编辑计划图：持久化的计划文件、四个计划工具，以及一个会拒绝图上不允许的移动的宿主。',

      'mode.title': 'Graphy Planner',
      'mode.description': '计划在运行前是一张图，运行中是进度板，运行后是记录。',
      'mode.enforce': '强制',
      'mode.armed': '本会话已激活',
      'mode.unarmed': '本会话未激活',
      'mode.advisory': '建议',
      'mode.enforceHint': '这一步允许清单之外的工具会被拒绝。',
      'mode.advisoryHint': '不拒绝任何工具：清单之外的工具会被记下来。',
      'mode.on': '本会话已开启 Graphy Planner。',
      'mode.off': '本会话已关闭 Graphy Planner。',
      'mode.offForced': 'Graphy Planner 已关闭。未完成的运行已记录为中止。',
      'mode.offRunning': 'Graphy Planner 已关闭。运行仍停在 {node}，重新开启模式后从那里继续。',


      'runStatus.review': '待审阅',
      'runStatus.running': '运行中',
      'runStatus.blocked': '已阻塞',
      'runStatus.completed': '已完成',
      'runStatus.failed': '已失败',
      'runStatus.aborted': '已中止',

      'nodeState.pending': '未开始',
      'nodeState.current': '当前',
      'nodeState.done': '已完成',
      'nodeState.failed': '失败',
      'nodeState.skipped': '已跳过',

      'nodeKind.task': '任务',
      'nodeKind.check': '检查',
      'nodeKind.decide': '选择',
      'nodeKind.delegate': '委派',
      'nodeKind.human': '人工确认',

      'edgeKind.always': '总是',
      'edgeKind.success': '成功时',
      'edgeKind.failure': '失败时',
      'edgeKind.predicate': '条件成立时',
      'edgeKind.option': '选项',

      'condition.host': '宿主检查',
      'condition.judged': '由模型判断',
      'condition.checkedBy': '由谁检查',
      'condition.mustHold': '必须成立的条件',
      'condition.pathLabel': '文件路径',
      'condition.filePresent': '文件存在',
      'condition.fileAbsent': '文件不存在',

      'action.approve': '批准',
      'action.approveAnyway': '不带它批准',
      'action.keepPlanning': '继续规划',
      'action.open': '打开',
      'action.save': '保存',
      'action.saving': '保存中…',
      'action.approving': '批准中…',
      'editor.waiting': '已经等了 {seconds} 秒，还没有回应。目前没有保存任何内容；如果一直这样，重新加载这个页面。',
      'action.keeping': '退回中…',
      'action.undo': '撤销',
      'action.autoLayout': '自动排布',
      'action.addNode': '添加步骤',
      'action.delete': '删除',
      'action.deleteStep': '删除步骤',
      'action.close': '关闭',
      'action.closePane': '关闭步骤面板',
      'action.dismissNotice': '关闭提示',
      'action.done': '完成',
      'action.goal': '编辑目标',
      'action.retry': '重试',
      'action.releaseGate': '继续运行',
      'action.refresh': '刷新',
      'action.cancel': '取消',
      'action.discardChanges': '丢弃修改并重新加载',
      'action.discardAndClose': '丢弃修改并关闭',
      'action.discardAndLeave': '丢弃修改并离开',
      'action.fitToView': '适配视图',
      'action.zoomIn': '放大',
      'action.zoomOut': '缩小',
      'action.redo': '重做',
      'action.hideLegend': '隐藏图例',
      'action.foldLegend': '收起图例说明',
      'action.unfoldLegend': '展开图例说明',
      'action.showLegend': '显示图例',
      'action.moveLegend': '拖动以移动图例',
      'action.more': '更多操作',
      'action.newPlan': '新建计划',
      'action.confirmDelete': '确认删除',
      'action.openPlanner': '计划图',

      'card.nodeCount': '{count} 个步骤',

      'editor.title': '计划图',
      'editor.edgeInspector': '连接详情',
      'editor.connectTo': '连到另一步',
      'editor.connectPick': '选一步连过去……',
      'editor.connections': '连线',
      'editor.comesFrom': '来自',
      'editor.goesTo': '去往',
      'editor.noConnections': '这一步还没有连到任何地方。',
      'editor.allLinked': '这一步已经连到其他所有步骤。',
      'action.connect': '连接',
      'editor.titleField': '标题',
      'action.revert': "还原",
      'action.submit': "提交",
      'editor.unsaved': "未提交",
      'editor.paneDirty': '先保存正在编辑的步骤。',
      'editor.nowTitle': "现在",
      'editor.moreFields': "步骤详情",
      'editor.notSet': "未填写：",
      'editor.rightClickHint': "右键点击某一步可以更换类型。",
      'editor.editInstruction': "修改这一步",
      'editor.instructionPlaceholder': "用一两句话说明这一步要做什么。",
      'editor.toolsHint': "每行一个工具。留空表示不限制。",
      'editor.noInstruction': "还没有说明",
      'editor.acceptance': "验收标准",
      'editor.kindField': '类型',
      'editor.edgeRule': '这条连线怎么走',
      'editor.tools': "允许的工具",
      'editor.note': "备注",
      'editor.label': '标签',
      'editor.revision': '修订 {revision}',
      'editor.nodeCount': '{nodes} 个步骤、{edges} 条连接',
      'editor.addHere': '在这里加一步',
      'editor.changeKind': '改成别的步骤',
      'editor.emptyGraph': '这张图还没有步骤。用「添加步骤」开始。',
      'editor.newStep': '新步骤',
      'editor.newStepInstruction': '说说这一步要做什么。',
      'editor.untitledPlan': '未命名计划',
      'editor.emptySelection': '选择一个步骤来编辑它。',
      'editor.clipped': '这张图有一部分在屏幕外',
      'editor.moreProblems': '另有 {count} 处未显示。先修好这些，再保存或通过。',
      'editor.keyboard': 'n 添加步骤，Enter 打开步骤面板，Delete 删除选中的步骤或连接，Escape 在面板里先关面板、否则关闭编辑器，方向键切换步骤，l 自动排版，+ 和 - 缩放，0 适应视图，Ctrl+Z 撤销，Ctrl+Shift+Z 重做，Ctrl+S 保存。',
      'editor.edgeFailed': '失败的连接',
    'editor.takenPath': '已走过的路径',
      'editor.untakenPath': '未走过',
      'editor.outsideAllowlist': '使用了该步骤不允许的工具',
      'editor.canvas': '计划图画布',
      'editor.canvasList': '计划步骤与连接，共 {steps} 个步骤、{edges} 条连接',
      'editor.stepName': '{kind}步骤\u201c{title}\u201d\uff0c{state}',
      'editor.edgeName': '{kind}连接，从\u201c{from}\u201d到\u201c{to}\u201d',
      'editor.edgeNameLabel': '{kind}连接\u201c{label}\u201d，从\u201c{from}\u201d到\u201c{to}\u201d',
      'editor.port': '连接端口',
      'editor.legend': '图例',
      'editor.edgeHint': '从步骤的连接端口拖到另一个步骤即可连线。',
      'editor.keysFoot': 'n 添加 · Enter 打开 · Del 删除 · L 排版 · + − 缩放 · 0 适应 · Ctrl+Z 撤销',
      'editor.waitingOnYou': '等你确认',
      'editor.dirty': '有未保存的更改',

      'review.title': '审阅这份计划',
      'review.pending': '等待你的决定。运行尚未开始。',
      'review.pendingMid': '等待你的决定。运行停在这一步。',
      'review.noGoal': '先写清这个计划要做什么，再决定。',
      'review.feedbackLabel': '需要改什么？',
      'review.noteRequired': '先写一句要改什么。',
      'review.feedbackPlaceholder': '一行就够。',
      'review.noteUnsent': '批准不会带上这句话。要把它送出去，用「继续规划」。',

      'card.submitted': '提交了一张计划图',
      'card.edited': '编辑了计划图',
      'card.advanced': '推进了计划图',
      'card.advancedTo': '移动到 {node}',
      'card.gatedHeadline': '暂停了计划图',
      'card.gated': '停在人工确认步骤：{node}',
      'card.blockedHeadline': '停下了计划图',
      'card.blocked': '卡在 {node}',

      'empty.noGraphs': '还没有计划。',
      'empty.noGraphsBody': '计划就是 agent 要按顺序完成的步骤。在输入框里打开 Graphy，或在这里新建一份。',
      'loading.graph': '正在加载计划图…',

      'error.PLAN_GRAPH_INVALID': '计划还有 {count} 处问题。先修好，再保存或通过。',
      'error.PLAN_GRAPH_NOT_FOUND': '这张计划图在磁盘上已不存在。',
      'error.PLAN_GRAPH_NO_START': '没有任何步骤是入口，或入口不止一个，运行无处可开始。',
      'error.PLAN_GRAPH_NOT_RUNNING': '这张图上没有进行中的运行。',
      'error.PLAN_GRAPH_STALE_REVISION': '修订 {baseRevision} 已不是最新，图当前在修订 {revision}。请重新加载后继续。',
      'error.PLAN_GRAPH_NO_ELIGIBLE_EDGE': '该步骤没有这个结果对应的出口。运行没有移动。',
      'error.PLAN_GRAPH_CONDITION_FALSE': '该条件不成立，这条连接无法走。',
      'error.PLAN_GRAPH_JUDGEMENT_REQUIRED': '这条连接需要至少 20 个字符的判断说明。',
      'error.PLAN_GRAPH_AMBIGUOUS_EDGE': '这里有两个条件同时成立。只能走其中一条。',
      'error.PLAN_GRAPH_CHOICE_REQUIRED': '该步骤是一个选择点。请挑一个选项继续。',
      'error.PLAN_GRAPH_HUMAN_GATE': '该步骤在等人。只有用户可以放行。',
      'error.PLAN_GRAPH_LOCKED': '运行还需要这个步骤。没有写入任何内容。',
      'error.PLAN_GRAPH_DECIDE_NEEDS_BRANCHES': '决策步骤至少需要两条分支，请先添加分支。',
      'error.PLAN_GRAPH_BUSY': '这张图上已经有运行在进行。',
      'error.PLAN_GRAPH_TOO_MANY_NODES': '这张图已经有 {count} 步，达到上限。删掉一步才能再加。',
      'error.PLAN_GRAPH_TOO_MANY_EDGES': '这张图已经有 {count} 条连线，达到上限。删掉一条才能再加。',
      'error.PLAN_GRAPH_RUN_TOO_LONG': '运行已达到步数上限。编辑图以打破循环，或中止运行。',
      'error.PLAN_GRAPH_STORE_WRITE': '计划图文件写入失败。原文件保持完整。',
      'error.PLAN_GRAPH_RUN_ACTIVE': '这张图仍在运行或已暂停，无法删除。请先结束或停止这次运行。',
      'error.PLAN_GRAPH_NO_SESSION': '没有工作区会话，计划图无处存放。',
      'action.expand': '用 AI 展开',
      'action.framing': '起草起点与结果',
      'editor.phrase': '粗略备注',
      'editor.phraseHint': '写几个字就够，模型会补全这一步。',
      'editor.phraseRun': '写出这一步',
      'editor.startField': '起点',
      'editor.expectedResult': '预期结果',
      'editor.startBadge': '起点',
      'editor.endBadge': '终点',
      'editor.startAndEndBadge': '起点 · 终点',
      'editor.startHint': '这个计划的起点，例如测试全部通过。',
      'editor.expectedResultHint': '这个计划必须产出什么，用一句话写。',
      'editor.phraseEmpty': '请先写几个字。',
      'editor.phraseWorking': '思考中',
      'editor.phraseApplied': '已应用，可用撤销还原。',
      'error.PLAN_GRAPH_NO_MODEL': '模型没有给出可用回复，因此没有改动。',
      'error.generic': '出了点问题。'
    };

    const DICTS = { en: EN, zh: ZH };

    /**
     * Substitute `{name}` placeholders. An unknown placeholder is left in
     * place: a half-filled sentence beats a wrong one, and the verification
     * harness fails on a template/value mismatch anyway.
     */
    function format(template, values) {
      if (typeof template !== 'string') return '';
      if (values === null || values === undefined) return template;
      return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name) => {
        if (!Object.prototype.hasOwnProperty.call(values, name)) return match;
        const value = values[name];
        return value === null || value === undefined ? match : String(value);
      });
    }

    /** The keys both tables share — used by the parity check and by tests. */
    function keys() {
      return Object.keys(EN);
    }

    return { PACKAGE, NS, DICTS, EN, ZH, format, keys };
  }
});
