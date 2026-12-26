# 溯微交接 · 长期行为后果已通过本地验收（2026-12-26）

## 1. 当前总目标与验收标准

保留此前的七项连续性修复与消息传播功能，让有原文依据的欠款、补偿、不满和信任变化独立于约定期限按方向和事项持续，逐项核对部分偿付、结清、和解、切镜、备份与回滚后的实际提示和档案。

**当前状态**　工作区为 `C:\Users\86198\Desktop\AI\溯微`。本地 `main` 指向 `186de94`（父提交 `700ca18`），比本地记录的 `origin/main`（`402e12d`）领先四个提交。接手时的 24 个工作区改动已提交到 `700ca18`，随后为带时间和物品条件的伏笔补上首次同时满足时的自然轻提示，提交为 `186de94`。当前仅本文件待更新，未推送，未联网刷新远端。**已通过本地验收，正式测试 1,842/1,842 通过。** 多场景并行和更细的提醒间隔仍未实现。

## 2. 已完成改动清单

### 本轮新增的长期行为后果

- 新文件 `story-consequences.js` 定义 `CONSEQUENCE_RULES`、`normalizeConsequence`、`moneyOutcome`、`attitudeOutcome`、`consequenceTime`、`currentConsequence`、`consequenceAvailable`、展示及身份函数。四种 effect 为 debt、compensation、grievance、trust。独立核对引文、方向、范围、时间、部分履行和实际解除。姓名与另一方分别用归档时唯一的账本键定位，状态不自动写入待办、关系、成长或变量。
- `narrative-memory.js` 的 `normalizeNote`、`identity`、`currentNarrativeRecord`、`consequenceMatcher`、`relevantGroups`、`narrativeHints`、`describe` 接入 `kind=consequence`。复用剧情脉络开关与上限。主体使用 name，对方使用 people 单元素数组，topic 为事项原名。双方同场可提示仍有效的公开结果。主动询问时可查已结清、已和解等结论。私密结果遮蔽旧公开状态，不进入主提示或后台沿名提示。
- `live-archive.js` 的 `normalizeNotes`、`buildLiveArchiveSource`、`noteIdentity` 为单轮提供记录时间，按类型、双方、私密性和时点区分重叠记录。`memory-engine.js` 的 `extractStateChanges` 和 `summarizeSingleTurn` 根据截止前的公开状态档案沿用事项和方向。正文模式沿用 `buildArchiveStateInstruction` 与现有状态块。没有新增网络请求。
- `archive-events.js` 的 `matterIdentity`、`buildArchiveEventIndex` 区分方向和后果。`archive-insights.js` 的 `status`、`noteRow`、`focus`、`timeline`，`narrative-view.js` 的 `narrativeCards`、`renderNarrativeView`，`archive-records.js` 的 `archiveEditFields`、`roundArchiveChanges`，`index.js` 的 `renderNarrativeArchive` 与 `widget-template.js` 接入「档案 → 脉络 → 行为后果」、搜索、历史、焦点、双方时间线和原记录编辑删除。编辑仍校验引文，不能把私密记录改为公开。
- 新文件 `tests/story-consequences.test.mjs` 新增 89 项。另在 `tests/story-continuity.test.mjs` 和 `tests/long-term-ui.test.mjs` 各新增 1 项，合计 91 项。更新 `README.md` 和 `HANDOFF.md`。本机诊断文件 `.zcode/consequence-check.mjs`、`.zcode/consequence-matrix.mjs` 与日志继续由 Git 忽略。

### 上轮新增的消息传播与人物知情功能

