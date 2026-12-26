# 溯微交接 · 伏笔提醒间隔与多场景并行（2026-12-26）

## 1. 当前总目标与验收标准

按用户指定顺序完成伏笔提醒间隔，再完成多场景并行，验收看实际生成提示、人物档案、截止快照和回滚是否一致，并保持原有连续性、知情范围、消息传播与长期后果回归全部通过。

本地验收已完成。接手时本地 `main` 为 `8143045`，先复核并将本批伏笔提醒与多场景并行功能提交为 `77c0fb5`。当前 HEAD 为 `d987b75`，比 `origin/main` 领先 8 个提交。没有刷新远端、推送或发布，提交后工作区保持干净。上轮完整验收记录可以从 `3c0f8ff:HANDOFF.md` 回看。

## 2. 已完成改动清单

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

- Node.js v24.22.3。接手时 `node --test tests/story-consequences.test.mjs tests/story-continuity.test.mjs tests/long-term-ui.test.mjs` 通过 230/230。初始伏笔样例在旧代码下 8/8 失败。第一批多场景样例在旧代码下 10/21 失败。曾复现单切镜误报重逢、来信抵达误作本人到达、全员转场后切回空客栈带入旧队伍。第一轮全量中人物卡结构断言缺少「所在位置」，已恢复原有格式，未删减旧断言。
- 最终针对性 `node --test tests/parallel-scenes.test.mjs tests/story-continuity.test.mjs tests/scene-memory.test.mjs tests/long-term-ui.test.mjs tests/clue-reminders.test.mjs tests/narrative-memory.test.mjs` 通过 229/229。最终 `npm run check` 通过 123 个 JS/MJS，`npm test` 通过 1,901/1,901，失败、跳过、取消均为 0。日志在 `.zcode/continuation-final-check.log` 与 `.zcode/continuation-final.log`。`git diff --check` 和 `git diff --cached --check` 通过，4 个新文件另查无行尾空白和冲突标记。
- `node .zcode/parallel-reminders-matrix.mjs` 检查了 10,584 次切镜、4,608 组伏笔条件和 9,728 次生成，最终零偏差。初版使用泛称「守卫」作固定人物导致样例无登记地点，改用具名人物后还剩 324 处空场景偏差，已修复并在没有常驻客栈人员时重跑。结果在 `.zcode/active-parallel-matrix.log`。
- `node .zcode/parallel-performance.mjs` 对 2,000 条 L0 和 30 人场景取三次中位数。10、200、2,000 条活跃伏笔的计划构建分别约为 69.6、74.3、125.7 毫秒。优化前最后一项为 1,634.9 毫秒。只作本机参考，日志在 `.zcode/parallel-before.log` 与 `.zcode/parallel-after.log`。
- `node .zcode/continuity-review-bf7da62.mjs` 表格与旧验收表逐行一致，19/19。`node .zcode/seven-recheck-budget.mjs` 通过 1,292 组提示与 1,202 组分配检查。`node .zcode/propagation-matrix.mjs` 通过 28,800 组与 360 次生成。`node .zcode/consequence-matrix.mjs` 通过 115,200 组与 480 次提示及只读检查。`npm run benchmark:memory-views` 通过，地点、关系、世界记录与当前线程中位数为 42.69、4.78、6.78 毫秒。日志在 `.zcode/active-*.log`。
- 当前无已知正式测试失败。所有功能验收使用合成聊天、模拟宿主和固定模型响应。没有连接真实酒馆、付费模型、MVU 或用户存档。
- 提交后复核通过。`node --test tests/parallel-scenes.test.mjs tests/story-continuity.test.mjs tests/scene-memory.test.mjs tests/long-term-ui.test.mjs tests/clue-reminders.test.mjs tests/narrative-memory.test.mjs` 为 229/229，`npm run check` 为 123 个 JS/MJS，`npm test` 为 1,901/1,901，失败、跳过、取消均为 0。
- 提交后诊断通过。`node .zcode/parallel-reminders-matrix.mjs` 为 10,584 次切镜、4,608 组伏笔组合、9,728 次生成，偏差均为 0。`node .zcode/parallel-performance.mjs` 三档中位数为 67.9、66.0、137.2 毫秒。

## 4. 未完成事项与下一步第一条指令

1. 本批功能与提交后回归已完成。下一次接手先读 `AGENTS.md`、本文件和对应关键文件，执行 `git status --short --branch` 与 `git log -2 --oneline`，保留用户新增修改。
2. 若用户要求推送，先按 `AGENTS.md` 的 GitHub 官方 Meta API 回退流程读取远端基线，再使用单条命令的临时 `http.curloptResolve` 配置。不要改全局代理、关闭 TLS 校验或强推。
3. 若要求实机验收，使用独立测试聊天。先让木匣第 3 天到期，第 5 天才拿到玉佩，第 8 天复查间隔。再让两队分开，核对在途、先后抵达、切回空客栈、备份恢复和删楼。查看实际注入通道，区分原文和插件额外补入的内容。

## 5. 关键约束与已排雷结论

- 提醒间隔按分支上的有效剧情日期和符合条件的归档时点计算，不写真实发送回执。因预算或候选竞争被省略的时点也参与间隔。没有可比时间时不按现实时间或轮数补发。预览不改档案。
- 行程只依赖明确公开动作，不靠经过天数推算抵达。自然语言匹配无法覆盖所有代词、同名、引语、陌生地点或复杂跨句转述。旧档不会凭空补出未归档的行程。不开新付费请求，不放宽人物私密授权、待办知情、消息确收或历史截止。
- 本次本地提交已完成，最新提交为 `d987b75`，功能提交为 `77c0fb5`，工作区干净。Git 全局忽略文件偶发权限警告不影响本地测试。不要更改全局代理、关闭 TLS 校验或强推。
- 按用户要求避免打印含凭据字段的 JSON、请求体、环境变量或疑似密钥的字符串，日志留在本机，只提取脱敏汇总。遵守项目根目录的 78～80 轮或约 180K～200K 输入交接规则。
