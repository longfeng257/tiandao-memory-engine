# 溯微交接 · 剧情连续性与离场人物支线（2026-12-26）

## 1. 当前总目标与验收标准

按场景加载人物和离场 NPC 自主生活可以同时启用。三种状态更新方式都能复查有依据的独立事务，遵守审阅与传播边界。物品、分镜、插叙、人物身份、重逢和提示预算以实际生成提示、保存的账本、历史截止、回滚和自动化回归为验收依据。

本轮已完成原交接 P0-1～P0-4、P1、P2 的本地修复与回归。工作区为 `C:\Users\86198\Desktop\AI\溯微`，HEAD 为 `cc4409b`。本地 `main` 比已记录的 `origin/main`（`402e12d`）领先一个提交。本轮接手时已有 13 个文件被修改，已在其基础上继续完善。下列变更留在工作区，未暂存、提交或推送。未联网刷新远端。

## 2. 已完成改动清单

- **P0-1　场外事务**　`extraction-context.js` 的 `worldExtractionProjection` 和 `WORLD_EXTRACTION_RULE`、`memory-engine.js` 的 `extractStateChanges` 与 `summarizeSingleTurn`、`index.js` 的 `enqueueLiveStateUpdates` 共用区间开始时点的世界人物基准和支线提示。独立逐轮带入截止前档案，保留最新回复资格与各类档案的补缺语义。
- `world-story.js` 的 `worldStoryBaseline`、`worldStoryHints`、`usableTrigger` 和 `scenePriority`，`history-builder.js` 的 `buildChatHistoryReplacement`，`live-archive.js` 的 `normalizeNotes`。按可比期限选择离场事务，限制单人事项与背景长度。正文状态块只补充公开行动和玩家已知待办，不能从可见后果推导私人目标。过滤明确无效的触发语句，同次写入对同一人物、线程和触发引文去重，严重程度不一致时保留重大版本。
- **P0-2　物品**　`memory-engine.js` 的 `itemOwnershipIndex`、`itemOwnershipConflicts`、`restoreConflictingItems`、`applyStateChanges`、`mergeStateLedger`。完整账本发生归属冲突时，只恢复对应实物及原栏位，保留其他有效更新。`index.js` 的总结与重总结路径提示核对。增量冲突仍整批拒绝。
- **P0-3、P1　场景和重逢**　`scene-memory.js` 的 `transition`、`sceneLocations`、`buildSceneContext`、`presenceTimeline`、`reunionNotes`。仅使用快照后的明确动作临时修正地点、参与者和切镜视角，区分检索词与实际出入。`history-builder.js` 用同一参与者名单判断收件人、伏笔与物品。逐轮快照／增量和 L0 重叠时只重放一次出入状态，公开经历另验。
- **P0-4、P1　时序、知情与身份**　`narrative-memory.js` 的 `currentNarrativeRecord`、`stateHasEvidence`、`accessible`、`linkIndex`、`relevantGroups`；`archive-insights.js`、`narrative-view.js` 和 `memory-engine.js` 的焦点、卡片、提示和检索共用当前记录。保留楼层历史，区分发生与获知时间，阻止明确反向结论。仅有唯一授权及本人知情证据才可召回保密经历。
- `character-memory.js` 的 `characterNameIndex`、`state-variables.js` 的 `mergeStateVariables`、`memory-engine.js` 的 `mergeCharacterRecord`。唯一账本名、本名和别名参与伏笔与关系变量解析。只归并 `variables.relationships` 下的直接人物键，保留普通路径、含点键、0、false 和 null。删除最后一个字段会清理空父对象。
- `memory-engine.js` 的 `characterActionLabel`、`buildNarrativeStoryView` 及账本合并和规范化，`index.js` 的人物卡，`ledger-cleanup.js`、`memory-cleanup.js`、`memory-backup.js` 的行动轮次校验。可选 `actionRound` 记录行动依据轮次。离场旧档缺少此值时只标注上次在场或时点未记。
- **P2　预算**　`memory-engine.js` 的 `buildInjectedMemoryPrompt` 和 `history-builder.js` 的 `buildChatHistoryReplacement` 在已知软预算紧张时，先消除无关离场人物的重复标签与空占位，再重新计算可注入内容。保留人物选择和变量值。`index.js` 的预览列出命中、注入、省略、主要人物及变量占用。`README.md` 说明通道差异、触发、物品、时序和预算。
- **测试**　新增 `tests/story-continuity.test.mjs`，仍为未跟踪文件，后续提交请记得包含。更新 `tests/extraction-context.test.mjs`、`tests/narrative-memory.test.mjs`、`tests/scene-memory.test.mjs`、`tests/state-sync.test.mjs`、`tests/world-evolution.test.mjs`、`tests/world-story.test.mjs`。本文件 `HANDOFF.md` 记录实际进度。