- 新文件 `world-delivery.js` 承接原有 `checkDelivery`，增加 `messageFields`、`normalizeRecipients`、`receiptContext`、`receiptClauses`、`versionReceived` 和 `legacyDispatch`。按渠道、内容、送达动作及个人或地区核实原文。处理截短引文、假设、否定、更正、旁观与别名。唯一别名按账本键保存，必要时附原收件称呼 `receivedAs`。新格式仅接受已发生的传播记录。
- `world-story.js` 的 `worldExtractionRule`、`normalizeWorldNotes` 为同一主体和支线增加稳定的 `messageKey` 与 `delivery`。阶段为 `sent`、`in_transit`、`intercepted`、`delivered`、`rumor`、`corrected`。普通客观事件与不同消息分别追踪。`advanceDelivery`、`worldMessageVersions` 在已采用的有效历史中分别重算各方最后收据与传递进度。按获知时间优先，同日无法比较且内容冲突时暂缓该方提示。不会因副本被截获而删除已有认知。
- `world-story.js` 的 `worldStoryRecords` 与 `archive-index-cache.js` 的 `eligible` 排除私密来源和未来快照。`live-archive.js` 的 `noteIdentity` 区分同引文不同收件范围、时间、阶段与内容，避免逐轮来源和 L0 重合时吞掉另一份收据。
- `world-story.js` 的 `worldStoryHints`、`worldProgressForPrompt`、`messagePrompt`，`extraction-context.js` 的 `worldExtractionProjection` 和 `history-builder.js` 的 `buildChatHistoryReplacement` 分开处理后台提取与生成。后台额外的 `messages` 最多 12 项、2,400 字符。主提示只给在场收件人、当前视角或传达地区相应内容，同一消息本次提示内共用临时编号，不公开后台标题、动机和整条引文。
- `world-story.js` 的 `worldEvolutionDetails`、`worldDeliveryOverview`，`index.js` 的 `renderWorldStory`，`archive-insights.js` 的 `timeline`、`worldRow` 以及 `archive-records.js` 的 `archiveEditFields` 负责支线卡片、搜索、人物收件历史与编辑。保留源记录选择器，变更或删除后重新计算范围。
- 新文件 `tests/world-propagation.test.mjs` 增加 65 项测试，`tests/long-term-ui.test.mjs` 增加 1 项卡片、搜索和删除测试。同步更新 `README.md` 与本文件。新增本机诊断 `.zcode/propagation-matrix.mjs`，该目录继续由 Git 忽略。其余交接时已有的修改均保留。

### 本次复核新增改动（接续七项修复）

- `scene-memory.js` 的 `transition`、`unlistedMoves`、`sceneLocations` 和 `buildSceneContext` 处理「阿舟和我一起」等语序、留守、跨楼分队、同伴去未登记地点、人物和地点切镜。续写只将尾句中实际在场的人补进按场景加载的历史账本，尾句不进入检索词。保留玩家单独提及陌生地点时的旧行为。
- `story-clock.js` 新增 `storyTimeMentions`，读取明确的序数日期、公历日期和附带时刻。`place-memory.js` 的 `placeTimeFromEvidence` 和 `normalizePlaceNotes` 对漏填日期的地点状态读取本条引文和唯一出处的同句前文，回忆有多个日期或日期不明时不套用主线时间。保留模型明确给出的日期和原有手工编辑。
- `memory-engine.js` 的 `presentDateClauses`、`matchesElapsedTime`、`ledgerClock` 和 `bodyReviewWindow` 分开核对当前、回忆、否定、期限和不同长度的跳时。阻止还款日误触逾期和短时身体反应清理，允许混合语句中有明确依据的真实跳时。
- `world-story.js` 的 `otherMessage`、`received`、`checkDelivery` 和 `worldEvolutionDetails` 按消息、收件人、地区复核语序、部分送达、否定、更正、传闻和将来送达。`index.js` 的 `renderWorldStory` 与 `archive-insights.js` 的 `worldRow` 只在读取时展示核实后的旧档范围，保留编辑选择器对应的原记录。
- `scene-memory.js` 的 `directQuery` 和 `narrative-memory.js` 的 `relevantGroups` 区分玩家主动查询与自动补充的场景词。避免发现时的人物、地点或近期引文让纯时间伏笔到期后反复触发。玩家可主动查名称、事项或标签。
- 这次扩充 `tests/story-continuity.test.mjs`、`tests/place-memory.test.mjs`、`tests/world-continuity.test.mjs`、`tests/long-term-ui.test.mjs`，共新增 30 项正式测试。同步更新 `README.md`、`HANDOFF.md`。本机新增被忽略的 `.zcode/seven-recheck-budget.mjs`，保留原诊断脚本和报告。
- `narrative-memory.js` 现在把带 `trigger.notBefore` 的复合伏笔视为时间门控项。时间门槛首次跨过且人物、地点、物品、前置事项等条件全部满足时，最多给一条低优先级自然提示。未满足条件、私密记录、已解决事项和预览仍不会触发。`tests/story-continuity.test.mjs` 新增该场景回归，`README.md` 已同步边界说明。
- 接手时的 `history-builder.js`、`memory-plan.js`、`tests/memory-plan.test.mjs` 仅复核，本次没有进一步改动。

### 上次七项工作区改动（基于 bf7da62）

