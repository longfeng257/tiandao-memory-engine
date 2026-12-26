# 溯微交接 · 多场景的地点消歧、在场名单与伏笔复核（2026-12-26）

## 1. 当前总目标与验收标准

先完成伏笔提醒间隔，再完成多场景并行。以实际生成提示、人物档案、截止快照和回滚中的在场人员、行程、消息、物品与伏笔一致为通过条件。保留原有知情限制、消息传播、长期后果和连续性回归。

本轮从干净的 `main`、`3e28b77` 接手，无旧改动需要先提交。原功能提交为 `77c0fb5`。本轮完成本地复核和修复，未刷新远端、推送或发布。最新提交请以 `git log -2 --oneline` 为准。

## 2. 已完成改动清单

### 本轮复核与修复（基于 3e28b77）

- `scene-memory.js` 的 `sceneArchive`、`sceneLocations`、`settleScene`、`buildSceneContext` 统一预览与归档使用的公开地点和剧情脉络地名。结算只看当前区间之前的有效来源。用可定位的别称或完整路径保存行程与镜头，展示名称可相同，南北两城的西厢仍各自独立。位置引文按规范化后的文本匹配，保留原文。
- `scene-memory.js` 的 `transition`、`unconfirmedGroupLocation`、`reconcile` 与 `anchorOthers` 保留有明确同行记录的复数主语，过滤提议和他人行动。主角名称未命中或有歧义时，指名动作仍更新在场名单。全员离开后可恢复原地空镜头。用动作前的人员和行程确定地点，避免被模型提前写入的离场及返回标记影响。
- `memory-engine.js` 的 `extractStateChanges`、`summarizeSingleTurn` 与 `index.js` 的 `enqueueLiveStateUpdates`、`reorganizeCurrentRoundState` 传入对应区间的起点、历史档案和功能开关，覆盖随总结、独立逐轮、正文状态及重读。没有增加请求或更改存档结构。
- `tests/parallel-scenes.test.mjs` 增加 10 项测试，扩充已有的三种状态路径对照。`tests/widget-behavior.test.mjs` 增加 1 项模拟宿主的正文结算与本地重读。`README.md` 补充地点、同名房间及未匹配主角的写法。`HANDOFF.md` 更新进度。补充检查在本机忽略目录 `.zcode/scene-venue-check.mjs` 和 `.zcode/scene-venue-model-check.mjs`。

### 上一轮的在场人员与旧起点（3e28b77）

- `scene-memory.js` 的 `sceneLocations`、`reconcile`、`cameraOn`、`cameraAt` 按已存的在场标记恢复镜头。独自抵达后不会因重读而带入同地的另一人、其消息和随身物。明确切到地点时仍能看到实际到场者。地点镜头中的第一人称行动由在场的主角执行，镜头留在原地。
- `startingLocation`、`beforeSwitch`、`anchorOthers` 与 `assign` 依据转场前的地址和在场人员确定留守者及起点。模型提前更新位置或在场标记不再影响结算。原地互动保留同行与行程。无明确地点的相遇可以延续到下轮，不会恢复旧地址或推断目的地。
- `encounter`、`unconfirmedDestination`、`unlistedMoves` 和 `sceneEvents` 让带地点的抵达或离开只结算一次，区分「抵达前」「站在我面前」「走了进来」。同段新目的地从明确出发后才可用于后文抵达、改道或切镜。
- `scene-journeys.js` 的 `normalizeSceneState`、`MAX_PAST_PLACES` 与 `scene-memory.js` 的 `pastPlaces` 保存最多 32 个退出当前行程的旧出发地名，供多站后切回空场景。此字段可选，旧档兼容。沿用现有账本、增量和备份校验。未抵达的改道目标不会写入旧起点。
- `tests/parallel-scenes.test.mjs` 增加 17 项正式测试并扩充备份校验，文件合计 81 项。`README.md` 补充独自抵达、地点镜头与新旧目的地的例子。`HANDOFF.md` 更新本轮结果与接手说明。本机补充检查在被忽略的 `.zcode/resume-scene-sequences.mjs` 和 `.zcode/resume-scene-model-roster.mjs`，不提交诊断脚本或日志。

