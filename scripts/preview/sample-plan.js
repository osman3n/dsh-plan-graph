// Sample plan used only by the visual preview harness and market screenshots.
// It is a plain v2 document (schema: docs/protocol-v2.md); no host code runs.
(function () {
  var active = {
    id: 'ship-import-fix',
    title: 'Ship the CSV import fix',
    revision: 4,
    run: {
      status: 'active',
      focus: { goalId: 'ship-import-fix', flowId: 'main' },
      confirmations: {},
    },
    goals: [
      {
        id: 'ship-import-fix',
        title: 'Ship the CSV import fix',
        stage: 'active',
        parent: null,
        intent: 'Make the importer tolerate quoted fields and CRLF rows, and prove it with tests.',
        accept: [
          { kind: 'check', text: 'Importer tests pass', ref: 'parser-tests' },
          { kind: 'human', text: 'I read the PR diff and the fixture output' },
        ],
        flows: [
          {
            id: 'main',
            title: 'main path',
            status: 'active',
            cursor: [1, 0],
            iterations: { 'fix-loop': 2 },
            releases: [],
            items: [
              {
                type: 'step',
                id: 'repro',
                kind: 'task',
                title: 'Reproduce the failure',
                instruction: 'Run the importer fixture on tests/fixtures/crlf-quoted.csv.',
                acceptance: 'A failing test names the broken row.',
              },
              {
                type: 'loop',
                id: 'fix-loop',
                title: 'Fix the parser until green',
                maxIterations: 5,
                items: [
                  {
                    type: 'step',
                    id: 'patch',
                    kind: 'task',
                    title: 'Patch the parser',
                    instruction: 'Update lib/csv.js so quoted fields and CRLF rows parse.',
                    acceptance: 'node --test tests/import.test.js exits 0',
                    tools: ['read_file', 'edit_file', 'bash'],
                  },
                ],
                until: [
                  { kind: 'check', text: 'Importer tests pass', ref: 'parser-tests' },
                  { kind: 'human', text: 'I checked the fixture output' },
                ],
              },
              {
                type: 'step',
                id: 'review',
                kind: 'human',
                title: 'Review the PR',
                instruction: 'Read the diff and comment on the PR.',
                acceptance: 'Approve or request changes.',
              },
            ],
          },
          {
            id: 'hotfix',
            title: 'hotfix path',
            status: 'idle',
            cursor: [],
            iterations: {},
            releases: [],
            items: [
              { type: 'step', id: 'revert', kind: 'task', title: 'Revert strict-mode flag' },
              { type: 'step', id: 'suite', kind: 'check', title: 'Re-run the suite' },
            ],
          },
        ],
      },
      {
        id: 'update-changelog',
        title: 'Update the changelog',
        stage: 'verify',
        parent: 'ship-import-fix',
        intent: 'Tell users what changed in 1.4.2.',
        accept: [{ kind: 'check', text: 'Changelog checks pass', ref: 'entry-check' }],
        flows: [
          {
            id: 'write',
            title: 'write entry',
            status: 'active',
            cursor: [1],
            iterations: {},
            releases: [],
            items: [
              { type: 'step', id: 'draft', kind: 'task', title: 'Draft the entry' },
              { type: 'step', id: 'entry-check', kind: 'check', title: 'Check links and version' },
            ],
          },
        ],
      },
      {
        id: 'add-regression-tests',
        title: 'Add regression tests',
        stage: 'achieved',
        parent: 'ship-import-fix',
        intent: 'Keep the fix from regressing.',
        accept: [{ kind: 'check', text: 'Importer suite passes', ref: 'import-suite' }],
        flows: [
          {
            id: 'test',
            title: 'test path',
            status: 'succeeded',
            iterations: {},
            releases: [],
            items: [{ type: 'step', id: 'import-suite', kind: 'check', title: 'Importer suite passes' }],
          },
        ],
      },
      {
        id: 'announce-release',
        title: 'Announce the release',
        stage: 'planned',
        parent: null,
        intent: 'Post the release note in the team channel.',
        accept: [{ kind: 'human', text: 'Release note is posted' }],
        flows: [
          {
            id: 'announce',
            title: 'default',
            status: 'draft',
            iterations: {},
            releases: [],
            items: [{ type: 'step', id: 'post', kind: 'human', title: 'Post the announcement' }],
          },
        ],
      },
    ],
  }

  var draft = JSON.parse(JSON.stringify(active))
  draft.revision = 1
  draft.run = { status: 'draft', focus: null, confirmations: {} }
  for (var i = 0; i < draft.goals.length; i++) {
    var goal = draft.goals[i]
    goal.stage = 'planned'
    for (var j = 0; j < goal.flows.length; j++) {
      goal.flows[j].status = 'draft'
      goal.flows[j].iterations = {}
      goal.flows[j].cursor = []
    }
  }

  // Draft view: keep a compact two-goal draft so one PLANNED column fits the frame.
  draft.goals = [draft.goals[0], draft.goals[3]]

  // Localized plan content, so the Simplified and Traditional screenshots read
  // like a real Chinese session instead of an English title inside a Chinese UI.
  var zh = {
    'Ship the CSV import fix': '发布 CSV 导入修复',
    'Update the changelog': '更新变更日志',
    'Add regression tests': '补充回归测试',
    'Announce the release': '发布版本公告',
    'Make the importer tolerate quoted fields and CRLF rows, and prove it with tests.': '让导入器正确处理带引号的字段与 CRLF 换行，并用测试证明。',
    'Tell users what changed in 1.4.2.': '告诉用户 1.4.2 改了什么。',
    'Keep the fix from regressing.': '防止这个修复再次退化。',
    'Post the release note in the team channel.': '在团队频道发布更新说明。',
    'I read the PR diff and the fixture output': '我阅读了 PR 差异与夹具输出',
    'I checked the fixture output': '我检查了夹具输出',
    'Release note is posted': '更新说明已发布',
    'Approve or request changes.': '批准或请求修改。',
    'main path': '主路径',
    'hotfix path': '热修复路径',
    'write entry': '编写条目',
    'test path': '测试路径',
    'default': '默认',
    'Reproduce the failure': '复现失败',
    'Run the importer fixture on tests/fixtures/crlf-quoted.csv.': '对 tests/fixtures/crlf-quoted.csv 运行导入夹具。',
    'A failing test names the broken row.': '一个失败的测试指出出错的行。',
    'Fix the parser until green': '反复修复解析器直到全部通过',
    'Patch the parser': '修补解析器',
    'Update lib/csv.js so quoted fields and CRLF rows parse.': '修改 lib/csv.js，使带引号的字段与 CRLF 行能正确解析。',
    'node --test tests/import.test.js exits 0': 'node --test tests/import.test.js 退出码为 0',
    'Review the PR': '审阅 PR',
    'Read the diff and comment on the PR.': '阅读差异并在 PR 上留下意见。',
    'Revert strict-mode flag': '回退严格模式开关',
    'Re-run the suite': '重新运行测试套件',
    'Draft the entry': '起草条目',
    'Check links and version': '检查链接与版本号',
    'Importer suite passes': '导入器测试套件通过',
    'Post the announcement': '发布公告',
  }
  var zhHant = {
    'Ship the CSV import fix': '發布 CSV 匯入修復',
    'Update the changelog': '更新變更日誌',
    'Add regression tests': '補充回歸測試',
    'Announce the release': '發布版本公告',
    'Make the importer tolerate quoted fields and CRLF rows, and prove it with tests.': '讓匯入器正確處理帶引號的欄位與 CRLF 換行，並用測試證明。',
    'Tell users what changed in 1.4.2.': '告訴使用者 1.4.2 改了什麼。',
    'Keep the fix from regressing.': '防止這個修復再次退化。',
    'Post the release note in the team channel.': '在團隊頻道發布更新說明。',
    'I read the PR diff and the fixture output': '我閱讀了 PR 差異與夾具輸出',
    'I checked the fixture output': '我檢查了夾具輸出',
    'Release note is posted': '更新說明已發布',
    'Approve or request changes.': '批准或請求修改。',
    'main path': '主路徑',
    'hotfix path': '熱修復路徑',
    'write entry': '編寫條目',
    'test path': '測試路徑',
    'default': '預設',
    'Reproduce the failure': '重現失敗',
    'Run the importer fixture on tests/fixtures/crlf-quoted.csv.': '對 tests/fixtures/crlf-quoted.csv 執行匯入夾具。',
    'A failing test names the broken row.': '一個失敗的測試指出出錯的行。',
    'Fix the parser until green': '反覆修復解析器直到全部通過',
    'Patch the parser': '修補解析器',
    'Update lib/csv.js so quoted fields and CRLF rows parse.': '修改 lib/csv.js，使帶引號的欄位與 CRLF 行能正確解析。',
    'node --test tests/import.test.js exits 0': 'node --test tests/import.test.js 退出碼為 0',
    'Review the PR': '審閱 PR',
    'Read the diff and comment on the PR.': '閱讀差異並在 PR 上留下意見。',
    'Revert strict-mode flag': '回退嚴格模式開關',
    'Re-run the suite': '重新執行測試套件',
    'Draft the entry': '起草條目',
    'Check links and version': '檢查連結與版本號',
    'Importer suite passes': '匯入器測試套件通過',
    'Post the announcement': '發布公告',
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

  window.GRAPHY_DEMO = {
    en: { active: active, draft: draft },
    zh: { active: localize(active, zh), draft: localize(draft, zh) },
    'zh-Hant': { active: localize(active, zhHant), draft: localize(draft, zhHant) },
  }
})()