- `scene-memory.js` 的 `transition`、`unlistedMoves`、`sceneLocations`、`recentBody`、`buildSceneContext` 按最近明确位置复核分队、同行和切镜，陌生地点不建档。共用公开正文过滤，排除状态块、私密内容与工具消息。
- `history-builder.js` 的 `buildChatHistoryReplacement` 只给续写场景追加宿主过滤后的可见 AI 尾句，档案、状态与成长召回截止不变。地点按事项选择精简或完整内容。新增 `firstTimeCrossing`，在当前分支读取截止前的有效快照和增量，核对首次到期，不写入预览标记。
- `place-memory.js` 的 `resolveStates`、`buildPlaceAtlas`、`recallPlaces`、`formatPlaceHit`、`placeEventText` 按地点和事项比较故事时间。手改状态不复述冲突旧引文。异历、混合缺失或精度冲突标注先后未明，全部无日期的旧档沿用归档顺序并明示。 `index.js` 的 `renderPlaceArchive` 和注入预览展示状态依据与精简情况。
- `world-story.js` 的 `received`、`checkDelivery`、`normalizeWorldNotes`、`worldProgressForPrompt`、`hintThread`、`worldEvolutionDetails` 按收件人和地区核实送达，未核实范围保存在 `unconfirmedBy` / `unconfirmedIn`。保留寄出事实和审阅决定，不会因移除错误收件人而改为当地公开。
- `memory-engine.js` 的 `ledgerClock`、`reviewDeadlines`、`applyStateChanges`、`mergeStateLedger`、`reviewBodyChanges` 共用主线日期判断，保护约定和身体复查。缺失或被拒的时间不作为人物成长日期。
- `memory-plan.js` 的 `planMemoryInjections` 先给同等优先级的地点现状分配短句，旧状态依赖同一地点和事项的现状。剩余容量再补引文。 `narrative-memory.js` 的 `relevantGroups`、`recallNarrative` 允许首次跨过纯时间条件时最多一条低优先级提醒，混合条件和权限仍须满足。
- 正式回归在 `tests/story-continuity.test.mjs`、`tests/place-memory.test.mjs`、`tests/world-continuity.test.mjs`、`tests/memory-plan.test.mjs`、`tests/long-term-ui.test.mjs`。更新 `README.md` 和本文件 `HANDOFF.md`。未改动上一轮的诊断脚本和原报告。

### 上一轮已提交的改动

以下均已包含在 `bf7da62`（`feat: improve story continuity across scene changes and offstage events`），共 24 个文件，新增 1,150 行，删除 206 行。这里的 P0、P1、P2 沿用上一批编号，勿与第 4 节混淆。

- **P0-1　场外事务**　`extraction-context.js` 的 `worldExtractionProjection` 和 `WORLD_EXTRACTION_RULE`、`memory-engine.js` 的 `extractStateChanges` 与 `summarizeSingleTurn`、`index.js` 的 `enqueueLiveStateUpdates` 共用区间开始时点的世界人物基准和支线提示。独立逐轮带入截止前档案，保留最新回复资格与各类档案的补缺语义。
- `world-story.js` 的 `worldStoryBaseline`、`worldStoryHints`、`usableTrigger` 和 `scenePriority`，`history-builder.js` 的 `buildChatHistoryReplacement`，`live-archive.js` 的 `normalizeNotes`。按可比期限选择离场事务，限制单人事项与背景长度。正文状态块只补充公开行动和玩家已知待办，不能从可见后果推导私人目标。过滤明确无效的触发语句，同次写入对同一人物、线程和触发引文去重，严重程度不一致时保留重大版本。
- **P0-2　物品**　`memory-engine.js` 的 `itemOwnershipIndex`、`itemOwnershipConflicts`、`restoreConflictingItems`、`applyStateChanges`、`mergeStateLedger`。完整账本发生归属冲突时，只恢复对应实物及原栏位，保留其他有效更新。`index.js` 的总结与重总结路径提示核对。增量冲突仍整批拒绝。
- **P0-3、P1　场景和重逢**　`scene-memory.js` 的 `transition`、`sceneLocations`、`buildSceneContext`、`presenceTimeline`、`reunionNotes`。仅使用快照后的明确动作临时修正地点、参与者和切镜视角，区分检索词与实际出入。`history-builder.js` 用同一参与者名单判断收件人、伏笔与物品。逐轮快照／增量和 L0 重叠时只重放一次出入状态，公开经历另验。
- **P0-4、P1　时序、知情与身份**　`narrative-memory.js` 的 `currentNarrativeRecord`、`stateHasEvidence`、`accessible`、`linkIndex`、`relevantGroups`；`archive-insights.js`、`narrative-view.js` 和 `memory-engine.js` 的焦点、卡片、提示和检索共用当前记录。保留楼层历史，区分发生与获知时间，阻止明确反向结论。仅有唯一授权及本人知情证据才可召回保密经历。
- `character-memory.js` 的 `characterNameIndex`、`state-variables.js` 的 `mergeStateVariables`、`memory-engine.js` 的 `mergeCharacterRecord`。唯一账本名、本名和别名参与伏笔与关系变量解析。只归并 `variables.relationships` 下的直接人物键，保留普通路径、含点键、0、false 和 null。删除最后一个字段会清理空父对象。
- `memory-engine.js` 的 `characterActionLabel`、`buildNarrativeStoryView` 及账本合并和规范化，`index.js` 的人物卡，`ledger-cleanup.js`、`memory-cleanup.js`、`memory-backup.js` 的行动轮次校验。可选 `actionRound` 记录行动依据轮次。离场旧档缺少此值时只标注上次在场或时点未记。
- **P2　预算**　`memory-engine.js` 的 `buildInjectedMemoryPrompt` 和 `history-builder.js` 的 `buildChatHistoryReplacement` 在已知软预算紧张时，先消除无关离场人物的重复标签与空占位，再重新计算可注入内容。保留人物选择和变量值。`index.js` 的预览列出命中、注入、省略、主要人物及变量占用。`README.md` 说明通道差异、触发、物品、时序和预算。
- **测试**　新增且已提交 `tests/story-continuity.test.mjs`。更新 `tests/extraction-context.test.mjs`、`tests/narrative-memory.test.mjs`、`tests/scene-memory.test.mjs`、`tests/state-sync.test.mjs`、`tests/world-evolution.test.mjs`、`tests/world-story.test.mjs`。本文件 `HANDOFF.md` 记录实际进度。

