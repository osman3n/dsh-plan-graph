// Loop-focused sample for the preview harness and market screenshots.
// A goal with a long-running repair loop and dependent goals in three stages,
// laid out as dependency columns: prerequisites on the left, the goal they
// support on the right, and dependency arrows that enter its left edge.
(function () {
  var loop = {
    id: 'raise-coverage',
    title: 'Raise test coverage above 90%',
    revision: 7,
    run: { status: 'active', focus: { goalId: 'raise-coverage', flowId: 'main' }, confirmations: {} },
    goals: [
      {
        id: 'raise-coverage',
        title: 'Raise test coverage above 90%',
        stage: 'active',
        parent: null,
        intent: 'Keep raising targeted coverage until both gates agree; stop only when the loop proves it.',
        accept: [
          { kind: 'check', text: 'Coverage gate passes', ref: 'coverage-gate' },
          { kind: 'human', text: 'I accept the report' },
        ],
        flows: [
          {
            id: 'main',
            title: 'main',
            status: 'active',
            cursor: [1, 0],
            iterations: { 'test-loop': 3 },
            releases: [],
            results: {},
            items: [
              { type: 'step', id: 'baseline', kind: 'task', title: 'Measure baseline coverage', instruction: 'Run the coverage profile on the untouched main branch.', acceptance: 'Baseline line coverage is recorded.' },
              {
                type: 'loop', id: 'test-loop', title: 'Close the coverage gap', maxIterations: 8,
                items: [
                  { type: 'step', id: 'add-tests', kind: 'task', title: 'Cover the weakest module', instruction: 'Add focused tests where coverage is thinnest; keep each change small.', acceptance: 'New tests pass and coverage rises.' },
                  { type: 'step', id: 'coverage-gate', kind: 'check', title: 'Check the coverage gate', acceptance: 'line ≥ 90% and branches ≥ 85%' },
                ],
                until: [
                  { kind: 'check', text: 'Coverage gate passes', ref: 'coverage-gate' },
                  { kind: 'human', text: 'I agree the suite is strong enough to stop' },
                ],
              },
              { type: 'step', id: 'publish-report', kind: 'check', title: 'Publish the coverage report' },
            ],
          },
          {
            id: 'fast-path', title: 'fast path', status: 'idle', cursor: [], iterations: {}, releases: [], results: {},
            items: [{ type: 'step', id: 'waiver', kind: 'task', title: 'Request a coverage waiver' }],
          },
        ],
      },
      {
        id: 'nightly-watch',
        title: 'Watch for regressions after merge',
        stage: 'verify',
        parent: 'raise-coverage',
        intent: 'Keep coverage from slipping once the new tests are merged.',
        accept: [{ kind: 'check', text: 'Nightly coverage job is green', ref: 'nightly' }],
        flows: [
          {
            id: 'verify', title: 'verify', status: 'active', cursor: [1], iterations: {}, releases: [], results: { nightly: { outcome: 'pass' } },
            items: [
              { type: 'step', id: 'enable', kind: 'task', title: 'Enable the nightly coverage job' },
              { type: 'step', id: 'nightly', kind: 'check', title: 'Run the nightly coverage job' },
            ],
          },
        ],
      },
      {
        id: 'coverage-docs',
        title: 'Document the coverage policy',
        stage: 'planned',
        parent: 'raise-coverage',
        intent: 'Leave a short policy note so the next change keeps the bar.',
        accept: [{ kind: 'human', text: 'I approve the note' }],
        flows: [
          {
            id: 'write', title: 'write', status: 'draft', cursor: [], iterations: {}, releases: {}, results: {},
            items: [{ type: 'step', id: 'draft-policy', kind: 'task', title: 'Draft the testing policy note' }],
          },
        ],
      },
      {
        id: 'guard-parser',
        title: 'Lock parser regressions into CI',
        stage: 'achieved',
        parent: 'raise-coverage',
        intent: 'Keep the parser edge cases fixed so coverage can only move forward.',
        accept: [{ kind: 'check', text: 'Regression suite passes', ref: 'regression-suite' }],
        flows: [
          {
            id: 'guard', title: 'guard', status: 'succeeded', cursor: [1], iterations: {}, releases: [], results: { 'regression-suite': { outcome: 'pass' } },
            items: [
              { type: 'step', id: 'add-regression-tests', kind: 'task', title: 'Add parser regression tests' },
              { type: 'step', id: 'regression-suite', kind: 'check', title: 'Run the regression suite' },
            ],
          },
        ],
      },
    ],
  }

  var zh = {
    'Raise test coverage above 90%': '将测试覆盖率提升到 90% 以上',
    'Watch for regressions after merge': '合并后监控回归',
    'Document the coverage policy': '记录覆盖率政策',
    'Lock parser regressions into CI': '把解析器回归用例锁进 CI',
    'main': '主路径', 'fast path': '快速路径', 'verify': '核验', 'write': '编写', 'guard': '守护',
    'Keep raising targeted coverage until both gates agree; stop only when the loop proves it.': '持续补齐针对性测试，直到两道门槛都满足；只有循环证明达标才停止。',
    'Keep coverage from slipping once the new tests are merged.': '新测试合并后，防止覆盖率回落。',
    'Leave a short policy note so the next change keeps the bar.': '留下一份简短的政策说明，让后续改动保持标准。',
    'Keep the parser edge cases fixed so coverage can only move forward.': '锁住解析器的边界用例修复，让覆盖率只增不退。',
    'Coverage gate passes': '覆盖率门槛通过',
    'I accept the report': '我接受报告',
    'Nightly coverage job is green': '每日覆盖率任务通过',
    'I approve the note': '我批准说明',
    'Regression suite passes': '回归测试套件通过',
    'Measure baseline coverage': '测量基线覆盖率',
    'Run the coverage profile on the untouched main branch.': '在未改动的主分支上运行覆盖率分析。',
    'Baseline line coverage is recorded.': '基线行覆盖率已记录。',
    'Close the coverage gap': '持续补齐覆盖盲区',
    'Cover the weakest module': '覆盖最薄弱的模块',
    'Add focused tests where coverage is thinnest; keep each change small.': '在覆盖率最低处补充针对性测试，每次改动保持小步。',
    'New tests pass and coverage rises.': '新增测试通过，覆盖率上升。',
    'Check the coverage gate': '校验覆盖率门槛',
    'line ≥ 90% and branches ≥ 85%': '行覆盖率 ≥ 90%，分支覆盖率 ≥ 85%',
    'I agree the suite is strong enough to stop': '我认为测试集已经足够充分，可以停止',
    'Publish the coverage report': '发布覆盖率报告',
    'Request a coverage waiver': '申请豁免覆盖率要求',
    'Enable the nightly coverage job': '启用每日覆盖率任务',
    'Run the nightly coverage job': '运行每日覆盖率任务',
    'Draft the testing policy note': '起草测试政策说明',
    'Add parser regression tests': '添加解析器回归测试',
    'Run the regression suite': '运行回归测试套件',
  }
  var zhHant = {
    'Raise test coverage above 90%': '將測試覆蓋率提升到 90% 以上',
    'Watch for regressions after merge': '合併後監控回歸',
    'Document the coverage policy': '記錄覆蓋率政策',
    'Lock parser regressions into CI': '把解析器回歸用例鎖進 CI',
    'main': '主路徑', 'fast path': '快速路徑', 'verify': '核驗', 'write': '編寫', 'guard': '守護',
    'Keep raising targeted coverage until both gates agree; stop only when the loop proves it.': '持續補齊針對性測試，直到兩道門檻都滿足；只有循環證明達標才停止。',
    'Keep coverage from slipping once the new tests are merged.': '新測試合併後，防止覆蓋率回落。',
    'Leave a short policy note so the next change keeps the bar.': '留下一份簡短的政策說明，讓後續改動保持標準。',
    'Keep the parser edge cases fixed so coverage can only move forward.': '鎖住解析器的邊界用例修復，讓覆蓋率只增不退。',
    'Coverage gate passes': '覆蓋率門檻通過',
    'I accept the report': '我接受報告',
    'Nightly coverage job is green': '每日覆蓋率任務通過',
    'I approve the note': '我核准說明',
    'Regression suite passes': '回歸測試套件通過',
    'Measure baseline coverage': '測量基線覆蓋率',
    'Run the coverage profile on the untouched main branch.': '在未改動的主分支上執行覆蓋率分析。',
    'Baseline line coverage is recorded.': '基線行覆蓋率已記錄。',
    'Close the coverage gap': '持續補齊覆蓋盲區',
    'Cover the weakest module': '覆蓋最薄弱的模組',
    'Add focused tests where coverage is thinnest; keep each change small.': '在覆蓋率最低處補充針對性測試，每次改動保持小步。',
    'New tests pass and coverage rises.': '新增測試通過，覆蓋率上升。',
    'Check the coverage gate': '校驗覆蓋率門檻',
    'line ≥ 90% and branches ≥ 85%': '行覆蓋率 ≥ 90%，分支覆蓋率 ≥ 85%',
    'I agree the suite is strong enough to stop': '我認為測試集已經足夠充分，可以停止',
    'Publish the coverage report': '發布覆蓋率報告',
    'Request a coverage waiver': '申請豁免覆蓋率要求',
    'Enable the nightly coverage job': '啟用每日覆蓋率任務',
    'Run the nightly coverage job': '執行每日覆蓋率任務',
    'Draft the testing policy note': '起草測試政策說明',
    'Add parser regression tests': '新增解析器回歸測試',
    'Run the regression suite': '執行回歸測試套件',
  }
  function localize(value, dict) {
    if (typeof value === 'string') return Object.prototype.hasOwnProperty.call(dict, value) ? dict[value] : value
    if (Array.isArray(value)) return value.map(function (item) { return localize(item, dict) })
    if (value && typeof value === 'object') {
      var out = {}
      Object.keys(value).forEach(function (k) { out[k] = localize(value[k], dict) })
      return out
    }
    return value
  }
  function clone(value) { return JSON.parse(JSON.stringify(value)) }
  window.GRAPHY_DEMO = window.GRAPHY_DEMO || { en: {}, zh: {}, 'zh-Hant': {} }
  window.GRAPHY_DEMO.en.loop = loop
  window.GRAPHY_DEMO.zh.loop = localize(clone(loop), zh)
  window.GRAPHY_DEMO['zh-Hant'].loop = localize(clone(loop), zhHant)
})()
