# 溯微档案分区与人物状态交接（2026-12-26）

工作区为 `C:\Users\86198\Desktop\AI\溯微`，本地 `main` 基线 `402e12d`。上个窗口在全量测试失败后中断。本次已核实该窗口的两项原始需求并完成本地实现和验收。工作树仍未提交。2026-12-25 旧交接对应已入基线的另一批任务，原文保存在本机 `.zcode/HANDOFF-2026-12-25.md`。

## 1. 当前总目标与验收标准

精简脉络并独立展示势力和人物视图，让不同卡片明示的人物数值在长期离场、换称呼、保存重载和剧情回滚后仍正确，支持按楼层只读查看 MVU 变量，分区操作和聊天数据相互隔离且全量测试通过。

## 2. 已完成改动清单

下列清单涵盖中断窗口与本次续作的累计改动。

- `archive-insights.js` 的 `insightCategories`、`chronicle` 合并自然篇章、已采纳的世界大事和地方大事，普通势力资料由独立分区展示。`narrative-view.js` 的 `renderNarrativeView`、`narrativeCards`、`categorySelect`、`personSelect` 隔离可见分类、翻页和人物选择器，按经历主人及唯一别名归组。旧 L0 脉络有记录才显示入口。
- `index.js` 的 `renderArchiveSection`、`renderFactionArchive`、`renderNarrativeArchive`、`renderCharacterArchive`、`bindWorldArchiveUI`、`bindSettingsUI` 处理分区、搜索、翻页、关系图聚焦、人物选择与切换聊天。总览跳转重置到人物账本。`buildLedgerHtml`、`buildCharacterVariablesHtml`、`buildCharacterRelationships` 展示普通变量和关系数值，`ledgerChanges` 仅比较变动的子键，键名与内容均转义。
- `widget-template.js` 的 `buildWidgetMarkup` 和 `style.css` 新增势力书签、人物视图、状态变量折叠区与 MVU 只读入口，修正设置页路径。`README.md` 说明使用、类型、限制及只读边界。
- 新文件 `state-variables.js` 的 `normalizeStateVariables`、`normalizeVariableAtPath`、`mergeStateVariables`、`stateVariableRows` 处理嵌套 JSON、显式删除、原型字段防护及逐项展示。`character-memory.js` 的 `normalizeCharacterMemory`、`shouldTrackCharacter` 保留变量，兼容旧档。`state-protocol.js` 的 `STATE_VARIABLE_RULE`、`buildStateUpdateInstruction` 和 `memory-engine.js` 的 `summarizeSingleTurn` 给三种模式统一变量规则。
- `memory-engine.js` 的 `applyStateChanges`、`mergeCharacterRecord`、`buildStateDelta`、`storedObjectEntries`、`sanitizeBoundedJsonValue`、`sanitizeStateDelta` 处理变化合并、旧值保留及无损回放。`buildInjectedMemoryPrompt`、`buildNarrativeStoryView` 携带账本变量。`extraction-context.js` 的 `extractionContext` 在按需加载时只为关联人物携带完整变量。`memory-backup.js` 的 `validateStateDelta` 分别核对删除及新增，变量快照复用人物校验。
- 新文件 `mvu-reader.js` 的 `bindMvuReader`、`readMvuMessage`、`mvuRows` 经酒馆助手或 MVU 的消息变量接口读取最近可用回复，支持原路径、旧式数值元组、筛选、刷新和聊天切换。读取结果仅在本地展示。
- `tests/state-sync.test.mjs`、`tests/extraction-context.test.mjs`、`tests/long-term-ui.test.mjs`、`tests/narrative-view.test.mjs`、`tests/ui-structure.test.mjs` 和新增 `tests/mvu-reader.test.mjs` 覆盖状态、回放、备份、分区、转义、取值和隔离。`tests/fixtures/widget-preview.html` 与 `tools/preview-server.mjs` 增加虚构逐轮资料及新模块白名单。

## 3. 已运行验证与真实结果

- 接手时运行 `npm test`，1,570 项中 1 项失败，原报错为 `TypeError [Error]: list.querySelector is not a function`，位于 `tests/long-term-ui.test.mjs:124`。已改为独立控件 ID 并从真正的势力分区验证。中途三个断言失败分别涉及标题分隔符、缺少主人名的无效经历样本、过时设置入口，已校正并复跑。
- 额外复现一次同轮删 175 键、加 175 键时备份报 `stateSync.entries[1].postStateDelta.variables：状态变量字段数量 格式无效`，回放仅剩 81 键。已修复，并通过 256 键整批替换回归。另通过人物离场 40 轮后用别名重返、保留 0 和 false、历史截止、回滚与备份恢复测试。
- Node.js v24.22.3。最后一次 `npm run check` 通过 114 个 JS/MJS 文件，`npm test` 通过 1,581 项，失败、取消、跳过均为 0。`git diff --check` 退出 0。日志为 `.zcode/continuation-final-check.log` 和 `.zcode/continuation-final-test.log`。Git 偶尔警告用户全局 ignore 无读取权限，未影响工作区检查。
- `node tools/preview-server.mjs` 启动后在本地浏览器实测人物四视图、林舟个人经历、关系图点选旅人、个人时间线 12 项翻到第 2 页、换人重置为 6 项第 1 页、世界脉络 6 项、势力编辑后恢复点从 0 到 1。第 27 楼模拟 MVU 的 3 项可筛为 1 项，换聊天后旧值及关键词清空，势力为 0 项。页面无重复 ID，未见控制台错误。已停止预览服务。
- 当前无已知失败测试。没有调用真实酒馆、付费模型或真实 MVU 卡片。

## 4. 未完成事项与下一步第一条指令

本轮本地需求已验收。若有后续反馈或需要实卡联调，按顺序继续。

1. 先运行 `git status --short --branch` 和 `git diff --stat`。保留未提交改动，尤其不要漏掉未跟踪的 `state-variables.js`、`mvu-reader.js` 和 `tests/mvu-reader.test.mjs`。
2. 可运行 `node tools/preview-server.mjs` 打开 `http://127.0.0.1:17851/` 复测。实卡联调需核对原始状态栏是否被预设过滤、实际宿主暴露的消息变量接口和卡片结算时点。若要将某张 MVU 卡的字段写回账本，先确认具体人物映射和哪些字段允许进入模型。
3. 后续改动后重跑 `npm run check`、`npm test`、`git diff --check`。用户尚未要求提交、推送或发布。

## 5. 关键约束与已排雷结论

- 遵循 `AGENTS.md` 的 78～80 轮和上下文交接规范。工作树已有的 `AGENTS.md` 改动和旧方案 `docs/live-archives-and-durable-facts-plan.md` 保持原样，切勿按旧方案替换当前分支。
- 普通变量由现有状态更新请求提取，可能进入后续模型提示。离场、遗漏或空对象都不能抹掉旧值。只通过 `variablesRemove` 删除，字面键名含点号时用分段数组。不得复用普通增量的 100 项数组截断和 200 键限制。
- MVU 只读取指定消息的 `stat_data`，不求值脚本、不回退到别的聊天或旧楼、不写回卡片或模型。未提供接口时隐藏入口，未完成结算时可手动刷新。不同卡片的身份、私密性与字段含义不能仅凭键名推定。
- 旧 L0 脉络与逐轮来源分开，旧档仍可在原入口查阅。私密经历保留原知情范围。未修改用户真实存档、聊天正文、模型或 Git 全局设置。