## 3. 已运行验证与真实结果

### 长期行为后果最终验收

- Node.js v24.22.3。接手时 `node --test tests/world-propagation.test.mjs tests/long-term-ui.test.mjs` 通过 127/127，`npm run check` 通过 117 个文件，`npm test` 通过 1,750/1,750。新增首批 6 组在旧代码下均失败。另加 128 句对照时有 67 句结果不符，主要涉及否定、转述、代偿与部分还款，现均通过并纳入正式测试。复查时曾出现私密标签误拒 `0 !== 1`、插叙重开旧账、别名重用丢失私下结算，以及转场 `AssertionError [ERR_ASSERTION]: 阿舟离开了。 true !== false`，均已修复。
- `node --test tests/story-consequences.test.mjs` 通过 89/89。最终 `npm run check` 通过 119 个 JS/MJS 文件，`npm test` 通过 1,841/1,841，无失败、跳过或取消。日志为 `.zcode/consequence-final-check.log`、`.zcode/consequence-final-tests.log`。工作区及暂存区 `git diff --check` 通过。测试使用合成聊天、模拟宿主与固定模型返回，未调用真实酒馆、付费模型、MVU 或真实用户存档。
- `node .zcode/consequence-check.mjs` 128 句零偏差。`node .zcode/consequence-matrix.mjs` 按 120 种归档顺序、6 个截止、10 个日期、8 种在场组合、2 种查询通过 115,200 组对照和 480 次实际生成提示与只读检查。2,000 条合成记录的五次中位数为召回 47.32 毫秒、后台提示 40.70 毫秒、面板 69.06 毫秒。日志在 `.zcode/consequence-final-consequence-*.log`。
- 本机重新执行 `node .zcode/propagation-matrix.mjs` 通过 28,800 组、360 次提示，`node .zcode/seven-recheck-budget.mjs` 通过 1,292 组和 1,202 组，`node .zcode/continuity-review-bf7da62.mjs` 表格与原验收表逐行相同，19/19。以上脚本也通过 `node --check`。`npm run benchmark:memory-views` 通过，2,000 条 L0 的地点、关系、世界记录与当前线程中位数为 38.76、5.47、4.80 毫秒，均为本机参考。对应日志在 `.zcode/consequence-final-*.log`。

### 消息传播最终验收

- Node.js v24.22.3。接手时 `npm run check` 通过 115 个脚本，`npm test` 1,684/1,684 通过。新增首批 8 组均能复现原有偏差。后续修复 38 组语句探针中的 20 处偏差，并扩为 40 组正式语句测试。时间精度复测曾出现 `actual: [ [ 'later', [Array], [] ] ], expected: []`，已改为保留同日不可排序的两个候选。另有两处测试调用误用，已按真实面板及状态块接口校正。最后无已知失败。
- 最终 `npm run check` 通过 117 个 JS/MJS 文件，`npm test` 1,750/1,750 通过，失败、取消、跳过均为 0。`git diff --check`、`git diff --cached --check` 通过，两份新文件另查无行尾空白和冲突标记。日志在 `.zcode/propagation-final-check.log` 与 `.zcode/propagation-final-test.log`。
- `node --check .zcode/propagation-matrix.mjs`、`node .zcode/propagation-matrix.mjs` 通过。五条消息全部 120 种排列 × 五个楼层截止 × 六个故事日期 × 八种在场组合，共 28,800 组逐人对照，另有 360 次切镜后的实际提示与无写回检查。2,000 条合成传播记录的五次中位耗时为生成筛选 25.50、后台提示 48.42、卡片汇总 30.76 毫秒。见 `.zcode/propagation-matrix-final.log`。
- `node .zcode/continuity-review-bf7da62.mjs` 的表格与 `.zcode/continuity7-verified.md` 逐行一致，19/19 符合预期。`node .zcode/seven-recheck-budget.mjs` 通过 1,292 组提示与 1,202 组分配检查。`npm run benchmark:memory-views` 通过，2,000 条 L0 的地点、关系、世界记录与当前线程中位数为 42.29、4.73、5.19 毫秒，仅作本机参考。日志分别为 `.zcode/propagation-seven-final.md`、`.zcode/propagation-budget-final.log`、`.zcode/propagation-final-benchmark.log`。
- 测试覆盖正文状态块、独立逐轮、L0、备份恢复、删除、切镜、续写截止、回滚和模拟面板。均用合成聊天、宿主模拟或固定返回值，未接入真实酒馆、付费模型、MVU 或用户存档。