## 3. 已运行验证与真实结果

- Node.js v24.22.3。接手时 `npm test` 共 1,590 项，1 项失败。原错误为 `TypeError: Cannot read properties of undefined (reading 'relationships')`。删除最后一个变量后空父对象按既有合同清理，已修正断言，并验证旧对象不被修改。
- 最终 `npm run check` 通过 115 个 JS/MJS 文件；`npm test` 1,603 项全部通过，失败、取消、跳过均为 0。`git diff --check` 通过，新增测试文件也单独检查了空白。日志在被 Git 忽略的 `.zcode/resume-final-check.log`、`.zcode/resume-final.log`。
- `node .zcode/continuity-scope-cc4409b.mjs` 复测私密修船交期。按场景开和关两组，三种路径均有许沧澜、芦荻港、修补旧船。后台两种请求有交期，正文不含未授权交期。公开交期、隐藏动机、审阅、重放和回滚由新增正式测试断言。
- 修复前的 `.zcode/continuity-review-cc4409b.mjs` 预设反向证据能写入，运行到该处会报 `actual: ['narrativeNotes'], expected: []`。原脚本保留；本机另用 `node .zcode/dec26-verified.mjs` 按新预期检查，结果见 `.zcode/resume-cases.log`。1 名玩家加 30 位离场配角、每人 20 个变量、宿主容量 8,192、软目标 5,324 的样例，接手时全量约 6,401，修复后约 4,416，按场景约 1,313。保存人数均为 31，世界说明与线索均保留。估算不含完整预设。
- `npm run benchmark:memory-views` 在 2,000 条合成 L0 上运行成功，地点、关系、世界记录与当前线程的五次中位耗时分别约 47.54、7.89、9.67 毫秒。仅作本机参考。当前无已知失败的正式测试。

## 4. 未完成事项与下一步第一条指令

1. 若继续此批修改，先执行 `git status --short --branch`，核对上述改动和新增测试，再执行 `node --test tests/story-continuity.test.mjs`。无需重新实现已通过的项目。
2. 当前验证使用合成聊天和固定模型响应，尚未接入真实酒馆、付费模型、MVU 或真实存档。如后续安排实机验收，可用独立测试聊天对照三种模式的交期、保密、审阅、切换回复与删楼回退。不要动用户的真实聊天。
3. 用户未要求提交、推送或发布。后续若获授权提交，先复跑 `npm run check`、`npm test`、`git diff --check` 并检查新增测试文件。

## 5. 关键约束与已排雷结论

- 遵守根目录 `AGENTS.md` 的 78～80 轮或约 180K～200K 输入交接约定。Git 全局 ignore 的偶发权限警告不影响本地检查。不要改全局代理、关 TLS 或强推。
- 场景推断是临时的。明确过时、假设、否定、引语与切镜的识别依赖规则，不能保证理解所有自然语言。模型仍需判断真实因果、行动结果与知情范围。正文模式没有安全来源时不推演秘密事项，不放宽 `isTodoKnown` 或角色授权。
- 继续保留玩家不参与的独立支线范围、有效空数组去重、缺失或校验失败补缺、历史截止与审阅决策。不要为此增加付费请求。不要把真实时间、轮数或本地预览当剧情触发。
- 未加载人物仍留在完整存档。MVU 只读，不复制整份变量。预算估算不等于宿主最终用量。遇到只能靠模型推断的边界，在独立合成样例中先验证提示和存档。