### 前一次切镜修复（1b365de）

- `scene-memory.js` 的 `sceneLocations`、`cameraOn`、`cameraAt` 和 `settleScene` 记住切镜前已在场且有明确地点的人。地点镜头可找回这些人，个人镜头不会仅凭旧地址增加同伴。实际出发或到达后由明确行程接管。主视角离开而去向未明时，预览、保存与恢复都跟随本人，不沿用旧地点。
- `scene-journeys.js` 的 `normalizeSceneState` 校验可选的 `sceneState.occupants` 人物键，排除重复、未知键与已有行程的重叠。旧档不需要该字段。人物卡不为单纯切镜生成行程。
- `scene-memory.js` 的 `encounter`、`transition`、`nonAction` 和 `onArrival` 过滤未成行、询问及转述。区分「抵达的消息传来」和「本人抵达后得知消息」，后来的转述不能替换位置引文。
- `tests/parallel-scenes.test.mjs` 增加 17 项正式测试并扩充备份校验。`README.md` 补充个人与地点切镜、抵达与转述的区别。

### 伏笔提醒间隔

- 新增 `clue-reminders.js`。由 `clueReminderSchedule` 惰性读取有效 L0、逐轮基准和增量。逐轮状态覆盖自己的区间，按场景、物品、前置事项与可比剧情日期恢复提醒时点。遇到迟到的条件、回滚、同日多次更新或未知日期均按保留的历史计算。
- `story-clock.js` 增加 `compareParsedStoryTime`，复用已解析日期。`narrative-memory.js` 的 `linkIndex`、`relevantGroups` 和 `recallNarrative` 在历史截止内检查前置事项，区分玩家主动询问和自动提示。一次至多一条低优先级自然提示，多个同步到期的候选可轮换，主动查询仍检查知情和全部条件。
- `history-builder.js` 的 `buildChatHistoryReplacement` 将间隔、时间和现场物品接入实际生成流程。`memory-engine.js` 的 `DEFAULT_SETTINGS.clueReminderDays` 默认 3 个剧情日。`widget-template.js` 的 `tiandao_clue_reminder_days` 与 `index.js` 的 `commitSettingInput`、`bindSettingsUI` 负责输入、保存和本地预览。填 0 仅首次，范围 0 到 365，留空回退默认值。
- 新增 `tests/clue-reminders.test.mjs` 10 项，覆盖顺序、知情、同日、延后、日历、前置开合、备份和回滚。

### 多场景并行

- 新增 `scene-journeys.js`。由 `normalizeSceneState` 核对人物键、对称同行名单、目的地、出发地、镜头与轮次。`journeyLabel` 为人物目录、详情和提示提供一致的行程描述。
- `scene-memory.js` 的 `transition`、`unlistedMoves`、`sceneLocations`、`settleScene`、`reunionNotes` 与 `buildSceneContext` 共用公开正文中的动作。支持在途、留守、到达、离开、改道、分开抵达、切回空场景和有明确同行记录的复数主语。出发地只用来识别回切，目的地相同不会自动结伴。镜头切换不会凭空产生重逢。尚未归档的生成与续写只做临时计算。
- `memory-engine.js` 的 `applyStateChanges`、`mergeStateLedger`、`extractStateChanges`、`summarizeSingleTurn`、批量总结、`normalizeStateLedger`、`buildStateDelta` 与 `buildInjectedMemoryPrompt` 接入可选的 `sceneState`。状态增量将行程整体替换，保留旧存档兼容。模型不能直接写入行程。`memory-backup.js` 复核账本和增量。
- `index.js` 的 `buildL0GroupSummaryInput`、`publicSceneSources`、正文状态结算和重读路径、`buildLedgerHtml` 按来源过滤并显示行程。`history-builder.js`、`world-story.js` 的 `worldStoryBaseline` 及 `extraction-context.js` 的 `worldExtractionProjection` 将两组在场、物品、收件人与地区分开，后台不会把出发地当作在途人员的现址。
- 新增 `tests/parallel-scenes.test.mjs` 47 项。`tests/long-term-ui.test.mjs` 新增 2 项设置与人物卡回归。`README.md` 已更新开关、示例和边界，`HANDOFF.md` 已更新接手指南。合计新增 59 项正式测试。
- 本机额外诊断位于被忽略的 `.zcode/parallel-reminders-matrix.mjs` 和 `.zcode/parallel-performance.mjs`，无需提交日志或本机脚本。