### 本次复核最终验收

- 交接后先提交 `700ca18`，再提交 `186de94`。针对性回归 `node --test tests/story-consequences.test.mjs tests/story-continuity.test.mjs tests/long-term-ui.test.mjs` 通过 229/229，新增复合伏笔测试所在的 `tests/story-continuity.test.mjs` 通过 78/78。
- 最终 `npm run check` 通过 119 个 JS/MJS 文件，`npm test` 通过 1,842/1,842，失败、跳过、取消均为 0。`git diff --check` 和暂存区检查均通过。测试使用合成聊天、宿主模拟和固定模型返回，未接入真实存档、付费模型或网络请求。
- Node.js v24.22.3。接手时原对照 19/19 和七个相关测试文件 208/208 均通过。扩展语序、跨楼、日期和消息样例后，首轮 96 项中有 21 项失败。后续还复现了到期轻提示数量 `2 !== 1`、旧档误认送达，以及时间被拒后仍清理身体状态的 `'' !== '手背反复摩擦后红肿'`。曾因对未知地点处理过宽导致关闭地点档案时 `[]` 与 `['西厢']` 不符。以上均已修复，保留原断言。
- 最终 `npm run check` 通过 115 个 JS/MJS 文件，`npm test` 通过 1,684/1,684，失败、跳过、取消均为 0。`git diff --check` 和 `git diff --cached --check` 均通过。日志保存在 `.zcode/seven-recheck-final-check.log`、`.zcode/seven-recheck-final-test.log`。
- `node .zcode/continuity-review-bf7da62.mjs` 最终连续运行两次，输出相同，与 `.zcode/continuity7-verified.md` 的表格一致，19/19 符合预期。`node --check .zcode/seven-recheck-budget.mjs` 及 `node .zcode/seven-recheck-budget.mjs` 通过。1,292 组实际提示涵盖顺叙、倒叙、同楼和分楼、两项地点状态，606 组发生精简。另有 1,202 组分配检查覆盖三地与必要账本、状态协议。未发现单独注入旧状态或诊断数量不符。
- `npm run benchmark:memory-views` 通过，2,000 条合成 L0 的五次中位数为地点 43.62、关系 5.76、世界记录与当前线程 4.75 毫秒，日志为 `.zcode/seven-recheck-final-benchmark.log`。仅作本机参考。全程使用合成聊天、宿主模拟或固定模型输出，未接入真实酒馆、付费模型、MVU 或用户存档。

### 上次七项验收

- Node.js v24.22.3。接手时复测 19 组，11 组偏差。修复后连续两次执行 `node .zcode/continuity-review-bf7da62.mjs`，完整输出逐行一致，程序核对表格 19/19 符合预期。新结果保存在 [.zcode/continuity7-verified.md](.zcode/continuity7-verified.md)，报告顶部沿用基线问题描述，实际结果看表格。
- `npm run check` 通过 115 个 JS/MJS 文件。`npm test` 通过 1,654/1,654，比基线增加 51 项，失败、取消和跳过均为 0。`git diff --check`、`git diff --cached --check` 均通过。日志为 `.zcode/continuity7-final-check.log`、`.zcode/continuity7-final-test.log`。
- 第一轮全量检查曾有 3 个回归，成长时间两项报 `'清明' !== undefined`，地点面板缺少「当前状态」「此前状态」。已修复日期回填和标签显示，保留旧断言，最终无已知正式测试失败。
- `npm run benchmark:memory-views` 通过，2,000 条合成 L0 五次中位数为地点 35.45、关系 4.70、世界记录及当前线程 5.47 毫秒，见 `.zcode/continuity7-benchmark.log`，仅作本机参考。所有测试使用合成数据、宿主模拟或固定模型返回值，未接入真实酒馆、付费模型、MVU 或真实存档。

