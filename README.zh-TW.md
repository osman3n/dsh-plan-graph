# Graphy Planner

[English](README.md) | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-TW.md)

![目標流程 — 繁體中文](docs/screenshots/goal-board-zh-TW.png)

一個面向 [DeepSeek Harness](https://github.com/deepseek-ai/DeepSeek-Harness)（DSH）的**視覺化規劃器**。
Graphy Planner 給智慧體一份可執行的多維計畫，也給你一塊簡單的**目標流程**來掌握它：目標按階段推進，
每個目標可以有多條備選流程，流程可以迴圈直到條件滿足，而目標只有在**驗收條件**全部通過後才會
變成 `achieved`。哪些操作合法由宿主決定，而不是靠模型自覺。

0.4.7 把相依連線改成**實心、流程圖式的連接線**：每條箭頭從前置目標的**右緣中點**出發，保持該前置目標的階段顏色，先水平走到父目標卡片左側專屬窄槽中的獨立垂直泳道，再以圓角直肘向上或向下彎折，最後水平帶箭頭進入父目標的左緣。同一父目標的兄弟前置目標按巢狀次序分配泳道，互不交叉；前置目標與父目標同高時直接水平相連。0.4.6 曾把目標卡片從單一終點列改為按相依深度排列的**目標欄**：沒有前置相依的目標在最左欄，每個父目標比它的前置目標再右移一欄，互不相依的目標留在左側。每張目標卡片前仍緊貼著自己的驗收關口，該目標所在列的流程仍從左側起點一路走到這個關口。前置相依箭頭現在從**前置目標的右緣**出發，並使用前置目標的階段顏色——灰（`planned`）、藍（`active`）、橙（`verify`）、綠（`achieved`）、紅（`blocked`）、暗色（`dropped`）——看顏色就知道這份輸入進行到哪一步。每個前置目標都有一條獨立的箭頭，穿過父目標卡片左側專屬的窄槽，帶箭頭進入父目標的左緣。覆蓋率循環示例現在有三個前置目標共同指向右側的藍色 active 目標：`planned` 的文件目標、`verify` 的迴歸目標，以及 `achieved` 的 CI 守衛目標。0.4.5 曾讓目標流程的連線讀起來是一張連續的圖，而不是一組折角：每條流程以自己的高度進入驗收關口，已經對齊的流程直接水平穿過，偏高或偏低的流程則沿關口圓角內側的平緩曲線滑入。當時所有驗收關口共用一列，目標卡片排在右側同一條**終點列**，無論一條流程有多少步驟，各列都保持對齊。父子相依改為各自獨立的平滑曲線：分別從子目標左下緣出發，在目標列前的窄槽內彎過，並以各自的箭頭錨點進入父目標左下緣；同一父目標的子目標不再共用垂直主幹，而是用略不同的弧度彼此分開。點陣畫布底色已移除，卡片描邊更清晰。0.4.4 把驗收關口與目標卡片對齊成列。0.4.3 把迴圈畫成框內從最後一步回到第一步左側的紫色返回箭頭，並讓所有指向目標卡片的連線（包括父子相依）都從左側接入。0.4.2 把 **Graphy Planner** 開關放回模型選擇器旁，為父目標連線加上箭頭與目標名稱，把圖例移到畫布外的固定條，並在預覽畫廊新增一個包含循環迭代與相依目標的覆蓋率提升流程。0.4.1 把目標卡片移到流程泳道末端，改用 DSH 的明暗主題設計變數並精簡頭部。0.4.0 加入了真正的流程圖檢視與可執行的 `dsh.workflow` 匯出。0.3.0 是 v2 重寫版：舊的步驟圖畫布已換成目標模型 + 目標流程分頁。

## 安裝

需要 Node 22 或更高版本，以及帶外掛市集或 `dsh plugin` 的 DSH。執行時沒有第三方相依套件。

- **外掛市集：** 開啟 DSH → **Plugins** → **Plugin Market** → **Discover**，找到
  **Graphy Planner**，安裝後新開一個工作階段。
- **從 GitHub 安裝：**

  ```powershell
  dsh plugin --profile desktop add github:osman3n/dsh-plan-graph
  ```

  安裝或更新後重新啟動 DSH，讓宿主重新載入模組。
- **本機目錄（開發）：**

  ```powershell
  dsh plugin --profile desktop add "link:C:/Users/osman_lam/Projects/Basic/plugins/plan-graph"
  ```

外掛在工作階段檢視列註冊 **Goal flow** 分頁，在模型選擇器旁註冊 **Graphy Planner** 開關，並提供七個面向模型的 `plan_goal_*` 工具。開關用於開啟或關閉規劃模式（與 `/graphy` 和 `/graphy off` 命令相同），其狀態來自工作階段投影；它不會開啟對話框。沒有提交過計畫的工作階段不會受到任何改變。

## v2 模型一覽

```
Plan
├─ Goal  g1  "Ship the import fix"      stage: planned | active | verify | achieved | blocked | dropped
│   ├─ accept: [check tests-pass, human "I reviewed the PR"]
│   ├─ Flow f1 "main path"   items: Step(read) → Loop(l1: Step(fix) … until tests-pass, max 5) → Step(open PR)
│   └─ Flow f2 "hotfix path" items: Step(patch) → Step(verify)        (alternative route to the same goal)
└─ Goal  g2  "Update the changelog"      parent: g1
```

- **階段**是一個小狀態機：`planned → active → verify → achieved`，另有需要填寫原因的 `blocked`
  和 `dropped` 兩個出口。只有處於 `verify` 且驗收通過，才能變成 `achieved`。
- **流程**是達成同一目標的不同路線。可以有多條流程同時存在，但執行只有一個**焦點**，只有焦點流程接受
  `next`。失敗流程可以重新啟動，成功流程會讓目標進入 `verify`。
- **步驟**分 `task`、`check`、`human` 三種，可帶可選的 `acceptance` 說明和 `tools` 允許清單。步驟處於
  焦點時，宿主工具守衛會拒絕清單之外的工具（七個計畫工具和 `ask_user_question` 永不被攔截）。
- **迴圈**重複其步驟直到所有 `until` 條件成立（`check` 看檢查步驟是否通過，`predicate` 需模型給出
  理由，`human` 需在流程圖上確認），最多 `maxIterations` 輪。
- **驗收**要求每個驗收條件和每個子目標都滿足；拒絕時會說明缺少什麼。

完整欄位與所有狀態轉移見 [`docs/protocol-v2.md`](docs/protocol-v2.md)，設計理由見
[`docs/design-v2-goal-model.md`](docs/design-v2-goal-model.md)。

## 工具（宿主，面向模型）

| 工具 | 作用 |
|---|---|
| `plan_goal_submit` | 提交或修訂草稿計畫 `{title, meta?, goals}`。草稿會被替換；上一輪結束後會開始新的修訂號。 |
| `plan_goal_read` | 讀取目前計畫：流程圖資料、目前焦點以及現在可以做什麼。 |
| `plan_goal_focus` | 把焦點放到某個目標的流程上（`idle`/`active`/`failed`），啟用或重新啟動它。 |
| `plan_goal_next` | 推進焦點步驟：`pass` 或 `fail`，附帶 `evidence`（謂詞條件還要 `justification`）。 |
| `plan_goal_edit` | 原子地套用最多 40 個編輯操作（`add_goal`、`update_goal`、`remove_goal`、`add_flow`、`update_flow`、`remove_flow`、`add_item`、`update_item`、`remove_item`）。 |
| `plan_goal_stage` | 把目標改為 `blocked`、`dropped`，或從 `verify` 改為 `achieved`。 |
| `plan_goal_export` | 把目前計畫編譯為自包含的 `dsh.workflow` v1 膠囊（寫入 `.dsh/workflows/graphy-<id>.workflow.json` 和 `.workflow.js`），可交給 DSH 工作流執行器執行。 |

**沒有** `plan_goal_confirm` 和 `plan_goal_release`：確認人工條件、放行人工步驟只能由使用者要流程圖上完成。

拒絕是普通結果 `{ok:false, code, message, details?}`，代碼包括：`NO_PLAN`、`INVALID_MODEL`、
`INVALID_EDIT`、`NOT_APPROVED`、`FINISHED`、`BUSY`、`NO_FOCUS`、`UNKNOWN_TARGET`、
`ILLEGAL_TRANSITION`、`ACCEPTANCE_UNMET`、`CHILDREN_UNFINISHED`、`NEEDS_REASON`、
`NEEDS_JUSTIFICATION`、`HUMAN_WAIT`、`LOCKED`、`NOT_HUMAN_CONDITION`、`NOT_HUMAN_STEP`、`WORKFLOW_INVALID`、`NO_WORKSPACE`、`STORE_WRITE`。

## 使用流程

1. 模型呼叫 `plan_goal_submit`，計畫作為**草稿**附加到對話；此時 `focus`、`next`、`stage` 會被
   `NOT_APPROVED` 拒絕。
2. 開啟 **Goal flow** 分頁：整個檢視是一張流程圖——每個目標佔一列，流程從左到右進入它自己的驗收關口，緊接著是目標卡片。目標卡片按相依深度分欄：被其他目標相依的前置目標在左欄，父目標比它的前置目標右移一欄，沒有前置相依的目標留在最左欄。每列的備選流程從左側起點出發，分成上下堆疊的步驟框與虛線循環框（框內列出 `until` 條件，並有紫色返回箭頭從最後一步回到第一步左側）。所有進入目標卡片的連線都從左側接入：驗收關口從左中點或流程自身泳道的高度併入（多條流程匯入時限制在關口圓角內側）；前置相依線從**前置目標的右緣中點**出發，使用該前置目標的階段顏色，沿水平線走到父目標卡片左側專屬窄槽中的垂直泳道，再透過圓角直肘向上或向下彎折，最後水平帶箭頭進入父目標左緣；兄弟前置目標使用互不交叉的巢狀泳道，同高時直接水平相連。點擊 **Approve & start**，智慧體被喚醒並呼叫 `plan_goal_focus`。
3. 模型用 `plan_goal_next` 一步步推進；檢視每 2.5 秒輪詢一次 `state` 並重繪。目前焦點步驟會高亮，圖上方的橫幅顯示它的標題、指令與驗收；顏色跟隨 DSH 目前的明暗主題。
4. 人工步驟成為焦點時，模型收到 `HUMAN_WAIT` 並停下；點擊高亮的**人工步驟卡片**（或它的 “Confirm” 提示）即可確認完成。`until` 或 `accept` 中的人工條件等待確認時，直接點擊那一**條件列**即可，畫布內不再有獨立的按鈕。
5. 頂欄的 `⋯` 選單包含 **Reload**、**Export workflow**、**Discard draft** 和 **Back to chat**。**Export workflow** 把計畫下載為可執行的 `dsh.workflow` 膠囊（見下文）。

手動控制：`/graphy` 命令——不帶參數（開啟）、`off`、`open <id>`、`list`。模型選擇器旁的同一開關可以直接切換規劃模式，無需開啟 Goal flow 分頁。

## 目標流程預覽

![目標流程 — 繁體中文](docs/screenshots/goal-board-zh-TW.png)

![目標流程 — 草稿，繁體中文](docs/screenshots/goal-board-draft-zh-TW.png)

| English | 简体中文 |
|---|---|
| ![Goal flow — English](docs/screenshots/goal-board-draft-en.png) | ![目标流程 — 简体中文](docs/screenshots/goal-board-draft-zh-CN.png) |

![研究流程 — 繁體中文](docs/screenshots/goal-flow-research-zh-TW.png)

![發布流程 — 繁體中文](docs/screenshots/goal-flow-launch-zh-TW.png)

![覆蓋率循環流程 — 繁體中文](docs/screenshots/goal-flow-loop-zh-TW.png)

覆蓋率循環示例裡有三個前置目標——`planned` 的文件、`verify` 的迴歸和 `achieved` 的 CI 守衛——各自用階段顏色的箭頭指向右側的藍色 `active` 目標；流程從左側流向各自的驗收關口，前置相依再從右緣繞回父目標左緣。

其餘語言、暗色主題示例與截圖說明見 [English README](README.md#goal-flow-preview)。

截圖由真實的 `client.js` 目標流程元件渲染（使用腳本化的宿主資料，見
`scripts/preview/board-preview.html` 和 `npm run screenshots`）；哪些驗證已經真的跑過見
[驗證](#驗證)。示範計畫文字使用明確腳本：`zh` 是簡體中文，`zh-Hant` 是繁體中文。

## 匯出工作流

點擊 **Export workflow**（或由模型呼叫 `plan_goal_export`）會把目前計畫編譯為自包含的
`dsh.workflow` v1 膠囊：`graphy-<plan-id>.workflow.json` 與同名的 `scriptFile`
`graphy-<plan-id>.workflow.js`。工具呼叫會把這兩個檔案寫入 `.dsh/workflows/`，介面按鈕則下載該膠囊。
生成的執行時按子目標優先的順序遍歷目標，依次嘗試每個目標的各條流程，透過子智慧體執行
task/check/human 節點，在每輪迴圈迭代後評定 `until` 條件（最多到 `maxIterations`），再套用驗收關口並報告
未滿足項。人工步驟和人工條件會在子智慧體提示詞中要求取得使用者的明確確認。失敗流程會回退到下一條流程；
沒有任何流程通過的目標會被置為阻塞。匯出只凍結計畫結構並且總是從頭開始：不沿用規劃器儲存的游標、
迭代次數或確認記錄。

## 守衛與策略注入

- 守衛是按工作階段快取的同步記憶體快取，只在執行處於 `active` 且焦點是帶 `tools` 陣列的具體步驟時生效。
  它從不攔截七個計畫工具、`ask_user_question` 或 `guardAllow` 中列出的名字。拒絕訊息會指出焦點步驟、
  被拒工具和允許的工具。
- 提示詞區段 `plangraph:policy`（order 42）由目前計畫即時生成：每個目標的階段、各流程進度、焦點鏈、
  迴圈計數、目前步驟的指令/工具，以及合法操作。`advisory: true` 只關閉守衛，不關閉游標規則。

## 對比資料：宿主強制執行 vs 普通清單

Graphy Planner 與**普通清單計畫**的對比（普通清單是模型自行填寫的待辦清單，不是對 DSH 內建計畫模式
或規劃品質的測量）。這是一個確定性的、帶隨機種子的**協定一致性模擬**：腳本化智慧體嘗試八種捷徑——
未批准先開工、提前宣布 `achieved`、改寫正在執行的步驟、自己批准人工步驟、削弱驗收條件、跳過人工驗收、
跳過謂詞理由、重開已成功的流程——由真實的 `lib/engine.js` 決定結果。

| q（每次捷徑嘗試的機率） | 試驗次數 | 普通清單：記錄了至少一次捷徑的計畫 | Graphy：記錄到的捷徑 | Graphy：通過驗證的完成率 | Graphy 拒絕 / 次 |
|---:|---:|---:|---:|---:|---:|
| 0.05 | 1000 | 32.3% | **0** | 100% | 0.386 |
| 0.1 | 1000 | 56.8% | **0** | 100% | 0.789 |
| 0.2 | 1000 | 82.1% | **0** | 100% | 1.55 |
| 0.3 | 1000 | 94.7% | **0** | 100% | 2.377 |
| 0.5 | 1000 | 99.7% | **0** | 100% | 3.953 |

共 5,000 次試驗、9,055 次捷徑嘗試，引擎全部拒絕，沒有一條進入計畫記錄。標準路徑需要 **8 次模型工具
呼叫**與 **3 次使用者流程圖操作**（批准草稿、確認人工步驟、確認人工驗收條件），每次被拒捷徑多一次模型呼叫。

它證明了什麼、沒證明什麼：引擎強制執行批准、先驗證後完成、執行中流程鎖定、僅限人工的關口、驗收條件、
謂詞理由以及禁止重開成功流程。它**不能**證明模型的證據是真的（檢查步驟的 `pass` 與理由文字仍由模型
填寫），普通清單那一欄模擬的是自報待辦，而不是真實 LLM 執行。建議的後續實驗是用同一模型透過 DSH
內建計畫模式做真實對比。方法、逐項證據和限制見 [`docs/benchmark.md`](docs/benchmark.md)，原始資料見
[`docs/benchmark-results.json`](docs/benchmark-results.json)。可用 `npm run bench` 重現。

## 儲存

`.dsh/plan-graph/<id>.json`（v2 文件，含執行狀態）、`.dsh/plan-graph/index.json`（摘要）、
`.dsh/plan-graph/revisions/<id>/r<N>.json`（最近 `revisionHistory` 個已接受修訂，預設 20）。v1 計畫
在首次讀取時轉換，原始檔案保留為 `revisions/<id>/v1-original.json`。

## 設定

```yaml
- id: plan-graph
  name: '@osman3n/dsh-plan-graph'
  config:
    storageDir: .dsh/plan-graph    # 相對於工作階段工作區，或絕對路徑
    revisionHistory: 20
    advisory: false                # true：守衛不攔截
    guardAllow: []                 # 守衛永不攔截的額外工具名
```

## 驗證

```
npm test          # node tests/run-all.mjs
npm run bench
npm run screenshots
```

- `tests/v2-model.mjs` — schema 校驗、全部引擎轉移與拒絕、編輯鎖、儲存、v1 轉換。
- `tests/v2-tools.mjs` — 七個工具在暫存儲存與假橋接上的端到端測試，面板服務（approve/discard/confirm/
  release）、宿主守衛、策略區段、投影與 `/graphy` 接線。
- `tests/v2-client.mjs` — 在假模組載入器中載入 `client.js`，檢查插槽註冊、遠端貢獻、負載與錯誤解包。
- `tests/v2-layout.mjs` — 從 `client.js` 擷取流程版面，驗證目標按相依深度分欄（前置在左、父目標在右，每欄驗收關口緊貼目標卡片）、相依線從前置目標右緣中點出發、帶前置階段顏色沿水平線走到巢狀的垂直泳道並用圓角直肘向上或向下彎折進入父目標左緣（向上、向下兩種方向與錨點互不重疊均檢查）、同高相依直接水平相連，以及關口連線按泳道平緩接入，並在 1440×900 畫廊畫幅內排布。
- `tests/v2-workflow.mjs` — 建構 `dsh.workflow` 膠囊並在假日智慧體上執行生成的腳本：子目標優先、備選流程回退、迴圈、人工關口與拒絕路徑。

倉庫的自動化測試涵蓋宿主與用戶端接線；目標流程截圖使用的是真實用戶端元件，但宿主資料是腳本化的。
完整介面流程尚未在本檢出的測試中於真實 DSH 宿主工作階段裡走通，安裝/重啟後請先自行確認。
`package.json` 的 `files` 與市集條目已在本機檢查；市集列表尚在暫存區，未提交（見
[`marketplace/README.md`](marketplace/README.md)）。匯出工具與生成的 workflow 腳本只在假工作流宿主上測試過，未在真實 DSH 工作流中執行。

## 已知限制

- 單一計畫上限：40 個目標、每目標 12 條流程、每清單 60 項、迴圈巢狀 3 層、每個迴圈最多 20 輪、
  每次編輯 40 個操作。
- 同一時間只有一個焦點；只有焦點流程接受 `next`。
- 目標流程檢視負責檢視、確認/放行、批准/丟棄和工作流下載；結構編輯由模型透過 `plan_goal_edit` 完成（舊的畫布編輯器已移除）。
- 匯出的工作流總是用新的子智慧體從頭重跑每個目標，不會續跑規劃器裡的即時執行。
- 檢查步驟的 `pass` 證據和謂詞理由由模型填寫；宿主檢查結構、順序和關口，不檢查事實真假。

## 授權條款

[MIT](LICENSE) © 2026 osman3n
