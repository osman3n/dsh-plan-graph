// Extra sample workflows for the preview harness and market screenshots.
// These are plain v2 documents rendered by the real client; no host runs.
(function () {
  var research = {
    id: 'eval-vector-store',
    title: 'Evaluate vector stores',
    revision: 5,
    run: { status: 'active', focus: { goalId: 'eval-vector-store', flowId: 'benchmark' }, confirmations: {} },
    goals: [
      {
        id: 'eval-vector-store',
        title: 'Evaluate vector stores',
        stage: 'active',
        parent: null,
        intent: 'Compare three vector stores on recall, latency and cost before choosing one.',
        accept: [
          { kind: 'check', text: 'Benchmark report is linked', ref: 'report' },
          { kind: 'human', text: 'I approve the shortlist' },
        ],
        flows: [
          {
            id: 'benchmark',
            title: 'benchmark',
            status: 'active',
            cursor: [1, 0],
            iterations: { tune: 1 },
            releases: [],
            results: { report: { outcome: 'pass' } },
            items: [
              { type: 'step', id: 'dataset', kind: 'task', title: 'Prepare eval dataset', instruction: 'Sample 200 real queries and label the expected passages.', acceptance: 'The dataset has a review note.' },
              {
                type: 'loop', id: 'tune', title: 'Tune search loop', maxIterations: 4,
                items: [
                  { type: 'step', id: 'run', kind: 'task', title: 'Run the benchmark', instruction: 'Measure recall@10, p95 latency and monthly cost on each store.', acceptance: 'All three stores have numbers.' },
                ],
                until: [
                  { kind: 'check', text: 'Recall@10 ≥ 0.85 and p95 < 120 ms', ref: 'bench' },
                  { kind: 'human', text: 'I accept the shortlist' },
                ],
              },
              { type: 'step', id: 'report', kind: 'check', title: 'Publish benchmark report' },
            ],
          },
          {
            id: 'poc', title: 'POC fallback', status: 'idle', cursor: [], iterations: {}, releases: [],
            items: [{ type: 'step', id: 'build', kind: 'task', title: 'Prototype the runner' }],
          },
        ],
      },
      {
        id: 'shortlist', title: 'Pick the shortlist', stage: 'verify', parent: 'eval-vector-store',
        intent: 'Leave the team with three ranked options and a decision note.',
        accept: [{ kind: 'check', text: 'Scorecard is reviewed', ref: 'score' }],
        flows: [{
          id: 'compare', title: 'compare', status: 'active', cursor: [1], iterations: {}, releases: [],
          results: { score: { outcome: 'pass' } },
          items: [
            { type: 'step', id: 'write', kind: 'task', title: 'Write the scorecard' },
            { type: 'step', id: 'score', kind: 'check', title: 'Review the scorecard' },
          ],
        }],
      },
    ],
  }

  var launch = {
    id: 'launch-pricing',
    title: 'Launch the pricing page',
    revision: 3,
    run: { status: 'active', focus: { goalId: 'launch-pricing', flowId: 'main' }, confirmations: {} },
    goals: [
      {
        id: 'launch-pricing', title: 'Launch the pricing page', stage: 'active', parent: null,
        intent: 'Ship the new pricing page with approved copy and proofread prices.',
        accept: [{ kind: 'human', text: 'Marketing approves the final page' }],
        flows: [
          {
            id: 'main', title: 'main', status: 'active', cursor: [1, 0], iterations: { copy: 2 }, releases: [],
            results: { copy: { outcome: 'pass' } },
            items: [
              { type: 'step', id: 'collect', kind: 'task', title: 'Collect approved offers', instruction: 'Gather the final offer table and screenshots from product.', acceptance: 'Every offer has its final price.' },
              {
                type: 'loop', id: 'copy', title: 'Polish copy loop', maxIterations: 3,
                items: [
                  { type: 'step', id: 'polish', kind: 'task', title: 'Refine headline and FAQ', instruction: 'Rewrite the top three objections on the pricing page.', acceptance: 'The copy review checklist passes.' },
                ],
                until: [
                  { kind: 'check', text: 'Copy review checklist passes', ref: 'copy' },
                  { kind: 'human', text: 'I approve the final wording' },
                ],
              },
              { type: 'step', id: 'review', kind: 'human', title: 'Final read of the live page' },
            ],
          },
          {
            id: 'comms', title: 'comms path', status: 'idle', cursor: [], iterations: {}, releases: [],
            items: [{ type: 'step', id: 'note', kind: 'task', title: 'Draft the launch note' }],
          },
        ],
      },
      {
        id: 'price-check', title: 'Verify prices on staging', stage: 'verify', parent: 'launch-pricing',
        intent: 'Catch a stale price before it ships.',
        accept: [{ kind: 'check', text: 'Price regression test passes', ref: 'test' }],
        flows: [{
          id: 'verify', title: 'verify', status: 'active', cursor: [1], iterations: {}, releases: [],
          results: { test: { outcome: 'pass' } },
          items: [
            { type: 'step', id: 'staging', kind: 'task', title: 'Compare staging vs offer' },
            { type: 'step', id: 'test', kind: 'check', title: 'Run price regression test' },
          ],
        }],
      },
      {
        id: 'revenue-dashboard', title: 'Refresh revenue dashboards', stage: 'planned', parent: 'launch-pricing',
        intent: 'Keep the forecast usable after the new plan launches.',
        accept: [{ kind: 'human', text: 'Finance confirms dashboard totals' }],
        flows: [{
          id: 'update', title: 'update', status: 'draft', cursor: [], iterations: {}, releases: [],
          items: [{ type: 'step', id: 'edit', kind: 'task', title: 'Update the forecast model' }],
        }],
      },
    ],
  }

  var zh = {
    'Evaluate vector stores': '评估向量数据库', 'Pick the shortlist': '确定候选名单',
    'launch-pricing': '发布定价页面', 'Launch the pricing page': '发布定价页面', 'Verify prices on staging': '在预发环境核对价格',
    'Refresh revenue dashboards': '更新收入看板', 'benchmark': '基准评测', 'POC fallback': '原型备选', 'compare': '对比', 'main': '主路径',
    'comms path': '公告路径', 'verify': '核验', 'update': '更新',
    'Compare three vector stores on recall, latency and cost before choosing one.': '在召回率、延迟和成本之间对比三个向量库，再决定选型。',
    'Leave the team with three ranked options and a decision note.': '给团队留下三个排序后的选项和一份决策记录。',
    'Ship the new pricing page with approved copy and proofread prices.': '上线新的定价页面：文案已批准、价格已校对。',
    'Catch a stale price before it ships.': '在发布前发现过时的价格。',
    'Keep the forecast usable after the new plan launches.': '新套餐上线后，让预测模型仍然可用。',
    'Benchmark report is linked': '基准报告已关联', 'I approve the shortlist': '我批准候选名单',
    'Scorecard is reviewed': '评分卡已审阅', 'Marketing approves the final page': '市场部批准最终页面',
    'Price regression test passes': '价格回归测试通过', 'Finance confirms dashboard totals': '财务确认看板数字',
    'Prepare eval dataset': '准备评测数据集', 'Sample 200 real queries and label the expected passages.': '抽取 200 条真实查询并标注期望段落。',
    'The dataset has a review note.': '数据集带有审阅备注。', 'Tune search loop': '反复调优',
    'Run the benchmark': '运行基准评测', 'Measure recall@10, p95 latency and monthly cost on each store.': '测量每个库的 recall@10、p95 延迟和月成本。',
    'All three stores have numbers.': '三个库都有实测数据。', 'Recall@10 ≥ 0.85 and p95 < 120 ms': 'Recall@10 ≥ 0.85 且 p95 < 120 ms',
    'I accept the shortlist': '我接受这份候选名单', 'Publish benchmark report': '发布基准报告', 'Prototype the runner': '做原型验证',
    'Write the scorecard': '撰写评分卡', 'Review the scorecard': '审阅评分卡',
    'Collect approved offers': '收集已批准的优惠', 'Gather the final offer table and screenshots from product.': '从产品团队收集最终优惠表和截图。',
    'Every offer has its final price.': '每个优惠都有最终价格。', 'Polish copy loop': '打磨文案',
    'Refine headline and FAQ': '打磨标题与常见问题', 'Rewrite the top three objections on the pricing page.': '重写定价页面上排名前三的疑虑。',
    'The copy review checklist passes.': '文案审阅清单全部通过。', 'Copy review checklist passes': '文案审阅清单通过',
    'I approve the final wording': '我批准最终措辞', 'Final read of the live page': '最后通读线上页面',
    'Draft the launch note': '起草发布说明', 'Compare staging vs offer': '对照预发与优惠表',
    'Run price regression test': '运行价格回归测试', 'Update the forecast model': '更新预测模型',
    'Shortlist ✓': '候选名单 ✓',
  }
  var zhHant = {
    'Evaluate vector stores': '評估向量資料庫', 'Pick the shortlist': '確定候選名單',
    'launch-pricing': '發布定價頁面', 'Launch the pricing page': '發布定價頁面', 'Verify prices on staging': '在預發環境核對價格',
    'Refresh revenue dashboards': '更新營收看板', 'benchmark': '基準評測', 'POC fallback': '原型備案', 'compare': '對比', 'main': '主路徑',
    'comms path': '公告路徑', 'verify': '核驗', 'update': '更新',
    'Compare three vector stores on recall, latency and cost before choosing one.': '在召回率、延遲與成本之間比較三個向量庫，再決定選型。',
    'Leave the team with three ranked options and a decision note.': '為團隊留下三個排序後的選項與一份決策紀錄。',
    'Ship the new pricing page with approved copy and proofread prices.': '上線新的定價頁面：文案已核准、價格已校對。',
    'Catch a stale price before it ships.': '在發布前找出過時的價格。',
    'Keep the forecast usable after the new plan launches.': '新方案上線後，讓預測模型仍然可用。',
    'Benchmark report is linked': '基準報告已關聯', 'I approve the shortlist': '我核准候選名單',
    'Scorecard is reviewed': '評分卡已審閱', 'Marketing approves the final page': '行銷部核准最終頁面',
    'Price regression test passes': '價格回歸測試通過', 'Finance confirms dashboard totals': '財務確認看板數字',
    'Prepare eval dataset': '準備評測資料集', 'Sample 200 real queries and label the expected passages.': '抽取 200 筆真實查詢並標註期望段落。',
    'The dataset has a review note.': '資料集帶有審閱備註。', 'Tune search loop': '反覆調校',
    'Run the benchmark': '執行基準評測', 'Measure recall@10, p95 latency and monthly cost on each store.': '量測每個庫的 recall@10、p95 延遲與月成本。',
    'All three stores have numbers.': '三個庫都有實測數據。', 'Recall@10 ≥ 0.85 and p95 < 120 ms': 'Recall@10 ≥ 0.85 且 p95 < 120 ms',
    'I accept the shortlist': '我接受這份候選名單', 'Publish benchmark report': '發布基準報告', 'Prototype the runner': '做原型驗證',
    'Write the scorecard': '撰寫評分卡', 'Review the scorecard': '審閱評分卡',
    'Collect approved offers': '收集已核准的優惠', 'Gather the final offer table and screenshots from product.': '從產品團隊收集最終優惠表與截圖。',
    'Every offer has its final price.': '每個優惠都有最終價格。', 'Polish copy loop': '打磨文案',
    'Refine headline and FAQ': '打磨標題與常見問題', 'Rewrite the top three objections on the pricing page.': '重寫定價頁面上排名前三的疑慮。',
    'The copy review checklist passes.': '文案審閱清單全部通過。', 'Copy review checklist passes': '文案審閱清單通過',
    'I approve the final wording': '我核准最終措辭', 'Final read of the live page': '最後通讀線上頁面',
    'Draft the launch note': '起草發布說明', 'Compare staging vs offer': '對照預發與優惠表',
    'Run price regression test': '執行價格回歸測試', 'Update the forecast model': '更新預測模型',
    'Shortlist ✓': '候選名單 ✓',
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
  window.GRAPHY_DEMO.en.research = research
  window.GRAPHY_DEMO.en.launch = launch
  window.GRAPHY_DEMO.zh.research = localize(clone(research), zh)
  window.GRAPHY_DEMO.zh.launch = localize(clone(launch), zh)
  window.GRAPHY_DEMO['zh-Hant'].research = localize(clone(research), zhHant)
  window.GRAPHY_DEMO['zh-Hant'].launch = localize(clone(launch), zhHant)
})()