### 上轮提交与复查（修复前的基线）

- 提交前重新执行 `node --test tests/story-continuity.test.mjs`，8/8 通过。`npm run check` 通过 115 个 JS/MJS 文件，`npm test` 通过 1,603/1,603，失败、取消、跳过均为 0。`git diff --check`、`git diff --cached --check` 和提交后的 `git diff --check HEAD^ HEAD` 均通过。
- 在本机保留了 [复现脚本](.zcode/continuity-review-bf7da62.mjs) 和 [完整对照报告](.zcode/continuity-review-bf7da62.md)。脚本以合成聊天、固定提取结果调用插件实际的归档、账本合并和生成提示函数。通过 `node --check .zcode/continuity-review-bf7da62.mjs`，两次运行报告逐行一致。19 行对照中有 11 行与建议预期不同、8 行符合预期，包含同类变体和对照组。脚本输出「可复现」时仍可正常退出，务必查看表格。
- 复查时关闭了外部检索和嵌入请求。场景组开启剧情脉络与支线审阅，地点组开启地点档案。未接入真实酒馆、付费模型、MVU 或用户存档。第 4 节标明了可直接复现的逻辑问题、刻意模拟模型错填的防错测试和体验建议。
- `.zcode/` 已被 Git 忽略，脚本和报告仅保存在本机。若换机器或清理过该目录，按第 4 节的输入和验收标准直接在 `tests/` 重建样例，不依赖旧脚本。报告为提交时的基线，复测时以脚本当前输出为准。

### 上一批修复记录（供追溯）

- Node.js v24.22.3。接手时 `npm test` 共 1,590 项，1 项失败。原错误为 `TypeError: Cannot read properties of undefined (reading 'relationships')`。删除最后一个变量后空父对象按既有合同清理，已修正断言，并验证旧对象不被修改。
- 最终 `npm run check` 通过 115 个 JS/MJS 文件；`npm test` 1,603 项全部通过，失败、取消、跳过均为 0。`git diff --check` 通过，新增测试文件也单独检查了空白。日志在被 Git 忽略的 `.zcode/resume-final-check.log`、`.zcode/resume-final.log`。
- `node .zcode/continuity-scope-cc4409b.mjs` 复测私密修船交期。按场景开和关两组，三种路径均有许沧澜、芦荻港、修补旧船。后台两种请求有交期，正文不含未授权交期。公开交期、隐藏动机、审阅、重放和回滚由新增正式测试断言。
- 修复前的 `.zcode/continuity-review-cc4409b.mjs` 预设反向证据能写入，运行到该处会报 `actual: ['narrativeNotes'], expected: []`。原脚本保留；本机另用 `node .zcode/dec26-verified.mjs` 按新预期检查，结果见 `.zcode/resume-cases.log`。1 名玩家加 30 位离场配角、每人 20 个变量、宿主容量 8,192、软目标 5,324 的样例，接手时全量约 6,401，修复后约 4,416，按场景约 1,313。保存人数均为 31，世界说明与线索均保留。估算不含完整预设。
- `npm run benchmark:memory-views` 在 2,000 条合成 L0 上运行成功，地点、关系、世界记录与当前线程的五次中位耗时分别约 47.54、7.89、9.67 毫秒。仅作本机参考。当前无已知失败的正式测试。

## 4. 未完成事项与下一步第一条指令

### 下一次接手

1. 阅读根目录 `AGENTS.md`、本文件和对应关键文件。执行 `git status --short --branch` 和 `git log -2 --oneline`，核对 24 个已跟踪修改和 4 个新文件。保留用户新增改动。若用户明确要求提交，别遗漏 `world-delivery.js`、`tests/world-propagation.test.mjs`、`story-consequences.js` 与 `tests/story-consequences.test.mjs`。
2. 七项复核、消息传播和长期行为后果已通过本地验收，无已知失败项。需要针对性重验时先执行 `node --test tests/story-consequences.test.mjs tests/story-continuity.test.mjs tests/long-term-ui.test.mjs`，再跑全量。若用户要求实机验收，使用独立测试聊天，核对模型实际返回的事项名、双方姓名和逐字引文，不接触真实存档。
3. 后续由用户选择多场景并行或伏笔自然回收。尚未增加持久化行程系统、跨主体自动并信或伏笔提醒间隔。不要自动提交或推送。

### 七项原始复现与验收标准（均已通过，以下为修复前现象）

