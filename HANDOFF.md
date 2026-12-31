# 溯微人物页交接 · 2026-12-31

## 1. 当前总目标与验收标准

核对正式插件「档案 → 人物」并完成回归，要求同一份人物记录在桌面和窄屏都能正确显示与操作，更新、回滚、备份及出站文本遵守角色当时的知情范围。

## 2. 已完成改动清单

### 本批提交索引

| 提交 | 已完成的修改 |
| --- | --- |
| `38ea090` | 地点档案改用分层目录和详情，接入八套主题装饰。 |
| `3302dc2` | 单条重新总结只改选中的剧情摘要，避免连带重建其他摘要。 |
| `a05da28` | 总览的人物变化在宽屏紧凑对照、窄屏按姓名分组，档案变化更名为剧情动态。 |
| `8723230` | 人物页改为无头像横幅小传，本轮待办可在原位置勾选和撤销。 |
| 本次提交 | 人物经历与知情、分向关系、成长时间线、待办与约定、编辑删除、视角与存档保护，补齐地点和势力空白页及预览模块。 |

本批以 `7f2213b` 为起点。用 `git log --oneline 7f2213b..main` 查后续提交，用 `git show --stat 提交号` 查具体文件。尚待实机验证的内容见第 4 节。

### 人物档案修复明细

正式页面已接入人物经历与知情、关系分向、待办四态、永久约定、编辑删除及勾选撤销。此前记录“尚未接入”已过时，原文保存在 .zcode/records-before-20261231/HANDOFF.md。工作树包含开始时已有改动，不应把全部差异都算作本轮。规则见 .zcode/character-review-v3/人物档案规范草案.md，第四版排版参考见 .zcode/character-review-v4/。

- index.js 的 bindArchiveRecordUI、captureLedgerDisclosureState、updateTodoCompletion、buildLedgerHtml，character-plans.js 的 updatePlanEditor，character-archive.js 的 bindCharacterArchive，style.css 的 .tiandao-item-toggle。编辑器实际挂载后再同步有效期和期限，保留反向关系的返回入口，手动切换人物或聊天后清除。保存失败、视角冲突时恢复勾选，列表移组后焦点回到当前状态按钮。布尔值在人物栏显示为是或否，数字零保留。修复物品栏溢出。
- todo-memory.js 的 todoForViewer、setTodoCompletion、retainSharedPlan、updateTodo、expireTodosByStoryTime，memory-engine.js 的 reviewDeadlines、withReplyStatus、buildInjectedMemoryPrompt，story-clock.js 的 parseStoryTime、storyTimeMentions。局部知情下不泄露结算内容，未获知者不能用勾选覆盖共享结果。改期重建相对日期基准，点分日期可比较，提醒与页面统一。
- character-details.js 的 characterKnowledge、mergeDetails、mergeDetailsAndVariables，character-events.js 的 characterExperiences，character-memory.js 的 hasLastingRole、rebaseGrowthStorage，memory-engine.js 的 mergeCharacterRecord、roleplayViewers、personalRecall，history-builder.js 和 relationship-memory.js 的关系召回。修正收录门槛、旧私见获知轮次与删楼恢复、同文经历续写、未知或多角色视角、其他人物暗中行动与未来关系泄露。状态栏数值与文字关系分开处理。
- archive-records.js 的 updateGrowth、live-archive.js 的 noteIdentity、growth-continuity.js 的 independentGrowth 与 advanceGrowth、character-memory.js 的 normalizeGrowth 和 mergeGrowth。编辑稳定成长时同步依据状态，区分不同时地的同文关系记录，保护私密成长。archive-cleanup.js、ledger-cleanup.js 的旧引文校验不要求新记录提供引文，不把旧引文重新写进人物状态。
- 新增 tests/character-details.test.mjs 和 tests/character-plans.test.mjs，扩充 tests/todo-memory.test.mjs、tests/roleplay-injection.test.mjs、tests/character-memory.test.mjs、tests/growth-continuity.test.mjs、tests/relationship-memory.test.mjs、tests/state-sync.test.mjs、tests/widget-behavior.test.mjs 等。相关档案、清理、场景、历史、备份、时间及界面旧断言按现行语义更新。测试变更可用 git diff --stat 7f2213b..main -- tests 查看。

## 3. 已运行验证与真实结果

- 初始全量 1,976 项中 121 项失败，记录在 .zcode/people-recheck-before.log。完成修复和旧断言迁移后，node --test --test-reporter=tap tests/*.test.mjs 共 2,000 项全过，0 失败、0 跳过，见 .zcode/people-final.log。npm run check 通过 139 个文件。git diff --check 无错误，Git 提示部分文件工作副本的 CRLF 会转换为 LF。
- node .zcode/people-layout.cjs 在 1440、860、390、320 像素检查五个页签、待办编辑、长姓名和横向溢出，最终未报告溢出。见 .zcode/people-layout3.log、.zcode/prod-1440-now.png 与 .zcode/prod-390-now.png。
- node .zcode/people-operate.cjs 及 node .zcode/people-timeline.cjs 在 1440、390、320 像素均通过。覆盖共享勾选撤销、跨人物编辑删除、永久约定四态、物品三组删除取消、反向关系编辑后返回、成长修改和删除同步时间线、搜索退出。日志为 .zcode/people-operate3.log 和 .zcode/people-timeline.log。
- node .zcode/people-safety.cjs 验证未获知取消者不能误改、知情者仍见取消、完成和撤销保存失败后重试、列表移组焦点。四项均通过，见 .zcode/people-safe.log。Chrome 由本地 tests/fixtures/widget-preview.html 挂载正式插件，用虚构数据，未连接真实酒馆或外部模型。

## 4. 未完成事项与下一步第一条指令

本轮本地验收完成，提交前复跑 2,000 项测试全部通过。下一次如需继续，先运行 git status --short --branch 核对工作树及用户新反馈。真实酒馆和外部模型尚未联调，可用独立测试聊天分别扮演两名角色，核对模型生成、存档重载与撤销。

## 5. 关键约束与已排雷结论

- 独立构想草稿未纳入本批提交。.zcode/ 下的浏览器脚本、截图、日志仅在本机。旧交接内第四版是排版演示。
- 维持无头像、五页签、单人切换、桌面左栏和窄屏近况摘要。永久约定任何状态均无勾选框，取消或失约不得从不知情人物的卡片上被勾选覆盖。打开人物页不改变扮演者。时间线仅展示个人经历与符合条件的成长。
- 旧成长记录若只有引文，没有契机或经历编号，按新规则去掉引文后无法再跨轮逐字识别同一来源。仍可依据轮次、状态、已有契机和经历编号判断。
