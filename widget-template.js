// Static floating-widget markup, kept separate from runtime wiring.
export function buildWidgetMarkup() {
    return `
        <button type="button" id="tiandao_widget_pill" class="tiandao-widget-pill" aria-haspopup="dialog" aria-expanded="false" aria-controls="tiandao_widget_card" title="溯微长线记忆引擎 (点击展开/折叠，可任意拖拽)">
            <span id="tiandao_pill_orb" class="tiandao-pill-orb" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z"/><line x1="16" y1="8" x2="2" y2="22"/></svg></span>
            <span id="tiandao_widget_badge" class="tiandao-pill-badge">就绪</span>
            <span class="tiandao-pill-dot" aria-hidden="true"></span>
        </button>
        <div id="tiandao_widget_card" class="tiandao-widget-card" role="dialog" aria-label="溯微长线记忆引擎" aria-owns="tiandao_model_menu tiandao_emb_model_menu" hidden>
            <div class="tiandao-card-header">
                <div class="tiandao-dock-telemetry">
                    <div class="tiandao-dock-status-group">
                        <span class="tiandao-dock-dot" aria-hidden="true"></span>
                        <span id="tiandao_dock_badge" class="tiandao-dock-chip">就绪</span>
                    </div>
                    <button type="button" id="tiandao_widget_close_btn" class="tiandao-card-close" aria-label="关闭溯微看板" title="关闭溯微看板">&times;</button>
                </div>
                <div class="tiandao-segmented-control" role="tablist" aria-label="溯微主导航">
                    <button type="button" id="tiandao_tab_ledger_btn" class="tiandao-segment-btn active" role="tab" aria-label="状态看板" aria-controls="tiandao_tab_ledger_content" aria-selected="true" tabindex="0"><i class="fa-solid fa-book-bookmark" aria-hidden="true"></i><span>看板</span></button>
                    <button type="button" id="tiandao_tab_story_btn" class="tiandao-segment-btn" role="tab" aria-label="剧情" aria-controls="tiandao_tab_story_content" aria-selected="false" tabindex="-1"><i class="fa-solid fa-scroll" aria-hidden="true"></i><span>剧情</span></button>
                    <button type="button" id="tiandao_tab_debug_btn" class="tiandao-segment-btn" role="tab" aria-label="调试" aria-controls="tiandao_tab_debug_content" aria-selected="false" tabindex="-1"><i class="fa-solid fa-bug" aria-hidden="true"></i><span>调试</span></button>
                    <button type="button" id="tiandao_tab_settings_btn" class="tiandao-segment-btn" role="tab" aria-label="溯微设置" aria-controls="tiandao_tab_settings_content" aria-selected="false" tabindex="-1"><i class="fa-solid fa-sliders" aria-hidden="true"></i><span>设置</span></button>
                </div>
            </div>

            <div id="tiandao_status_announcement" class="tiandao-visually-hidden" role="status" aria-live="polite" aria-atomic="true"></div>
            <div id="tiandao_status_bar" class="tiandao-status-bar" style="display:none;">
                <i class="fa-solid fa-circle-dot" style="font-size:0.75em; opacity:0.8;" aria-hidden="true"></i> <span class="tiandao-status-text">当前状态：就绪</span>
            </div>

            <div id="tiandao_summary_progress" class="tiandao-summary-progress" style="display:none;" role="status" aria-live="polite">
                <div class="tiandao-summary-progress-head">
                    <div class="tiandao-summary-progress-copy">
                        <div id="tiandao_summary_progress_title" class="tiandao-summary-progress-title">正在总结</div>
                        <div id="tiandao_summary_progress_detail" class="tiandao-summary-progress-detail">准备开始</div>
                    </div>
                    <div class="tiandao-summary-progress-actions">
                        <span id="tiandao_summary_progress_counter" class="tiandao-summary-progress-counter"></span>
                        <button type="button" id="tiandao_summary_progress_stop" class="tiandao-summary-progress-stop">
                            <i class="fa-solid fa-stop"></i><span>停止</span>
                        </button>
                    </div>
                </div>
                <div class="tiandao-summary-progress-track" aria-hidden="true">
                    <div id="tiandao_summary_progress_bar" class="tiandao-summary-progress-bar"></div>
                </div>
            </div>

            <div id="tiandao_pending_save_panel" class="tiandao-story-error-box" style="display:none;" role="status" aria-live="polite">
                <span id="tiandao_pending_save_message" class="tiandao-story-error-text"></span>
                <button type="button" id="tiandao_pending_save_retry" class="tiandao-btn tiandao-btn-sm">重试保存（不调用 API）</button>
            </div>
            <div id="tiandao_widget_body" class="tiandao-card-body">
                <!-- Tab 1: 状态看板 -->
                <div id="tiandao_tab_ledger_content" class="tiandao-tab-page" role="tabpanel" aria-labelledby="tiandao_tab_ledger_btn">
                    <div id="tiandao_widget_body_inner" class="tiandao-ledger-list">
                        <!-- 动态内容 -->
                    </div>
                </div>

                <!-- Tab 2: 剧情（各轮总结时间线） -->
                <div id="tiandao_tab_story_content" class="tiandao-tab-page" role="tabpanel" aria-labelledby="tiandao_tab_story_btn" hidden>
                    <div id="tiandao_story_error_box" class="tiandao-story-error-box" style="display:none;">
                        <div class="tiandao-story-error-text">
                            <i class="fa-solid fa-triangle-exclamation"></i>
                            <span id="tiandao_story_error_message"></span>
                        </div>
                        <div class="tiandao-story-error-actions">
                            <button type="button" id="tiandao_story_recover_btn" class="tiandao-btn tiandao-btn-sm">
                                <i class="fa-solid fa-rotate-right"></i> 立即补总结
                            </button>
                            <button type="button" id="tiandao_story_dismiss_error_btn" class="tiandao-btn tiandao-btn-sm" title="清除失败提示；未归档轮次仍保留">
                                <i class="fa-solid fa-xmark"></i> 清除失败提示
                            </button>
                        </div>
                    </div>
                    <div class="tiandao-story-filter-bar">
                        <input id="tiandao_story_search" type="search" class="tiandao-input" aria-label="搜索人物、关系或事件" placeholder="搜索人物、关系、约定或事件" />
                        <div class="tiandao-story-filter-controls">
                            <button type="button" id="tiandao_story_organize_btn" class="tiandao-btn tiandao-btn-sm" title="补齐待归档轮次并梳理可合并层级；有可合并内容时调用总结 API">
                                <i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> 梳理记忆
                            </button>
                            <select id="tiandao_story_scope" class="tiandao-select" aria-label="记忆树范围">
                                <option value="active">当前记忆树</option>
                                <option value="all">全部 L0 归档</option>
                                <option value="pinned">仅固定记忆</option>
                            </select>
                            <label class="tiandao-story-sort-control" title="切换时间线排序方向">
                                <span>排序</span>
                                <select id="tiandao_story_sort_order" class="tiandao-select tiandao-story-sort-select" aria-label="时间线排序方向">
                                    <option value="desc" selected>倒序</option>
                                    <option value="asc">正序</option>
                                </select>
                            </label>
                        </div>
                    </div>
                    <details class="tiandao-story-operations">
                        <summary><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> 按轮次整理</summary>
                        <div class="tiandao-story-range-bar">
                            <div class="tiandao-story-range-fields" role="group" aria-labelledby="tiandao_story_range_label">
                                <span id="tiandao_story_range_label" class="tiandao-story-range-label">轮次</span>
                                <input id="tiandao_story_range_from" type="number" min="1" class="tiandao-input tiandao-input-sm" placeholder="起始" aria-label="起始轮次" />
                                <span class="tiandao-story-range-dash" aria-hidden="true">-</span>
                                <input id="tiandao_story_range_to" type="number" min="1" class="tiandao-input tiandao-input-sm" placeholder="结束" aria-label="结束轮次" />
                            </div>
                            <div class="tiandao-story-range-actions">
                                <select id="tiandao_story_range_mode" class="tiandao-select tiandao-story-range-mode" aria-label="总结范围操作">
                                    <option value="fill">补缺失+前置</option>
                                    <option value="merge_l0">手动合 L0</option>
                                    <option value="view">仅筛选查看</option>
                                    <option value="rebuild">重新总结</option>
                                </select>
                                <button type="button" id="tiandao_story_range_btn" class="tiandao-btn tiandao-btn-sm" title="执行所选轮次操作">
                                    <i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> 执行
                                </button>
                            </div>
                        </div>
                        <div class="tiandao-story-rebuild-row">
                            <button type="button" id="tiandao_story_rebuild_all_btn" class="tiandao-btn tiandao-btn-sm">
                                <i class="fa-solid fa-arrows-rotate" aria-hidden="true"></i> 重新总结全部
                            </button>
                        </div>
                    </details>
                    <details class="tiandao-story-operations" id="tiandao_places_panel">
                        <summary>世界档案 · 地点</summary>
                        <input id="tiandao_places_search" type="search" class="tiandao-input tiandao-full-width" aria-label="搜索地点、区域或人物" placeholder="搜索地点、区域或人物" />
                        <select id="tiandao_places_select" class="tiandao-select tiandao-full-width" aria-label="选择地点"></select>
                        <div id="tiandao_places_list"></div>
                        <div class="tiandao-action-grid">
                            <button type="button" id="tiandao_places_prev" class="tiandao-btn tiandao-btn-sm">上一页</button>
                            <span id="tiandao_places_count" class="tiandao-field-caption" role="status"></span>
                            <button type="button" id="tiandao_places_next" class="tiandao-btn tiandao-btn-sm">下一页</button>
                        </div>
                    </details>
                    <details class="tiandao-story-operations" id="tiandao_relationships_panel">
                        <summary>世界档案 · 人物关系</summary>
                        <input id="tiandao_relationships_search" type="search" class="tiandao-input tiandao-full-width" aria-label="搜索人物或别名" placeholder="搜索人物或别名" />
                        <select id="tiandao_relationships_select" class="tiandao-select tiandao-full-width" aria-label="选择人物"></select>
                        <div id="tiandao_relationships_list"></div>
                        <div class="tiandao-action-grid">
                            <button type="button" id="tiandao_relationships_prev" class="tiandao-btn tiandao-btn-sm">上一页</button>
                            <span id="tiandao_relationships_count" class="tiandao-field-caption" role="status"></span>
                            <button type="button" id="tiandao_relationships_next" class="tiandao-btn tiandao-btn-sm">下一页</button>
                        </div>
                    </details>
                    <details class="tiandao-story-operations" id="tiandao_world_panel">
                        <summary>世界剧情 · 离场与支线</summary>
                        <label class="tiandao-field-caption" for="tiandao_world_mode">剧情推进方式</label>
                        <select id="tiandao_world_mode" class="tiandao-select tiandao-full-width">
                            <option value="off">关闭剧情推进</option>
                            <option value="routine">日常自动推进 · 重大转折待审阅</option>
                            <option value="autonomous">全面自动推进</option>
                            <option value="review">先审阅再采用</option>
                        </select>
                        <p class="tiandao-field-caption">随新归档按故事时间推进。幕后内容供玩家查看，可感知进展在采用后进入后续剧情。</p>
                        <input id="tiandao_world_search" type="search" class="tiandao-input tiandao-full-width" aria-label="搜索人物、地点或支线" placeholder="搜索人物、地点或支线" />
                        <select id="tiandao_world_filter" class="tiandao-select tiandao-full-width" aria-label="筛选剧情进展">
                            <option value="current">当前进展与待审阅</option>
                            <option value="pending">等待审阅</option>
                            <option value="all">全部变化记录</option>
                        </select>
                        <div id="tiandao_world_list"></div>
                        <div class="tiandao-action-grid">
                            <button type="button" id="tiandao_world_prev" class="tiandao-btn tiandao-btn-sm">上一页</button>
                            <span id="tiandao_world_count" class="tiandao-field-caption" role="status"></span>
                            <button type="button" id="tiandao_world_next" class="tiandao-btn tiandao-btn-sm">下一页</button>
                        </div>
                    </details>
                    <details class="tiandao-story-operations" id="tiandao_facts_panel">
                        <summary>长期事实</summary>
                        <p class="tiandao-field-caption">独立保存已确认事实；人物态度等变化不写入长期事实。拿不准的客观事项只会列入待确认，不会自动注入剧情。</p>
                        <div class="tiandao-card-panel" aria-label="待确认事实">
                            <strong>待确认</strong>
                            <div id="tiandao_fact_candidates_list"></div>
                            <div class="tiandao-action-grid">
                                <button type="button" id="tiandao_fact_candidates_prev" class="tiandao-btn tiandao-btn-sm">上一页</button>
                                <span id="tiandao_fact_candidates_count" class="tiandao-field-caption" role="status"></span>
                                <button type="button" id="tiandao_fact_candidates_next" class="tiandao-btn tiandao-btn-sm">下一页</button>
                            </div>
                        </div>
                        <input id="tiandao_facts_search" type="search" class="tiandao-input" aria-label="搜索长期事实" placeholder="搜索人物或事实" />
                        <div id="tiandao_facts_list"></div>
                        <div class="tiandao-action-grid">
                            <button type="button" id="tiandao_facts_prev" class="tiandao-btn tiandao-btn-sm">上一页</button>
                            <span id="tiandao_facts_count" class="tiandao-field-caption" role="status"></span>
                            <button type="button" id="tiandao_facts_next" class="tiandao-btn tiandao-btn-sm">下一页</button>
                        </div>
                        <button type="button" id="tiandao_facts_extract" class="tiandao-btn tiandao-btn-sm">从旧历史提取事实</button>
                    </details>
                    <div id="tiandao_story_page_timeline" class="tiandao-story-page"></div>
                </div>

                <!-- Tab 3: 诊断与运行状态 -->
                <div id="tiandao_tab_debug_content" class="tiandao-tab-page" role="tabpanel" aria-labelledby="tiandao_tab_debug_btn" hidden>
                    <p id="tiandao_widget_summary_info" class="tiandao-diagnostic-meta"></p>
                    <details class="tiandao-diagnostic-panel">
                        <summary>状态账本同步</summary>
                        <div id="tiandao_debug_ledger_freshness"></div>
                    </details>
                    <details class="tiandao-diagnostic-panel" id="tiandao_injection_preview">
                        <summary>聊天记录替换预览</summary>
                        <p id="tiandao_injection_info" class="tiandao-field-caption"></p>
                        <p class="tiandao-field-caption">角色卡、世界书与预设仍由酒馆管理。</p>
                        <textarea id="tiandao_injection_text" class="tiandao-preview-text" readonly aria-label="聊天记录替换文本" spellcheck="false"></textarea>
                        <button type="button" id="tiandao_injection_copy" class="tiandao-btn tiandao-btn-sm">复制聊天记录</button>
                    </details>
                    <details class="tiandao-diagnostic-panel">
                        <summary>运行统计（本次页面会话）</summary>
                        <p id="tiandao_runtime_stats" class="tiandao-field-caption"></p>
                    </details>
                </div>

                <!-- Tab 4: 溯微设置（二级分页：运行 / API / 数据 / 外观） -->
                <div id="tiandao_tab_settings_content" class="tiandao-tab-page" role="tabpanel" aria-labelledby="tiandao_tab_settings_btn" hidden>
                    <div class="tiandao-subtabs" role="tablist" aria-label="溯微设置分类">
                        <button type="button" id="tiandao_settings_run_tab" class="tiandao-subtab active" data-page="run" role="tab" aria-controls="tiandao_settings_run" aria-selected="true" tabindex="0"><i class="fa-solid fa-sliders" aria-hidden="true"></i> 运行</button>
                        <button type="button" id="tiandao_settings_api_tab" class="tiandao-subtab" data-page="api" role="tab" aria-controls="tiandao_settings_api" aria-selected="false" tabindex="-1"><i class="fa-solid fa-plug" aria-hidden="true"></i> API</button>
                        <button type="button" id="tiandao_settings_data_tab" class="tiandao-subtab" data-page="data" role="tab" aria-controls="tiandao_settings_data" aria-selected="false" tabindex="-1"><i class="fa-solid fa-database" aria-hidden="true"></i> 数据</button>
                        <button type="button" id="tiandao_settings_appearance_tab" class="tiandao-subtab" data-page="appearance" role="tab" aria-controls="tiandao_settings_appearance" aria-selected="false" tabindex="-1"><i class="fa-solid fa-palette" aria-hidden="true"></i> 外观</button>
                    </div>

                    <!-- 设置分页 1 · 运行 -->
                    <div id="tiandao_settings_run" class="tiandao-settings-page" role="tabpanel" aria-labelledby="tiandao_settings_run_tab">
                        <!-- 核心运行与轮次裁剪 -->
                        <div class="tiandao-card-panel">
                            <div class="tiandao-panel-title">
                                <i class="fa-solid fa-sliders"></i> 核心运行与轮次裁剪
                            </div>
                            <div class="tiandao-control-group">
                                <label class="tiandao-toggle-row">
                                    <span class="tiandao-toggle-label">启用溯微记忆引擎（注入主模型）</span>
                                    <input id="tiandao_enabled" type="checkbox" class="tiandao-checkbox" />
                                </label>
                                <label class="tiandao-toggle-row">
                                    <span class="tiandao-toggle-label">自动调用独立 API 归档 L0</span>
                                    <input id="tiandao_auto_summarize" type="checkbox" class="tiandao-checkbox" />
                                </label>
                                <div class="tiandao-form-row">
                                    <label class="tiandao-field-label" for="tiandao_summary_retry">模型输出解析/临时 HTTP 失败自动重试次数</label>
                                    <input id="tiandao_summary_retry" type="number" class="tiandao-input tiandao-input-sm" min="0" max="5" placeholder="2" />
                                </div>
                                <div class="tiandao-form-row">
                                    <label class="tiandao-field-label" for="tiandao_summarize_timing">总结触发时机</label>
                                    <select id="tiandao_summarize_timing" class="tiandao-select">
                                        <option value="on_next_send">发送下一条时 (重Roll零消耗·推荐)</option>
                                        <option value="after_reply">AI 回复完成后立即总结</option>
                                    </select>
                                </div>
                            </div>

                            <div class="tiandao-panel-divider"></div>

                            <div class="tiandao-control-group">
                                <label class="tiandao-toggle-row">
                                    <span class="tiandao-toggle-label"><b>用记忆替换已归档原文</b>（长篇防爆）</span>
                                    <input id="tiandao_auto_hide" type="checkbox" class="tiandao-checkbox" />
                                </label>
                                <div class="tiandao-form-row">
                                    <label class="tiandao-field-label" for="tiandao_keep_recent">保留最近几轮一问一答</label>
                                    <div style="display:flex; align-items:center; gap:8px;">
                                        <input id="tiandao_keep_recent" type="number" class="tiandao-input tiandao-input-sm" min="1" max="25" placeholder="5" />
                                        <button type="button" id="tiandao_restore_hidden_btn" class="tiandao-btn tiandao-btn-sm" title="关闭早期原文替换，发送全部可见原文">
                                            <i class="fa-solid fa-eye"></i> 恢复全部
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <!-- 记忆金字塔与注入设置（自「高级」页移入） -->
                        <div class="tiandao-card-panel">
                            <div class="tiandao-panel-title">
                                <i class="fa-solid fa-layer-group"></i> 记忆金字塔与提示词注入
                            </div>
                            <div class="tiandao-form-row">
                                <label class="tiandao-field-label" for="tiandao_l0_merge_mode">L0 归档方式</label>
                                <select id="tiandao_l0_merge_mode" class="tiandao-select">
                                    <option value="auto">满指定轮数自动合并</option>
                                    <option value="manual">仅手动合并 L0</option>
                                </select>
                            </div>
                            <div class="tiandao-form-row">
                                <label class="tiandao-field-label" for="tiandao_state_update_mode">状态更新方式</label>
                                <select id="tiandao_state_update_mode" class="tiandao-select" aria-describedby="tiandao_state_update_hint">
                                    <option value="with_summary">随 L0 总结更新（原方式）</option>
                                    <option value="independent">独立 API 逐轮更新</option>
                                    <option value="main_response">主模型随正文返回状态</option>
                                </select>
                            </div>
                            <div id="tiandao_state_update_hint" class="tiandao-field-caption">正文模式不额外调用 API；漏写状态不会自动补跑。</div>
                            <details class="tiandao-inline-help">
                                <summary>状态更新说明</summary>
                                <p>独立模式每轮调用总结 API；正文模式由主模型随回复返回，不增加请求，状态区块发送时剔除。漏写只提示，不自动补跑；切换只作用于后续回复，不会重跑历史。</p>
                            </details>
                            <div class="tiandao-form-row">
                                <label class="tiandao-field-label" for="tiandao_l0_chunk">每几轮合成一条 L0</label>
                                <input id="tiandao_l0_chunk" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="2" class="tiandao-input tiandao-input-sm" placeholder="1" />
                            </div>
                            <div class="tiandao-field-caption" style="margin:0 0 8px;">
                                自动模式满 N 轮归档；手动模式需在剧情页选择轮次合并。
                            </div>
                            <div class="tiandao-form-row">
                                <label class="tiandao-field-label" for="tiandao_merge_chunk">L1+ 向上合并步长</label>
                                <input id="tiandao_merge_chunk" type="number" class="tiandao-input tiandao-input-sm" min="2" max="15" placeholder="5" />
                            </div>
                            <div class="tiandao-field-caption">按轮次由远及近注入，再衔接近期原文；不按 Token 预算裁剪。</div>
                        </div>

                        <div class="tiandao-card-panel" id="tiandao_history_retrieval_panel">
                            <div class="tiandao-panel-title">
                                <i class="fa-solid fa-brain" aria-hidden="true"></i> 历史召回
                            </div>
                            <div class="tiandao-input-block">
                                <label class="tiandao-field-caption" for="tiandao_retrieval_source">召回来源</label>
                                <select id="tiandao_retrieval_source" class="tiandao-select tiandao-full-width" aria-describedby="tiandao_retrieval_status">
                                    <option value="off">关闭历史召回</option>
                                    <option value="summary">微摘要 · 本地词法</option>
                                    <option value="raw">原文片段 · Embedding</option>
                                </select>
                            </div>
                            <div class="tiandao-form-row">
                                <label class="tiandao-field-label" for="tiandao_retrieval_topk">每轮最多召回条数</label>
                                <input id="tiandao_retrieval_topk" type="number" class="tiandao-input tiandao-input-sm" min="1" max="20" placeholder="3" />
                            </div>
                            <p id="tiandao_retrieval_status" class="tiandao-field-caption" role="status"></p>
                            <button type="button" id="tiandao_retrieval_api_btn" class="tiandao-link-btn">配置 Embedding 与索引</button>
                        </div>
                        <div class="tiandao-card-panel">
                            <label class="tiandao-toggle-row">
                                <span class="tiandao-toggle-label">启用世界档案 · 地点</span>
                                <input id="tiandao_place_memory" type="checkbox" class="tiandao-checkbox" />
                            </label>
                            <p class="tiandao-field-caption">随新归档记录地点和约定。提到地名或别名时本地召回，原文依据可在剧情页查看。</p>
                        </div>
                        <div class="tiandao-card-panel">
                            <label class="tiandao-toggle-row">
                                <span class="tiandao-toggle-label">启用世界档案 · 人物关系</span>
                                <input id="tiandao_relationship_memory" type="checkbox" class="tiandao-checkbox" />
                            </label>
                            <p class="tiandao-field-caption">记录关系方向与变化。剧情页可从关系双方反查，公开关系随人物名本地召回。</p>
                            <button type="button" id="tiandao_world_open" class="tiandao-link-btn">设置离场人物与剧情推进</button>
                        </div>
                        <div class="tiandao-card-panel" id="tiandao_long_term_settings">
                            <div class="tiandao-panel-title">
                                <i class="fa-solid fa-book-open" aria-hidden="true"></i> 长期事实
                            </div>
                            <label class="tiandao-toggle-row">
                                <span class="tiandao-toggle-label">启用独立长期事实</span>
                                <input id="tiandao_long_term_memory" type="checkbox" class="tiandao-checkbox" />
                            </label>
                            <p class="tiandao-field-caption">随总结保存，独立于历史召回；旧历史在剧情页提取。</p>
                            <p id="tiandao_facts_retrieval_status" class="tiandao-field-caption" role="status"></p>
                        </div>
                    </div>

                    <!-- 设置分页 2 · API -->
                    <div id="tiandao_settings_api" class="tiandao-settings-page" role="tabpanel" aria-labelledby="tiandao_settings_api_tab" hidden>
                        <div class="tiandao-card-panel">
                            <div class="tiandao-panel-title">
                                <i class="fa-solid fa-bookmark"></i> 总结 API 配置档案
                            </div>
                            <div class="tiandao-api-profile-row">
                                <select id="tiandao_api_profile_select" class="tiandao-select tiandao-api-profile-select" aria-label="已保存的 API 配置"></select>
                                <button type="button" id="tiandao_api_profile_delete_btn" class="tiandao-btn tiandao-btn-sm tiandao-btn-danger" disabled>
                                    删除
                                </button>
                            </div>
                            <div class="tiandao-api-profile-save-row">
                                <input id="tiandao_api_profile_name" type="text" class="tiandao-input" maxlength="80" placeholder="配置名称，例如 DeepSeek" aria-label="API 配置名称" />
                                <button type="button" id="tiandao_api_profile_save_btn" class="tiandao-btn tiandao-btn-sm tiandao-btn-primary">
                                    保存当前
                                </button>
                            </div>
                            <div class="tiandao-field-caption tiandao-api-profile-hint">
                                仅保存总结接口的地址、Key、模型与生成参数。
                            </div>
                        </div>

                        <!-- 独立总结 API 设置 -->
                        <div class="tiandao-card-panel">
                            <div class="tiandao-panel-title">
                                <i class="fa-solid fa-plug-circle-bolt"></i> 独立总结 API 设置 (OpenAI 兼容)
                            </div>

                            <div class="tiandao-input-block">
                                <label class="tiandao-field-caption" for="tiandao_api_url">API 地址 (Base URL)</label>
                                <div class="tiandao-input-wrapper">
                                    <i class="fa-solid fa-link tiandao-input-icon" aria-hidden="true"></i>
                                    <input id="tiandao_api_url" type="text" class="tiandao-input with-icon" placeholder="https://api.deepseek.com/v1" aria-describedby="tiandao_api_url_hint" />
                                </div>
                                <div id="tiandao_api_url_hint" class="tiandao-field-caption" style="margin:5px 0 0;">建议 HTTPS；HTTP 会明文传输 Key 与剧情内容。</div>
                            </div>

                            <div class="tiandao-input-block">
                                <label class="tiandao-field-caption" for="tiandao_api_key">API Key</label>
                                <div class="tiandao-input-wrapper">
                                    <i class="fa-solid fa-key tiandao-input-icon" aria-hidden="true"></i>
                                    <input id="tiandao_api_key" type="password" class="tiandao-input with-icon" placeholder="sk-..." autocomplete="off" spellcheck="false" />
                                </div>
                            </div>

                            <div class="tiandao-input-block">
                                <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:6px 8px; margin-bottom:4px;">
                                    <label class="tiandao-field-caption" for="tiandao_model" style="margin:0;">总结模型 (Model)</label>
                                    <button type="button" id="tiandao_fetch_models_btn" class="tiandao-link-btn" title="输入 API 地址与 Key 后，点击可自动拉取渠道模型列表">
                                        <i class="fa-solid fa-cloud-arrow-down"></i> 自动拉取模型列表
                                    </button>
                                </div>
                                <div class="tiandao-input-wrapper">
                                    <i class="fa-solid fa-microchip tiandao-input-icon"></i>
                                    <input id="tiandao_model" type="text" class="tiandao-input with-icon has-model-toggle" placeholder="" autocomplete="off" />
                                    <button type="button" id="tiandao_model_toggle_btn" class="tiandao-model-toggle" title="已拉取的模型列表" aria-label="已拉取的模型列表" aria-haspopup="listbox" aria-expanded="false" aria-controls="tiandao_model_menu" disabled>
                                        <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>
                                    </button>
                                </div>
                            </div>

                            <div class="tiandao-form-row" style="margin-top: 8px;">
                                <label class="tiandao-field-label" for="tiandao_temp">总结温度 (Temperature)</label>
                                <input id="tiandao_temp" type="number" step="0.05" min="0" max="1.5" class="tiandao-input tiandao-input-sm" placeholder="0.2" />
                            </div>
                            <div class="tiandao-form-row">
                                <label class="tiandao-field-label" for="tiandao_request_timeout">请求超时 (秒)</label>
                                <input id="tiandao_request_timeout" type="number" step="10" min="0" max="86400" class="tiandao-input tiandao-input-sm" placeholder="600" aria-describedby="tiandao_request_timeout_hint" />
                            </div>
                            <div id="tiandao_request_timeout_hint" class="tiandao-field-caption" style="margin:5px 0 0;">
                                留空默认 600 秒；0 为不限时。
                            </div>
                            <div class="tiandao-form-row">
                                <label class="tiandao-field-label" for="tiandao_stream_mode">请求模式</label>
                                <select id="tiandao_stream_mode" class="tiandao-select" aria-describedby="tiandao_stream_mode_hint">
                                    <option value="non_stream">非流式（兼容优先）</option>
                                    <option value="stream">流式（长思维链）</option>
                                </select>
                            </div>
                            <div id="tiandao_stream_mode_hint" class="tiandao-field-caption" style="margin:5px 0 0;">
                                不支持流式时自动回退普通请求。
                            </div>
                            <label class="tiandao-toggle-row">
                                <span class="tiandao-toggle-label">启用 JSON 模式（不支持时自动回退）</span>
                                <input id="tiandao_use_json_mode" type="checkbox" class="tiandao-checkbox" />
                            </label>

                            <div class="tiandao-panel-divider"></div>
                            <p class="tiandao-field-caption">正文过滤 · 总结与原文索引共用</p>
                            <div class="tiandao-input-block" style="margin-top: 8px;">
                                <label class="tiandao-field-caption" for="tiandao_target_tags">目标正文标签（白名单优先）</label>
                                <input id="tiandao_target_tags" type="text" class="tiandao-input" placeholder="" maxlength="500" aria-describedby="tiandao_target_tags_hint" />
                                <div id="tiandao_target_tags_hint" class="tiandao-field-caption" style="margin:5px 0 0;">
                                    中英文逗号或空格分隔；按顺序尝试。
                                </div>
                            </div>

                            <div class="tiandao-input-block">
                                <label class="tiandao-field-caption" for="tiandao_strip_tags">备用排除标签（黑名单）</label>
                                <input id="tiandao_strip_tags" type="text" class="tiandao-input" placeholder="" maxlength="500" aria-describedby="tiandao_strip_tags_hint" />
                                <div id="tiandao_strip_tags_hint" class="tiandao-field-caption" style="margin:5px 0 0;">
                                    中英文逗号或空格分隔；匹配标签块会从正文移除。
                                </div>
                            </div>

                            <button type="button" id="tiandao_test_api_btn" class="tiandao-btn tiandao-btn-primary tiandao-btn-full" aria-describedby="tiandao_test_api_hint" style="margin-top: 10px;">
                                <i class="fa-solid fa-bolt" aria-hidden="true"></i> <span>测试总结 API</span>
                            </button>
                            <p id="tiandao_test_api_hint" class="tiandao-field-caption">只发一条短测试提示，不含聊天内容；可能产生费用。</p>
                        </div>
                        <div class="tiandao-card-panel" id="tiandao_embedding_service">
                            <div class="tiandao-panel-title">
                                <i class="fa-solid fa-vector-square" aria-hidden="true"></i> Embedding · 共用向量接口
                            </div>
                            <label class="tiandao-toggle-row">
                                <span class="tiandao-toggle-label">启用 Embedding</span>
                                <input id="tiandao_use_embedding" type="checkbox" class="tiandao-checkbox" aria-controls="tiandao_embedding_box" />
                            </label>
                            <p class="tiandao-field-caption">原文片段与长期事实共用；建索引和生成时查询会调用此接口。</p>
                            <p id="tiandao_embedding_status" class="tiandao-field-caption" role="status"></p>
                            <div id="tiandao_embedding_box" class="tiandao-embedding-box" hidden>
                                <div class="tiandao-input-block">
                                    <label class="tiandao-field-caption" for="tiandao_emb_url">Embedding URL</label>
                                    <input id="tiandao_emb_url" type="text" class="tiandao-input" placeholder="https://api.siliconflow.cn/v1" aria-describedby="tiandao_emb_url_hint" />
                                    <div id="tiandao_emb_url_hint" class="tiandao-field-caption">Base URL 或 /embeddings；建议 HTTPS。</div>
                                </div>
                                <div class="tiandao-input-block">
                                    <label class="tiandao-field-caption" for="tiandao_emb_key">Embedding API Key</label>
                                    <input id="tiandao_emb_key" type="password" class="tiandao-input" placeholder="sk-..." autocomplete="off" spellcheck="false" />
                                </div>
                                <div class="tiandao-input-block">
                                    <div class="tiandao-model-heading">
                                        <label class="tiandao-field-caption" for="tiandao_emb_model">Embedding 模型</label>
                                        <button type="button" id="tiandao_fetch_embedding_models_btn" class="tiandao-link-btn" title="使用此 Embedding 地址与 Key 拉取模型">
                                            <i class="fa-solid fa-cloud-arrow-down" aria-hidden="true"></i> 拉取模型
                                        </button>
                                    </div>
                                    <div class="tiandao-input-wrapper">
                                        <i class="fa-solid fa-vector-square tiandao-input-icon" aria-hidden="true"></i>
                                        <input id="tiandao_emb_model" type="text" class="tiandao-input with-icon has-model-toggle" placeholder="BAAI/bge-m3" autocomplete="off" />
                                        <button type="button" id="tiandao_emb_model_toggle_btn" class="tiandao-model-toggle" title="已拉取的向量模型列表" aria-label="已拉取的向量模型列表" aria-haspopup="listbox" aria-expanded="false" aria-controls="tiandao_emb_model_menu" disabled>
                                            <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>
                                        </button>
                                    </div>
                                    <select id="tiandao_emb_model_select" class="tiandao-select tiandao-emb-model-select" aria-label="已拉取的向量模型" hidden disabled>
                                        <option value="">选择已拉取的向量模型</option>
                                    </select>
                                    <label class="tiandao-inline-check" title="按模型名称筛选；无匹配时显示渠道返回的全部模型">
                                        <input id="tiandao_emb_filter_models" type="checkbox" class="tiandao-checkbox" checked />
                                        <span>优先显示向量模型</span>
                                    </label>
                                </div>
                                <button type="button" id="tiandao_test_embedding_btn" class="tiandao-btn tiandao-btn-full" aria-describedby="tiandao_test_embedding_hint">
                                    <span>测试 Embedding</span>
                                </button>
                                <p id="tiandao_test_embedding_hint" class="tiandao-field-caption">发送固定测试短句，验证批量格式；不含聊天内容，可能产生费用。</p>
                                <p id="tiandao_embedding_test_result" class="tiandao-field-caption" role="status"></p>
                            </div>
                            <button type="button" id="tiandao_embedding_indexes_btn" class="tiandao-link-btn">管理当前聊天的向量索引</button>
                        </div>
                    </div>

                    <!-- 设置分页 3 · 数据（一键扫描 / 清空 / 导入导出） -->
                    <div id="tiandao_settings_data" class="tiandao-settings-page" role="tabpanel" aria-labelledby="tiandao_settings_data_tab" hidden>
                        <div class="tiandao-card-panel" id="tiandao_vector_index_panel">
                            <div class="tiandao-panel-title">
                                <i class="fa-solid fa-database" aria-hidden="true"></i> 当前聊天 · 向量索引
                            </div>
                            <p id="tiandao_vector_index_status" class="tiandao-field-caption" role="status"></p>
                            <section class="tiandao-index-section" aria-labelledby="tiandao_raw_index_title">
                                <h4 id="tiandao_raw_index_title">原文片段</h4>
                                <dl class="tiandao-index-stats">
                                    <div><dt>当前可用</dt><dd id="tiandao_raw_vectors_usable">—</dd></div>
                                    <div><dt>待补建</dt><dd id="tiandao_raw_vectors_pending">—</dd></div>
                                    <div><dt>需重建</dt><dd id="tiandao_raw_vectors_stale">—</dd></div>
                                </dl>
                                <p id="tiandao_raw_vectors_stored" class="tiandao-field-caption"></p>
                                <button type="button" id="tiandao_raw_vectors_fill" class="tiandao-btn tiandao-btn-sm" disabled>补齐原文索引</button>
                            </section>
                            <section class="tiandao-index-section" aria-labelledby="tiandao_fact_index_title">
                                <h4 id="tiandao_fact_index_title">长期事实</h4>
                                <dl class="tiandao-index-stats">
                                    <div><dt>当前可用</dt><dd id="tiandao_fact_vectors_usable">—</dd></div>
                                    <div><dt>待补建</dt><dd id="tiandao_fact_vectors_pending">—</dd></div>
                                    <div><dt>需重建</dt><dd id="tiandao_fact_vectors_stale">—</dd></div>
                                </dl>
                                <p id="tiandao_fact_vectors_stored" class="tiandao-field-caption"></p>
                                <button type="button" id="tiandao_fact_vectors_fill" class="tiandao-btn tiandao-btn-sm" disabled>补齐事实索引</button>
                            </section>
                            <button type="button" id="tiandao_vector_retry_save" class="tiandao-btn tiandao-btn-sm tiandao-index-save" hidden>重试保存索引</button>
                            <p class="tiandao-field-caption">补齐会重建失效项，不改写摘要或事实。</p>
                            <details class="tiandao-inline-help">
                                <summary>索引范围与容量</summary>
                                <p>原文按过滤后消息建索引，每条使用前 1000 字符；最多保留 500 条向量，超出后均匀采样。采样略过项不重复计算。</p>
                                <p>可用数按当前服务、模型与正文核对；私密事实不建索引。仅查看状态不调用 API。</p>
                            </details>
                        </div>
                        <!-- 记忆维护与数据操作（自「高级」页移入） -->
                        <div class="tiandao-card-panel">
                            <div class="tiandao-panel-title">
                                <i class="fa-solid fa-wrench"></i> 记忆维护与数据操作
                            </div>
                            <div class="tiandao-action-grid">
                                <button type="button" id="tiandao_backfill_btn" class="tiandao-btn">
                                    <i class="fa-solid fa-clock-rotate-left"></i> 一键扫描旧历史
                                </button>
                                <button type="button" id="tiandao_clear_memory_btn" class="tiandao-btn tiandao-btn-danger">
                                    <i class="fa-solid fa-trash-can"></i> 清空本存档记忆
                                </button>
                            </div>
                            <div class="tiandao-panel-divider"></div>
                            <label class="tiandao-toggle-row">
                                <span class="tiandao-toggle-label">轮次计算与总结包含酒馆原生隐藏楼层</span>
                                <input id="tiandao_include_native_hidden" type="checkbox" class="tiandao-checkbox" />
                            </label>
                            <div class="tiandao-field-caption" style="margin:5px 0 0;">
                                隐藏楼层属于剧情正文时才开启；切换后请重新扫描或重建。
                            </div>
                        </div>

                        <div class="tiandao-card-panel">
                            <div class="tiandao-panel-title"><i class="fa-solid fa-clock-rotate-left"></i> 自动恢复点</div>
                            <select id="tiandao_recovery_select" class="tiandao-select tiandao-full-width" aria-label="选择记忆恢复点"></select>
                            <div class="tiandao-action-grid" style="margin-top:8px;">
                                <button type="button" id="tiandao_recovery_restore" class="tiandao-btn">恢复所选记忆</button>
                                <button type="button" id="tiandao_recovery_export" class="tiandao-btn">下载所选备份</button>
                            </div>
                            <p class="tiandao-field-caption">导入、清空、重总结前自动保存，保留最近 3 个；原文变化后禁止直接恢复。</p>
                        </div>
                        <!-- 导入与导出 -->
                        <div class="tiandao-card-panel">
                            <div class="tiandao-panel-title">
                                <i class="fa-solid fa-file-export"></i> 导入与导出
                            </div>
                            <div class="tiandao-action-grid">
                                <button type="button" id="tiandao_export_json_btn" class="tiandao-btn">
                                    <i class="fa-solid fa-file-export"></i> 导出记忆数据
                                </button>
                                <button type="button" id="tiandao_import_json_btn" class="tiandao-btn" aria-describedby="tiandao_import_json_hint">
                                    <i class="fa-solid fa-file-import" aria-hidden="true"></i> 导入记忆数据
                                </button>
                                <input id="tiandao_import_json_input" type="file" accept=".json" hidden />
                            </div>
                            <div id="tiandao_import_json_hint" class="tiandao-field-caption" style="margin-top:7px; margin-bottom:0;">
                                导入会覆盖本存档记忆，并保留覆盖前的恢复点。
                            </div>
                        </div>
                    </div>

                    <!-- 设置分页 4 · 外观 -->
                    <div id="tiandao_settings_appearance" class="tiandao-settings-page" role="tabpanel" aria-labelledby="tiandao_settings_appearance_tab" hidden>
                        <div class="tiandao-card-panel">
                            <div class="tiandao-panel-title">
                                <i class="fa-solid fa-palette"></i> 界面外观
                            </div>
                            <div class="tiandao-appearance-preview" aria-hidden="true">
                                <div class="tiandao-appearance-preview-title">溯微 · 剧情时间线</div>
                                <div class="tiandao-appearance-preview-copy">第 128 轮 · 雨夜，檐下的灯火仍然亮着。</div>
                            </div>
                            <div class="tiandao-form-row">
                                <label class="tiandao-field-label" for="tiandao_widget_theme">看板主题</label>
                                <select id="tiandao_widget_theme" class="tiandao-select">
                                    <option value="starlight">碎梦星河 · 夜间星尘</option>
                                    <option value="sakura">樱雾晴空 · 软萌云朵</option>
                                    <option value="matcha">雾抹茶笺 · 点阵手账</option>
                                    <option value="porcelain">宣纸朱砂 · 东方墨韵</option>
                                </select>
                            </div>
                            <div class="tiandao-form-row">
                                <label class="tiandao-field-label" for="tiandao_font_family">界面字体</label>
                                <select id="tiandao_font_family" class="tiandao-select">
                                    <option value="inherit">跟随酒馆</option>
                                    <option value="sans">现代无衬线</option>
                                    <option value="serif">书卷宋体</option>
                                </select>
                            </div>
                            <div class="tiandao-input-block tiandao-font-scale-block">
                                <div class="tiandao-range-heading">
                                    <label class="tiandao-field-caption" for="tiandao_font_scale">字号大小</label>
                                    <output id="tiandao_font_scale_value" class="tiandao-range-value" for="tiandao_font_scale">100%</output>
                                </div>
                                <input id="tiandao_font_scale" type="range" min="85" max="130" step="5" class="tiandao-range" />
                                <div class="tiandao-range-ticks" aria-hidden="true">
                                    <span>紧凑</span>
                                    <span>默认</span>
                                    <span>宽松</span>
                                </div>
                            </div>
                            <div class="tiandao-panel-divider"></div>
                            <button type="button" id="tiandao_reset_appearance_btn" class="tiandao-btn tiandao-btn-full">
                                <i class="fa-solid fa-rotate-left"></i> 恢复默认外观
                            </button>
                            <div class="tiandao-field-caption tiandao-appearance-hint">
                                只影响溯微悬浮窗与记忆弹窗，不改变酒馆本身的显示设置。
                            </div>
                        </div>
                    </div>
                </div>
            </div>

        </div>

    `;
}