**场景共用样例**　阿青和阿舟在客栈，铜印在阿舟身上，许沧澜在芦荻港。第 1 天发出的驿报已于第 2 天送达，目前第 3 天。开市消息只传到客栈，停航消息只传到芦荻港，改道消息只给阿舟。铜印伏笔要求随身物品在场。检查 `plan.injections` 中的 `world` 和 `narrative`，避免把原始聊天里的旧字句算作插件额外召回。

#### P0-1　分队、转场与未登记地点

- 「阿舟留在客栈，我走进芦荻港。」错误注入停航、改道和铜印伏笔。换成「我走进芦荻港，阿舟留在客栈。」则只注入停航。「我独自走进听雨阁。」中的听雨阁未登记时，仍注入开市、改道和铜印伏笔。
- `scene-memory.js` 的 `sceneLocations` 保存了个人位置，但主角转场后没有统一复核明确留在原地的人。按人物保留最后明确位置，完成本段动作解析后再核对当前视角、在场者、收件人和随身物条件。未知目的地可临时待定，明确离场和独行仍然生效，避免自动新建地点。
- **验收**　两种语序都只带停航；独自进入陌生地点时上述三项均不带；明确同行到港仍带停航、改道和铜印伏笔。保留否定、假设、转述、引语、切镜、重逢与同名消歧对照。临时计算不改原账本。

#### P0-2　续写时读到上一句的实际转场

- AI 尾句为「阿青独自走进芦荻港。」手动发送「继续。」只补停航；点击续写 `continue` 却补客栈开市、改道和铜印伏笔。
- `history-builder.js` 中 `narrativeEnd` 同时限制档案和场景正文。建议仅给临时场景判定传入宿主过滤后的最后一条可见 AI 正文。检查 `host-prompt.js`、`index.js` 的 `refreshPromptInjection` 与 `scene-memory.js` 的 `recentBody`，确保旧用户句不会排到尾句之后。
- **验收**　两条路径对本例都只补停航，AI 尾句保持最后一条且不重复。不得放开尾楼的状态块、未生效档案、隐藏内容和角色私密权限。回归 `continue`、`impersonate`、Swipe、删楼、重生成及 `tests/history-builder.test.mjs`。

#### P0-3　插叙不能覆盖地点现状

- 同一芦荻港、同一 `stateKey=通航`，先写第 8 天全面恢复通航，再回忆第 2 天封航。生成提示将复航标为「历史状态，已被更新」，把封航标为「最新记录」。顺叙对照正常。
- `place-memory.js` 的 `buildPlaceAtlas` 目前按归档顺序覆盖 `isCurrent`。先按历史截止筛选来源，再用 `story-clock.js` 的 `compareStoryTime` 对比可比的发生时间，同一时点再比较楼层。不可比时保留出处并标注不确定，显式手工修订单独处理。
- **验收**　倒叙和顺叙均以第 8 天复航为现状，第 2 天封航仍可作为历史查看。地点档案、`recallPlaces`、`formatPlaceHit` 与实际提示一致，回滚、删楼、同名异地和手工编辑不串档。补 `tests/place-memory.test.mjs`。

#### P1-1　消息送达校验（模拟模型错填）

- 原文明示「阿舟尚未收到」「驿报仍在途中」「驿报被截获」时，故意让模型字段返回 `knownBy: ['阿舟']` 和驿报渠道，三种都会被接受并注入。明确「阿舟已收到」为应正常注入的对照。
- 在 `world-story.js` 的 `normalizeWorldNotes`、`scenePriority` 与 `live-archive.js` 中按同一事件、同一收件人核验送达依据。区分发件对象、实际收件人及传达区域。冲突时保留有据的寄出事实，对收件资格待核实，不能通过删除限制把消息公开。
- **验收**　前三例不赋予阿舟知情，确收例照常召回。增加多人部分收到、后续补送、不同地区、已审阅记录和历史回退测试。该组验证本地防错能力，无法由此推断真实模型犯错频率。

#### P1-2　保护主线时间和到期约定（模拟模型错填）

- 第 3 天有第 4 天到期的「归还船款」。对白「如果到了第5天，还没钱怎么办？」若模型返回第 5 天，账本会前跳且待办变为 `expired`。回忆第 2 天并误填该日期会使主线倒退。全量与增量都已复现。
- 检查 `memory-engine.js` 的 `applyStateChanges`、`mergeStateLedger`、`reviewBodyChanges`，以及 `todo-memory.js` 的 `expireTodosByStoryTime`。在触发过期或身体状态清理之前，共用当前时间的依据判断。区分假设、计划、回忆、真实跳时和明确回溯。
- **验收**　假设和回忆两例均保持第 3 天、还款仍在待办；正文明确「现在是第5天，风停了。」则正常前进，按现有规则到期。三种更新方式结果一致，保留合法回溯和不可比较日期的原有保护。