## 3. 已运行验证与真实结果

### 本轮

- 先复现未匹配主角时的离队和复数主语问题，第一批 3 项均失败。地点专项 5 项中 4 项失败，典型错误为 `actual: undefined, expected: '西渡'`。扩展模型回填检查时出现 88 处差异，原地全员离开后得到 `actual: [], expected: [ '客栈' ]`。全角路径引文与复数主语计划句也先复现了 2 项失败。修复后均通过。
- `node --test tests/parallel-scenes.test.mjs tests/story-continuity.test.mjs tests/scene-memory.test.mjs tests/long-term-ui.test.mjs tests/clue-reminders.test.mjs tests/narrative-memory.test.mjs tests/world-propagation.test.mjs tests/world-story.test.mjs tests/story-consequences.test.mjs tests/place-hierarchy.test.mjs tests/widget-behavior.test.mjs` 通过 661/661。`npm run check` 通过 123 个 JS/MJS。`npm test` 通过 1,946/1,946，失败、取消、跳过均为 0，比上一轮增加 11 项。`git diff --check` 通过。
- `node .zcode/scene-venue-check.mjs` 检查 13,690 组动作，54,760 次比对无差异。`node .zcode/scene-venue-model-check.mjs` 验证 3,552 组模型更新，28,416 次比对无差异。联动用例检查木匣第 3 天缺玉佩、第 5 天首次提示、第 8 天切回持有人才再提示，包含同日续轮、备份、历史截止和回滚。
- 复跑下方上轮的 `resume-scene-sequences`、`resume-scene-model-roster`、`parallel-reminders-matrix`、`continuity-review-bf7da62`、`seven-recheck-budget`、`propagation-matrix`、`consequence-matrix` 七份本机脚本，均正常退出，检查数量与上轮相同，19 项连续性表逐行一致。
- `node .zcode/parallel-performance.mjs` 的三次采样中位数为 112.8、98.7、191.8 毫秒。另用 `node .zcode/scene-venue-performance.mjs` 在同一进程交替测试 `3e28b77` 和当前的场景及历史生成代码，共用当前引擎，预热后每档 11 对。10、200、2,000 条活跃伏笔的中位数分别从 53.04、64.45、137.93 变为 49.37、59.28、138.02 毫秒，生成文本一致。`npm run benchmark:memory-views` 三项中位数为 36.94、4.74、4.97 毫秒。仅作本机参考。
- 所有测试使用本地合成数据、模拟宿主和固定响应。没有连接真实酒馆、付费模型、MVU 或用户存档。检查日志在被忽略的 `.zcode/local-journey-*.log`，只查看脱敏汇总。

### 上一轮（3e28b77）

