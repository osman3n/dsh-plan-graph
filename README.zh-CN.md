# Graphy Planner

[English](README.md) | [简体中文](README.zh-CN.md) | [繁體中文](README.zh-TW.md)

![目标流程 — 简体中文](docs/screenshots/goal-board-zh-CN.png)

一个面向 [DeepSeek Harness](https://github.com/deepseek-ai/DeepSeek-Harness)（DSH）的**可视化规划器**。
Graphy Planner 给智能体一份可执行的多维计划，也给你一块简单的**目标流程**来掌控它：目标按阶段推进，
每个目标可以有多条备选流程，流程可以循环直到条件满足，而目标只有在**验收条件**全部通过后才会
变成 `achieved`。哪些操作合法由宿主决定，而不是靠模型自觉。

0.4.7 把依赖连线改成**实心、流程图式的连接线**：每条箭头从前置目标的**右缘中点**出发，保持该前置目标的阶段颜色，先水平走到父目标卡片左侧专属窄槽中的独立垂直泳道，再以圆角直肘向上或向下弯折，最后水平带箭头进入父目标的左缘。同一父目标的兄弟前置目标按嵌套次序分配泳道，互不交叉；前置目标与父目标同高时直接水平相连。0.4.6 曾把目标卡片从单一终点列改为按依赖深度排列的**目标列**：没有前置依赖的目标在最左列，每个父目标比它的前置目标再右移一列，互不依赖的目标留在左侧。每张目标卡片前仍紧贴着自己的验收关口，该目标所在行的流程仍从左侧起点一路走到这个关口。前置依赖箭头现在从**前置目标的右缘**出发，并使用前置目标的阶段颜色——灰（`planned`）、蓝（`active`）、橙（`verify`）、绿（`achieved`）、红（`blocked`）、暗色（`dropped`）——看颜色就知道这份输入进行到哪一步。每个前置目标都有一条独立的箭头，穿过父目标卡片左侧专属的窄槽，带箭头进入父目标的左缘。覆盖率循环示例现在有三个前置目标共同指向右侧的蓝色 active 目标：`planned` 的文档目标、`verify` 的回归目标，以及 `achieved` 的 CI 守卫目标。0.4.5 曾让目标流程的连线读起来是一张连续的图，而不是一组折角：每条流程以自己的高度进入验收关口，已经对齐的流程直接水平穿过，偏高或偏低的流程则沿关口圆角内侧的平缓曲线滑入。当时所有验收关口共用一列，目标卡片排在右侧同一条**终点列**，无论一条流程有多少步骤，各行都保持对齐。父子依赖改为各自独立的平滑曲线：分别从子目标左下缘出发，在目标列前的窄槽内弯过，并以各自的箭头锚点进入父目标左下缘；同一父目标的子目标不再共用垂直主干，而是用略不同的弧度彼此分开。点阵画布底色已移除，卡片描边更清晰。0.4.4 把验收关口与目标卡片对齐成列。0.4.3 把循环画成框内从最后一步回到第一步左侧的紫色返回箭头，并让所有指向目标卡片的连线（包括父子依赖）都从左侧接入。0.4.2 把 **Graphy Planner** 开关放回模型选择器旁，给父目标连线加上箭头与目标名称，把图例移到画布外的固定条，并在预览画廊新增一个包含循环迭代与依赖目标的覆盖率提升流程。0.4.1 把目标卡片移到流程泳道末端，改用 DSH 的明暗主题设计变量并精简头部。0.4.0 加入了真正的流程图视图与可运行的 `dsh.workflow` 导出。0.3.0 是 v2 重写版：旧的步骤图画布已换成目标模型 + 目标流程标签页。

## 安装

需要 Node 22 或更高版本，以及带插件市场或 `dsh plugin` 的 DSH。运行时没有第三方依赖。

- **插件市场：** 打开 DSH → **Plugins** → **Plugin Market** → **Discover**，找到
  **Graphy Planner**，安装后新开一个会话。
- **从 GitHub 安装：**

  ```powershell
  dsh plugin --profile desktop add github:osman3n/dsh-plan-graph
  ```

  安装或更新后重启 DSH，让宿主重新加载模块。
- **本地检出（开发）：**

  ```powershell
  dsh plugin --profile desktop add "link:C:/Users/osman_lam/Projects/Basic/plugins/plan-graph"
  ```

插件在会话视图栏注册 **Goal flow** 标签页，在模型选择器旁注册 **Graphy Planner** 开关，并提供七个面向模型的 `plan_goal_*` 工具。开关用于开启或关闭规划模式（与 `/graphy` 和 `/graphy off` 命令相同），其状态来自会话投影；它不会弹出对话框。没有提交过计划的会话不会受到任何改变。

## v2 模型一览

```
Plan
├─ Goal  g1  "Ship the import fix"      stage: planned | active | verify | achieved | blocked | dropped
│   ├─ accept: [check tests-pass, human "I reviewed the PR"]
│   ├─ Flow f1 "main path"   items: Step(read) → Loop(l1: Step(fix) … until tests-pass, max 5) → Step(open PR)
│   └─ Flow f2 "hotfix path" items: Step(patch) → Step(verify)        (alternative route to the same goal)
└─ Goal  g2  "Update the changelog"      parent: g1
```

- **阶段**是一个小状态机：`planned → active → verify → achieved`，另有需要填写原因的 `blocked`
  和 `dropped` 两个出口。只有处于 `verify` 且验收通过，才能变成 `achieved`。
- **流程**是达成同一目标的不同路线。可以有多条流程同时存在，但运行只有一个**焦点**，只有焦点流程接受
  `next`。失败流程可以重启，成功流程会让目标进入 `verify`。
- **步骤**分 `task`、`check`、`human` 三种，可带可选的 `acceptance` 说明和 `tools` 允许列表。步骤处于
  焦点时，宿主工具守卫会拒绝列表之外的工具（七个计划工具和 `ask_user_question` 永不被拦截）。
- **循环**重复其步骤直到所有 `until` 条件成立（`check` 看检查步骤是否通过，`predicate` 需模型给出
  理由，`human` 需在流程图上确认），最多 `maxIterations` 轮。
- **验收**要求每个验收条件和每个子目标都满足；拒绝时会说明缺少什么。

完整字段和所有状态迁移见 [`docs/protocol-v2.md`](docs/protocol-v2.md)，设计理由见
[`docs/design-v2-goal-model.md`](docs/design-v2-goal-model.md)。

## 工具（宿主，面向模型）

| 工具 | 作用 |
|---|---|
| `plan_goal_submit` | 提交或修订草稿计划 `{title, meta?, goals}`。草稿会被替换；上一轮结束后会开始新的修订号。 |
| `plan_goal_read` | 读取当前计划：流程图数据、当前焦点以及现在可以做什么。 |
| `plan_goal_focus` | 把焦点放到某个目标的流程上（`idle`/`active`/`failed`），激活或重启它。 |
| `plan_goal_next` | 推进焦点步骤：`pass` 或 `fail`，附带 `evidence`（谓词条件还要 `justification`）。 |
| `plan_goal_edit` | 原子地应用最多 40 个编辑操作（`add_goal`、`update_goal`、`remove_goal`、`add_flow`、`update_flow`、`remove_flow`、`add_item`、`update_item`、`remove_item`）。 |
| `plan_goal_stage` | 把目标改为 `blocked`、`dropped`，或从 `verify` 改为 `achieved`。 |
| `plan_goal_export` | 把当前计划编译为自包含的 `dsh.workflow` v1 胶囊（写入 `.dsh/workflows/graphy-<id>.workflow.json` 和 `.workflow.js`），可交给 DSH 工作流执行器运行。 |

**没有** `plan_goal_confirm` 和 `plan_goal_release`：确认人工条件、放行人工步骤只能由用户在流程图上完成。

拒绝是普通结果 `{ok:false, code, message, details?}`，代码包括：`NO_PLAN`、`INVALID_MODEL`、
`INVALID_EDIT`、`NOT_APPROVED`、`FINISHED`、`BUSY`、`NO_FOCUS`、`UNKNOWN_TARGET`、
`ILLEGAL_TRANSITION`、`ACCEPTANCE_UNMET`、`CHILDREN_UNFINISHED`、`NEEDS_REASON`、
`NEEDS_JUSTIFICATION`、`HUMAN_WAIT`、`LOCKED`、`NOT_HUMAN_CONDITION`、`NOT_HUMAN_STEP`、`WORKFLOW_INVALID`、`NO_WORKSPACE`、`STORE_WRITE`。

## 使用流程

1. 模型调用 `plan_goal_submit`，计划作为**草稿**附加到会话；此时 `focus`、`next`、`stage` 会被
   `NOT_APPROVED` 拒绝。
2. 打开 **Goal flow** 标签页：整个视图是一张流程图——每个目标占一行，流程从左到右进入它自己的验收关口，紧接着是目标卡片。目标卡片按依赖深度分列：被其他目标依赖的前置目标在左列，父目标比它的前置目标右移一列，没有前置依赖的目标留在最左列。每行的备选流程从左侧起点出发，分成上下堆叠的步骤框与虚线循环框（框内列出 `until` 条件，并有紫色返回箭头从最后一步回到第一步左侧）。所有进入目标卡片的连线都从左侧接入：验收关口从左中点或流程自身泳道的高度并入（多条流程汇入时限制在关口圆角内侧）；前置依赖线从**前置目标的右缘中点**出发，使用该前置目标的阶段颜色，沿水平线走到父目标卡片左侧专属窄槽中的垂直泳道，再通过圆角直肘向上或向下弯折，最后水平带箭头进入父目标左缘；兄弟前置目标使用互不交叉的嵌套泳道，同高时直接水平相连。点击 **Approve & start**，智能体被唤醒并调用 `plan_goal_focus`。
3. 模型用 `plan_goal_next` 一步步推进；视图每 2.5 秒轮询一次 `state` 并重绘。当前焦点步骤会高亮，图上方的横幅显示它的标题、指令与验收；颜色跟随 DSH 当前的明暗主题。
4. 人工步骤成为焦点时，模型收到 `HUMAN_WAIT` 并停下；点击高亮的**人工步骤卡片**（或它的 “Confirm” 提示）即可确认完成。`until` 或 `accept` 中的人工条件等待确认时，直接点击那一**条件行**即可，画布内不再有独立的按钮。
5. 顶栏的 `⋯` 菜单包含 **Reload**、**Export workflow**、**Discard draft** 和 **Back to chat**。**Export workflow** 把计划下载为可运行的 `dsh.workflow` 胶囊（见下文）。

手动控制：`/graphy` 命令——不带参数（开启）、`off`、`open <id>`、`list`。模型选择器旁的同一个开关可以直接切换规划模式，无需打开 Goal flow 标签页。

## 目标流程预览

![目标流程 — 简体中文](docs/screenshots/goal-board-zh-CN.png)

![目标流程 — 草稿，简体中文](docs/screenshots/goal-board-draft-zh-CN.png)

| English | 繁體中文 |
|---|---|
| ![Goal flow — English](docs/screenshots/goal-board-draft-en.png) | ![目標流程图 — 繁體中文](docs/screenshots/goal-board-zh-TW.png) |

![研究流程 — 简体中文](docs/screenshots/goal-flow-research-zh-CN.png)

![发布流程 — 简体中文](docs/screenshots/goal-flow-launch-zh-CN.png)

![覆盖率循环流程 — 简体中文](docs/screenshots/goal-flow-loop-zh-CN.png)

覆盖率循环示例里有三个前置目标——`planned` 的文档、`verify` 的回归和 `achieved` 的 CI 守卫——各自用阶段颜色的箭头指向右侧的蓝色 `active` 目标；流程从左侧流向各自的验收关口，前置依赖再从右缘绕回父目标左缘。

其余语言、暗色主题示例与截图说明见 [English README](README.md#goal-flow-preview)。

截图由真实的 `client.js` 目标流程组件渲染（使用脚本化的宿主数据，见
`scripts/preview/board-preview.html` 和 `npm run screenshots`）；哪些验证已经真实跑过见
[验证](#验证)。演示计划文本使用明确脚本：`zh` 是简体中文，`zh-Hant` 是繁体中文。

## 导出工作流

点击 **Export workflow**（或由模型调用 `plan_goal_export`）会把当前计划编译为自包含的
`dsh.workflow` v1 胶囊：`graphy-<plan-id>.workflow.json` 与同名的 `scriptFile`
`graphy-<plan-id>.workflow.js`。工具调用会把这两个文件写入 `.dsh/workflows/`，界面按钮则下载该胶囊。
生成的运行时按子目标优先的顺序遍历目标，依次尝试每个目标的各条流程，通过子智能体执行
task/check/human 节点，在每轮循环迭代后评定 `until` 条件（最多到 `maxIterations`），再应用验收关口并报告
未满足项。人工步骤和人工条件会在子智能体提示词中要求取得用户的明确确认。失败流程会回退到下一条流程；
没有任何流程通过的目标会被置为阻塞。导出只冻结计划结构并且总是从头开始：不沿用规划器保存的游标、
迭代次数或确认记录。

## 守卫与策略注入

- 守卫是按会话缓存的同步内存缓存，只在运行处于 `active` 且焦点是带 `tools` 数组的具体步骤时生效。
  它从不拦截七个计划工具、`ask_user_question` 或 `guardAllow` 中列出的名字。拒绝消息会指出焦点步骤、
  被拒工具和允许的工具。
- 提示词区段 `plangraph:policy`（order 42）由当前计划实时生成：每个目标的阶段、各流程进度、焦点链条、
  循环计数、当前步骤的指令/工具，以及合法操作。`advisory: true` 只关闭守卫，不关闭游标规则。

## 对比数据：宿主强制执行 vs 普通清单

Graphy Planner 与**普通清单计划**的对比（普通清单是模型自行填写的待办清单，不是对 DSH 内置计划模式
或规划质量的测量）。这是一个确定性的、带随机种子的**协议一致性模拟**：脚本化智能体尝试八种捷径——
未批准先开工、提前宣布 `achieved`、改写正在运行的步骤、自己批准人工步骤、削弱验收条件、跳过人工验收、
跳过谓词理由、重开已成功的流程——由真实的 `lib/engine.js` 决定结果。

| q（每次捷径尝试的概率） | 试验次数 | 普通清单：记录了至少一次捷径的计划 | Graphy：记录到的捷径 | Graphy：通过验证的完成率 | Graphy 拒绝 / 次 |
|---:|---:|---:|---:|---:|---:|
| 0.05 | 1000 | 32.3% | **0** | 100% | 0.386 |
| 0.1 | 1000 | 56.8% | **0** | 100% | 0.789 |
| 0.2 | 1000 | 82.1% | **0** | 100% | 1.55 |
| 0.3 | 1000 | 94.7% | **0** | 100% | 2.377 |
| 0.5 | 1000 | 99.7% | **0** | 100% | 3.953 |

共 5,000 次试验、9,055 次捷径尝试，引擎全部拒绝，没有一条进入计划记录。标准路径需要 **8 次模型工具
调用**和 **3 次用户流程图操作**（批准草稿、确认人工步骤、确认人工验收条件），每次被拒捷径多一次模型调用。

它证明了什么、没证明什么：引擎强制执行批准、先验证后完成、运行中流程锁定、仅限人工的关口、验收条件、
谓词理由以及禁止重开成功流程。它**不能**证明模型的证据是真的（检查步骤的 `pass` 与理由文字仍由模型
填写），普通清单那一列模拟的是自报待办，而不是真实 LLM 运行。建议的后续实验是用同一模型通过 DSH
内置计划模式做真实对比。方法、逐项证据和限制见 [`docs/benchmark.md`](docs/benchmark.md)，原始数据见
[`docs/benchmark-results.json`](docs/benchmark-results.json)。可用 `npm run bench` 复现。

## 存储

`.dsh/plan-graph/<id>.json`（v2 文档，含运行状态）、`.dsh/plan-graph/index.json`（摘要）、
`.dsh/plan-graph/revisions/<id>/r<N>.json`（最近 `revisionHistory` 个已接受修订，默认 20）。v1 计划
在首次读取时转换，原始文件保留为 `revisions/<id>/v1-original.json`。

## 配置

```yaml
- id: plan-graph
  name: '@osman3n/dsh-plan-graph'
  config:
    storageDir: .dsh/plan-graph    # 相对会话工作区，或绝对路径
    revisionHistory: 20
    advisory: false                # true：守卫不拦截
    guardAllow: []                 # 守卫永不拦截的额外工具名
```

## 验证

```
npm test          # node tests/run-all.mjs
npm run bench
npm run screenshots
```

- `tests/v2-model.mjs` — schema 校验、全部引擎迁移与拒绝、编辑锁、存储、v1 转换。
- `tests/v2-tools.mjs` — 七个工具在临时存储和假桥接上的端到端测试，面板服务（approve/discard/confirm/
  release）、宿主守卫、策略区段、投影和 `/graphy` 接线。
- `tests/v2-client.mjs` — 在假模块加载器中加载 `client.js`，检查槽位注册、远端贡献、载荷和错误解包。
- `tests/v2-layout.mjs` — 从 `client.js` 提取流程布局，校验目标按依赖深度分列（前置在左、父目标在右，每列验收关口紧贴目标卡片）、依赖线从前置目标右缘中点出发、带前置阶段颜色沿水平线走到嵌套的垂直泳道并用圆角直肘向上或向下弯折进入父目标左缘（向上、向下两种方向与锚点互不重叠均检查）、同高依赖直接水平相连，以及关口连线按泳道平缓接入，并在 1440×900 画廊画幅内排布。
- `tests/v2-workflow.mjs` — 构造 `dsh.workflow` 胶囊并在假日智能体上运行生成的脚本：子目标优先、备选流程回退、循环、人工关口和拒绝路径。

仓库的自动化测试覆盖宿主与客户端接线；目标流程截图使用的是真实客户端组件，但宿主数据是脚本化的。
完整界面流程尚未在本检出的测试中于真实 DSH 宿主会话里走通，安装/重启后请先自行确认。
`package.json` 的 `files` 和市场条目已在本地检查；市场列表尚在暂存区，未提交（见
[`marketplace/README.md`](marketplace/README.md)）。导出工具与生成的 workflow 脚本只在假工作流宿主上测试过，未在真实 DSH 工作流中运行。

## 已知限制

- 单计划上限：40 个目标、每目标 12 条流程、每列表 60 项、循环嵌套 3 层、每个循环最多 20 轮、
  每次编辑 40 个操作。
- 同一时间只有一个焦点；只有焦点流程接受 `next`。
- 目标流程视图负责查看、确认/放行、批准/丢弃和工作流下载；结构编辑由模型通过 `plan_goal_edit` 完成（旧的画布编辑器已移除）。
- 导出的工作流总是用新的子智能体从头重跑每个目标，不会续跑规划器里的实时运行。
- 检查步骤的 `pass` 证据和谓词理由由模型填写；宿主检查结构、顺序和关口，不检查事实真假。

## 许可证

[MIT](LICENSE) © 2026 osman3n