#### P1-3　软预算先保留地点现状

- 合成十轮，前五轮只有阶段摘要，最近五轮每条 AI 回复填充 804 字。上下文容量 8,192 时只留下标为过时的「封航」，较长的「全面恢复通航」被省略；16,384 时两条都保留。容量为本例对照值，不代表固定阈值。
- `history-builder.js` 按楼层组装地点，`memory-plan.js` 的 `planMemoryInjections` 对同优先级候选优先保留短条目。建议按地点与事项先保留现状短句，再考虑引文和旧状态。
- **验收**　在本例较小容量下也能读到复航；若连现状都放不下，不应孤立保留同事项的过时结论。较大容量仍可回看历史，诊断预览准确反映省略项。不牺牲必需账本、状态协议和原文兜底。

#### P2　纯时间伏笔的自然提醒（体验建议）

- 「密匣须等到第3天才可开启。」仅设置 `trigger.notBefore`。原引文离开近期窗口后，第 3 天发送「继续。」没有提示，点名密匣才有提示；第 2 天点名也不触发，符合预期。
- `narrative-memory.js` 的 `relevantGroups` 虽检查时间门槛，仍要求话题命中或人物、物品、地点条件。考虑首次跨过时间门槛时给一次低优先级提醒，避免重复刷屏。混合条件仍须全部满足。
- **验收**　提前不触发，到期时可自然提示，不能自动开匣、预写结果或强推剧情。反复预览不消耗提示，回档与换分支按有效历史重算。

### 四个后续发展方向

1. **多场景并行**　分别维护人物的当前位置、同行者、目的地与在途状态。切换视角后各组按自己的行程延续，重逢时只合并有依据的见闻。先用 P0-1、P0-2 验证单场景判定。
2. **消息传播与认知差异（已通过本地验收）**　沿同一消息追踪寄出、在途、送达、截获、误传和澄清。分别记录客观进展与各人物所知，允许不同角色暂时持有冲突认知，不因同场或听人提及就同步秘密。
3. **长期行为后果（已通过本地验收）**　区分约定期限与后果持续时间。失约后，原承诺可过期，已有证据支持的欠款、不满或信任变化仍可持续。还款、补偿或和解后按证据更新，不自动推断人物态度。
4. **伏笔和未完成剧情的自然回收**　结合时间、地点、在场人物、物品与前置事件筛选未结事项。设置提醒间隔，已经解决、失效或没有知情资格的内容不重复提示，把选择和结果留给玩家与正文。

## 5. 关键约束与已排雷结论

- 后果按主体、对方、事项、影响类型分别归档。约定过期本身不构成欠款或态度变化。核对原文措辞依赖模型与本地规则，代词、同一对当事人的多笔同名款项、跨句因果、未标日期的回忆和不明确的代偿仍可能漏记或混淆。不能把原约定期限当后果期限，不由部分履行计算余额。私密后果仅供查档。此规则只管新增的后果提示，不清改旧聊天、摘要或其他独立记录。
- 用户要求避免在命令输出里打印含凭据字段的配置、请求体、环境变量或疑似密钥的字符串。测试日志保存在本地，按需只提取汇总及脱敏后的失败摘要。

- 传播只能根据有据的记录重算。同一主体、支线、消息名才合并版本。旧档没有消息名时不猜测对应的新消息。人物确收与当地传播分开，不能将个人在某城收信视为全城收到。自然语言判断仍有局限，尤其是引文缺少主语、渠道或完整内容时可能漏认。主提示筛选不改写原始聊天和历史摘要。

- 本轮改动仍在工作区。不要重复提交 `bf7da62` 或擅自推送、发布。若后续进行实机验收，使用独立测试聊天，不动真实存档。
- 遵守根目录 `AGENTS.md` 的 78～80 轮或约 180K～200K 输入交接约定。Git 全局 ignore 的偶发权限警告不影响本地检查。不要改全局代理、关 TLS 或强推。
- 场景推断是临时的。明确过时、假设、否定、引语与切镜的识别依赖规则，不能保证理解所有自然语言。模型仍需判断真实因果、行动结果与知情范围。正文模式没有安全来源时不推演秘密事项，不放宽 `isTodoKnown` 或角色授权。
- 继续保留玩家不参与的独立支线范围、有效空数组去重、缺失或校验失败补缺、历史截止与审阅决策。不要为此增加付费请求。不要把真实时间、轮数或本地预览当剧情触发。
- 未加载人物仍留在完整存档。MVU 只读，不复制整份变量。预算估算不等于宿主最终用量。遇到只能靠模型推断的边界，在独立合成样例中先验证提示和存档。