- 从 `1b365de` 复现连续动作 6,075 组中 170 处保存和恢复差异，另有 41 处拆分轮次差异。第一批新增用例 5/5 失败，典型错误为 `actual: [ '阿绫', '阿舟' ], expected: [ '阿舟' ]`。后续复现多站回切、异地抵达、在场标记和新目的地问题。初版「前」的匹配误伤了「站在我面前」，已改为只检查地点后缀并补充回归。
- `node --test tests/parallel-scenes.test.mjs tests/story-continuity.test.mjs tests/scene-memory.test.mjs tests/long-term-ui.test.mjs tests/clue-reminders.test.mjs tests/narrative-memory.test.mjs tests/world-propagation.test.mjs tests/world-story.test.mjs tests/story-consequences.test.mjs tests/place-hierarchy.test.mjs` 通过 441/441。`npm run check` 通过 123 个 JS/MJS。`npm test` 通过 1,935/1,935，失败、取消、跳过均为 0，比上次 1,918 项增加 17 项。`git diff --check` 通过。
- `node .zcode/resume-scene-sequences.mjs` 检查 6,075 组动作与 8,000 步连续剧情，其中备份、回滚各 1,000 次。预览、归档、拆分轮次、静默续轮和历史截止均无差异。`node .zcode/resume-scene-model-roster.mjs` 将有无位置、在场更新分别交给随总结与增量路径，1,800 组、12,600 次预览无差异。
- `node .zcode/continuity-review-bf7da62.mjs` 的 19 项验收表与 `.zcode/continuity7-verified.md` 逐行一致。`node .zcode/parallel-reminders-matrix.mjs` 的 10,584 次切镜、4,608 组伏笔和 9,728 次生成无偏差。`node .zcode/seven-recheck-budget.mjs` 通过 1,292 组提示和 1,202 组分配。`node .zcode/propagation-matrix.mjs` 通过 28,800 组和 360 次生成。`node .zcode/consequence-matrix.mjs` 通过 115,200 组和 480 次生成及只读检查。
- `node .zcode/parallel-performance.mjs` 的 2,000 条 L0、30 人场景中，10、200、2,000 条活跃伏笔耗时中位数为 65.0、65.2、133.5 毫秒。`npm run benchmark:memory-views` 的地点、关系、世界记录与当前线程中位数为 38.44、5.18、4.63 毫秒。只作本机参考。日志在 `.zcode/resume-isolation-*.log` 和 `.zcode/resume-*-target.log`。
- 无已知正式测试失败。均使用本地合成聊天、模拟宿主和固定模型响应，没有连接真实酒馆、付费模型、MVU 或用户存档。

## 4. 未完成事项与下一步第一条指令

1. 本地验收已完成，无已知测试失败。下次接手先读 `AGENTS.md`、本文件和相关关键文件，执行 `git status --short --branch` 与 `git log -2 --oneline`。有旧改动则按用户要求先提交再修改，避免重复实现已验收的功能。
2. 如用户要求实机验收，使用独立测试聊天。木匣第 3 天到期，第 5 天拿到玉佩，第 8 天复查。随后让两队分开，阿绫先到港、镜头跟随的阿舟独自到港，检查读档后只有阿舟，切到港口后两人都在。再转场一次，切回空客栈，复核备份、删楼和实际注入通道，区分原文与额外提示。
3. 仅在用户要求推送时核对远端分支。若常规连接失败，按 `AGENTS.md` 的 GitHub 官方 Meta API 和单条命令临时配置回退。不要更改全局代理、关闭 TLS 校验或强推。

## 5. 关键约束与已排雷结论

- 地点档案和剧情脉络分别受原有开关限制，按当前区间起点截断。不要把同轮新提取或更晚的记录当作更早动作的定位依据。不要将有歧义的房名当作可单独恢复的地点，也不要用模型更新后的在场名单反推动作发生前的原址。
- 自动伏笔按当前分支的有效剧情日期及满足全部条件的归档时点计算。因预算或竞争被省略的时点也算入间隔。日期不可比较时不按现实时间或轮数补发。预览不写档案。
- 只按公开正文确认行程，时间流逝不代表到达。区分恢复旧现场、主动切镜与实际移动。不要仅凭相同地址推定人员在场。曾因这个原因在传播检查中出现 `2 !== 1`，复查时一起跑多场景和传播检查。
- 旧存档没有保留的地点、行程或人员不能凭空重建。自然语言规则仍可能漏掉复杂引语、同名、代词与陌生地点。不开新付费请求，不放宽私密授权、待办知情、消息确收或历史截止。
- 全局 Git 忽略文件偶发权限警告，不影响本地状态和测试。按用户要求不打印含凭据字段的配置、请求体、环境变量或疑似密钥字符串。日志留本机，仅读取脱敏汇总。遵守项目 78～80 轮或约 180K～200K 输入交接规则。
