// Static floating-widget markup, kept separate from runtime wiring.
export function buildWidgetMarkup() {
    return `
        <button type="button" id="tiandao_widget_pill" class="tiandao-widget-pill" aria-haspopup="dialog" aria-expanded="false" aria-controls="tiandao_widget_card" aria-label="打开溯微看板" title="点击打开溯微看板，拖到左右边缘收起，向内拖出恢复。">
            <span id="tiandao_pill_orb" class="tiandao-pill-orb" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 9h6v6H9z"/></svg></span>
            <span id="tiandao_widget_badge" class="tiandao-pill-badge">就绪</span>
            <span class="tiandao-pill-dot" aria-hidden="true"></span>
        </button>
        <div id="tiandao_widget_card" class="tiandao-widget-card" role="dialog" aria-label="溯微长线记忆引擎" aria-owns="tiandao_model_menu tiandao_emb_model_menu" hidden>
            <div class="tiandao-card-header">
                <div class="tiandao-dock-telemetry">
                    <div class="tiandao-dock-status-group">
                        <span class="tiandao-dock-dot" aria-hidden="true"></span>
                        <span id="tiandao_dock_round" class="tiandao-dock-chip" hidden></span>
                        <span id="tiandao_dock_badge" class="tiandao-dock-chip">就绪</span>
                        <span id="tiandao_dock_time" class="tiandao-dock-time" hidden></span>
                    </div>
                    <button type="button" id="tiandao_widget_close_btn" class="tiandao-card-close" aria-label="关闭溯微看板" title="关闭溯微看板">&times;</button>
                </div>
                <div class="tiandao-segmented-control" role="tablist" aria-label="溯微主导航">
                    <button type="button" id="tiandao_tab_ledger_btn" class="tiandao-segment-btn active" role="tab" aria-label="总览" aria-controls="tiandao_tab_ledger_content" aria-selected="true" tabindex="0"><i class="fa-solid fa-book-bookmark" aria-hidden="true"></i><span>总览</span></button>
                    <button type="button" id="tiandao_tab_archive_btn" class="tiandao-segment-btn" role="tab" aria-label="档案" aria-controls="tiandao_tab_archive_content" aria-selected="false" tabindex="-1"><i class="fa-solid fa-compass" aria-hidden="true"></i><span>档案</span><span id="tiandao_review_count" class="tiandao-nav-count" hidden></span></button>
                    <button type="button" id="tiandao_tab_story_btn" class="tiandao-segment-btn" role="tab" aria-label="剧情" aria-controls="tiandao_tab_story_content" aria-selected="false" tabindex="-1"><i class="fa-solid fa-scroll" aria-hidden="true"></i><span>剧情</span></button>
                    <button type="button" id="tiandao_tab_debug_btn" class="tiandao-segment-btn" role="tab" aria-label="诊断" aria-controls="tiandao_tab_debug_content" aria-selected="false" tabindex="-1"><i class="fa-solid fa-wave-square" aria-hidden="true"></i><span>诊断</span></button>
                    <button type="button" id="tiandao_tab_settings_btn" class="tiandao-segment-btn" role="tab" aria-label="溯微设置" aria-controls="tiandao_tab_settings_content" aria-selected="false" tabindex="-1"><i class="fa-solid fa-sliders" aria-hidden="true"></i><span>设置</span></button>
                </div>
            </div>

            <div id="tiandao_status_announcement" class="tiandao-visually-hidden" role="status" aria-live="polite" aria-atomic="true"></div>
            <div id="tiandao_status_bar" class="tiandao-status-bar" style="display:none;">
                <i class="fa-solid fa-circle-dot" style="font-size:0.75em; opacity:0.8;" aria-hidden="true"></i> <span class="tiandao-status-text">当前状态：就绪</span>
            </div>
            <button type="button" id="tiandao_settings_retry_save" class="tiandao-btn tiandao-btn-sm tiandao-btn-danger" style="display:none;">重试保存设置</button>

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
            <div id="tiandao_summary_queue" class="tiandao-summary-progress-detail" style="display:none;" role="status" aria-live="polite"></div>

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
                        <summary><span class="tiandao-sec-mark" aria-hidden="true"></span><span class="tiandao-sec-title">轮次整理</span></summary>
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
                    <div id="tiandao_story_page_timeline" class="tiandao-story-page"></div>
                </div>

                <div id="tiandao_tab_archive_content" class="tiandao-tab-page" role="tabpanel" aria-labelledby="tiandao_tab_archive_btn" hidden>
                    <nav class="tiandao-bookmarks" role="tablist" aria-label="档案分卷书签">
                        <button type="button" role="tab" id="tiandao_book_characters" aria-controls="tiandao_characters_panel" class="tiandao-bookmark active" aria-selected="true" tabindex="0">人物</button>
                        <button type="button" role="tab" id="tiandao_book_places" aria-controls="tiandao_places_panel" class="tiandao-bookmark" aria-selected="false" tabindex="-1">地点</button>
                        <button type="button" role="tab" id="tiandao_book_factions" aria-controls="tiandao_factions_panel" class="tiandao-bookmark" aria-selected="false" tabindex="-1">势力</button>
                        <button type="button" role="tab" id="tiandao_book_world" aria-controls="tiandao_world_panel" class="tiandao-bookmark" aria-selected="false" tabindex="-1">支线</button>
                        <button type="button" role="tab" id="tiandao_book_narrative" aria-controls="tiandao_narrative_panel" class="tiandao-bookmark" aria-selected="false" tabindex="-1">脉络</button>
                        <button type="button" role="tab" id="tiandao_book_facts" aria-controls="tiandao_facts_panel" class="tiandao-bookmark" aria-selected="false" tabindex="-1">事实</button>
                    </nav>
                    <section class="tiandao-story-operations sw-places" id="tiandao_places_panel" role="tabpanel" aria-labelledby="tiandao_book_places" hidden>
                        <header id="tiandao_places_header">
                            <div class="sw-place-documentName">
                                <h2 class="sw-place-title">
                                    <svg aria-hidden="true" class="sw-place-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4v14q0 1 2 1h6M3 9h8"/><rect x="11" y="6" width="10" height="6" rx="1.5"/><rect x="11" y="16" width="10" height="6" rx="1.5"/></svg>
                                    <span id="tiandao_places_title">地点目录</span>
                                </h2><span id="tiandao_places_total"></span>
                            </div>
                            <span class="sw-place-progress" role="status">
                                <svg aria-hidden="true" class="sw-place-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg>
                                <span id="tiandao_places_progress"></span>
                            </span>
                            <button type="button" id="tiandao_places_help" data-place-action="rules" aria-label="地点收录规范" title="地点收录规范" aria-haspopup="dialog">
                                <svg aria-hidden="true" class="sw-place-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5"/><path d="M9 9a3 3 0 1 1 4 3q-1 .5-1 2m0 3v.1"/></svg>
                            </button>
                            <div class="sw-place-searchbox" id="tiandao_places_searchbox">
                                <svg aria-hidden="true" class="sw-place-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
                                <input id="tiandao_places_search" type="search" aria-label="搜索地点、区域、别名、人物、时间或事件" placeholder="地名、人物或事件" />
                                <button type="button" id="tiandao_places_clear" data-place-action="clear" aria-label="清空搜索" hidden>
                                    <svg aria-hidden="true" class="sw-place-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
                                </button>
                            </div>
                            <div id="tiandao_places_regions" hidden><select id="tiandao_places_region" aria-label="按区域筛选"></select></div>
                            <div class="sw-place-art sw-place-headPrint" id="tiandao_places_headPrint" aria-hidden="true"></div>
                        </header>
                        <div id="tiandao_places_list"></div>
                        <div role="status" id="tiandao_places_live" class="tiandao-visually-hidden"></div>
                        <dialog id="tiandao_places_dialog" aria-label="地点档案"></dialog>
                    </section>
                    <section class="tiandao-story-operations" id="tiandao_characters_panel" role="tabpanel" aria-labelledby="tiandao_book_characters">
                        <dialog id="tiandao_character_picker" aria-label="人物名录">
                            <div class="sw-cast-row"><strong>人物名录</strong><button type="button" class="tiandao-btn" data-close-picker aria-label="关闭名录">关闭</button></div>
                            <input id="tiandao_characters_search" type="search" class="tiandao-input tiandao-full-width" aria-label="搜索姓名、别名或地点" aria-controls="tiandao_character_matches" placeholder="搜索姓名、别名或地点" />
                            <div class="sw-cast-filters" role="group" aria-label="筛选人物">
                                <button type="button" data-cast-filter="all" aria-pressed="true">全部</button>
                                <button type="button" data-cast-filter="here" aria-pressed="false">在场</button>
                                <button type="button" data-cast-filter="away" aria-pressed="false">暂离场</button>
                                <button type="button" data-cast-filter="changed" aria-pressed="false">有变动</button>
                            </div>
                            <div id="tiandao_character_matches"></div>
                        </dialog>
                        <div id="tiandao_characters_list"></div>
                        <details id="tiandao_mvu_reader" class="tiandao-char-variables" hidden>
                            <summary>
                                <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 19V11M10 19V5M16 19V9M22 19V3"/></svg>
                                MVU 楼层数值
                                <small>最近一条回复 · 只读</small>
                                <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
                            </summary>
                            <p class="tiandao-field-caption">只读最近一条回复的数值和开关。保留卡片原路径，不写入账本或模型提示。</p>
                            <div class="sw-narrative-tools">
                                <input type="search" class="tiandao-input" aria-label="筛选 MVU 数值" placeholder="按人物或变量名筛选" />
                                <button type="button" class="tiandao-btn tiandao-btn-sm">刷新数值</button>
                            </div>
                            <div role="status" class="tiandao-field-caption"></div>
                            <div class="tiandao-char-variable-list"></div>
                        </details>
                    </section>
                    <section class="tiandao-story-operations" id="tiandao_factions_panel" role="tabpanel" aria-labelledby="tiandao_book_factions" hidden>
                        <h3 class="tiandao-book-heading"><span class="tiandao-sec-mark" aria-hidden="true"></span><span class="tiandao-sec-title">势力档案</span></h3>
                        <input id="tiandao_factions_search" type="search" class="tiandao-input tiandao-full-width" aria-controls="tiandao_factions_list" aria-label="搜索势力、成员、驻地或关系" placeholder="搜索势力、成员、驻地或关系" />
                        <div id="tiandao_factions_list"></div>
                    </section>
                    <section class="tiandao-story-operations" id="tiandao_world_panel" role="tabpanel" aria-labelledby="tiandao_book_world" hidden>
                        <h3 class="tiandao-book-heading"><span class="tiandao-sec-mark" aria-hidden="true"></span><span class="tiandao-sec-title">幕后支线</span></h3>
                        <label id="tiandao_world_mode_label" class="tiandao-field-caption" for="tiandao_world_mode">剧情推进方式</label>
                        <select id="tiandao_world_mode" class="tiandao-select tiandao-full-width">
                            <option value="off">关闭剧情推进</option>
                            <option value="routine">日常自动推进 · 重大转折待审阅</option>
                            <option value="autonomous">全面自动推进</option>
                            <option value="review">先审阅再采用</option>
                        </select>
                        <p class="tiandao-field-caption">只追踪玩家未参与的场外事件。已完成支线可在筛选中回看。</p>
                        <input id="tiandao_world_search" type="search" class="tiandao-input tiandao-full-width" aria-label="搜索人物、地点或支线" placeholder="搜索人物、地点或支线" />
                        <select id="tiandao_world_filter" class="tiandao-select tiandao-full-width" aria-label="筛选剧情进展">
                            <option value="current">当前进展与待审阅</option>
                            <option value="pending">等待审阅</option>
                            <option value="resolved">已完成</option>
                            <option value="all">全部变化记录</option>
                        </select>
                        <div id="tiandao_world_list"></div>
                        <div class="tiandao-action-grid">
                            <button type="button" id="tiandao_world_prev" class="tiandao-btn tiandao-btn-sm">上一页</button>
                            <span id="tiandao_world_count" class="tiandao-field-caption" role="status"></span>
                            <button type="button" id="tiandao_world_next" class="tiandao-btn tiandao-btn-sm">下一页</button>
                        </div>
                    </section>
                    <section class="tiandao-story-operations" id="tiandao_narrative_panel" role="tabpanel" aria-labelledby="tiandao_book_narrative" hidden>
                        <input id="tiandao_narrative_search" type="search" class="tiandao-input tiandao-full-width" aria-label="搜索当前脉络分类" aria-controls="tiandao_narrative_list" placeholder="搜索本分类的人物、事项或地点" />
                        <div id="tiandao_narrative_list"></div>
                    </section>
                    <section class="tiandao-story-operations" id="tiandao_facts_panel" role="tabpanel" aria-labelledby="tiandao_book_facts" hidden>
                        <h3 class="tiandao-book-heading"><span class="tiandao-sec-mark" aria-hidden="true"></span><span class="tiandao-sec-title">长期事实</span></h3>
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
                    </section>
                </div>

                <!-- Tab 3: 诊断与运行状态 -->
                <div id="tiandao_tab_debug_content" class="tiandao-tab-page" role="tabpanel" aria-labelledby="tiandao_tab_debug_btn" hidden>
                    <p id="tiandao_widget_summary_info" class="tiandao-diagnostic-meta"></p>
                    <div class="tiandao-cleanup">
                        <button type="button" id="tiandao_cleanup_open" class="tiandao-btn tiandao-btn-sm" aria-controls="tiandao_cleanup_panel">重新梳理 · 保留剧情</button>
                        <section id="tiandao_cleanup_panel" aria-labelledby="tiandao_cleanup_open" hidden>
                            <div class="tiandao-cleanup-range" role="group" aria-label="梳理轮次">
                                <div class="tiandao-cleanup-fields">
                                    <span>轮次</span>
                                    <input id="tiandao_cleanup_from" class="tiandao-input" type="number" min="1" inputmode="numeric" aria-label="梳理起始轮次" />
                                    <span>至</span>
                                    <input id="tiandao_cleanup_to" class="tiandao-input" type="number" min="1" inputmode="numeric" aria-label="梳理结束轮次" />
                                </div>
                                <div class="tiandao-cleanup-pages">
                                    <button type="button" id="tiandao_cleanup_prev" class="tiandao-btn tiandao-btn-sm">上一段</button>
                                    <button type="button" id="tiandao_cleanup_next" class="tiandao-btn tiandao-btn-sm">下一段</button>
                                    <button type="button" id="tiandao_cleanup_all" class="tiandao-btn tiandao-btn-sm">全部</button>
                                </div>
                            </div>
                            <p class="tiandao-cleanup-hint">默认最近 10 条归档，可改起止轮次。选段后本地扫描，不调用 API。勾选「往来」可检查误记成关系的相处经历。需要对照原文时点「按原文核对」。勾选建议后点「应用所选」才会写入存档。长期事实请到「档案 → 事实」处理。</p>
                            <div class="tiandao-cleanup-scopes" role="group" aria-label="检查范围">
                                <label><input type="checkbox" data-cleanup-scope="items" checked />物品</label>
                                <label><input type="checkbox" data-cleanup-scope="relations" checked />往来</label>
                                <label><input type="checkbox" data-cleanup-scope="characters" />人物</label>
                                <label><input type="checkbox" data-cleanup-scope="growth" />成长</label>
                                <label><input type="checkbox" data-cleanup-scope="todos" />待办</label>
                                <label><input type="checkbox" data-cleanup-scope="places" />地点</label>
                                <label><input type="checkbox" data-cleanup-scope="world" />支线</label>
                            </div>
                            <p id="tiandao_cleanup_summary" role="status" aria-label="已检查范围、截至轮次及批次数"></p>
                            <div class="tiandao-cleanup-review">
                                <p id="tiandao_cleanup_disclosure" class="tiandao-cleanup-hint">仅在手动启动核对后，才会将所选记录及对应的已归档原文发送至总结 API。核对生成的建议默认不自动勾选，请核实后勾选再应用。</p>
                                <button type="button" id="tiandao_cleanup_review" class="tiandao-btn tiandao-btn-sm" aria-describedby="tiandao_cleanup_disclosure">按原文核对</button>
                            </div>
                            <div id="tiandao_cleanup_results"></div>
                            <div class="tiandao-cleanup-actions">
                                <button type="button" id="tiandao_cleanup_apply" class="tiandao-btn tiandao-btn-primary tiandao-btn-sm">应用所选</button>
                                <button type="button" id="tiandao_cleanup_close" class="tiandao-btn tiandao-btn-sm">放弃预览</button>
                            </div>
                        </section>
                    </div>
                    <details class="tiandao-diagnostic-panel">
                        <summary><span class="tiandao-sec-mark" aria-hidden="true"></span><span class="tiandao-sec-title">账本同步</span></summary>
                        <div id="tiandao_debug_ledger_freshness"></div>
                    </details>
                    <details class="tiandao-diagnostic-panel" id="tiandao_injection_preview">
                        <summary><span class="tiandao-sec-mark" aria-hidden="true"></span><span class="tiandao-sec-title">注入预览</span></summary>
                        <p id="tiandao_injection_info" class="tiandao-field-caption"></p>
                        <p class="tiandao-field-caption">角色卡、世界书与预设仍由酒馆管理。</p>
                        <textarea id="tiandao_injection_text" class="tiandao-preview-text" readonly aria-label="聊天记录替换文本" spellcheck="false"></textarea>
                        <button type="button" id="tiandao_injection_copy" class="tiandao-btn tiandao-btn-sm">复制聊天记录</button>
                    </details>
                    <details class="tiandao-diagnostic-panel">
                        <summary><span class="tiandao-sec-mark" aria-hidden="true"></span><span class="tiandao-sec-title">运行统计</span></summary>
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
                                <span class="tiandao-sec-mark" aria-hidden="true"></span>
                                <span class="tiandao-sec-title">核心运行</span>
                            </div>
                            <div class="tiandao-control-group">
                                <label class="tiandao-toggle-row">
                                    <span class="tiandao-toggle-label">启用溯微记忆引擎（注入主模型）</span>
                                    <input id="tiandao_enabled" type="checkbox" class="tiandao-checkbox" />
                                </label>
                                <div class="tiandao-form-row">
                                    <label class="tiandao-field-label" for="tiandao_player_mode">参与方式（当前聊天）</label>
                                    <select id="tiandao_player_mode" class="tiandao-select" aria-describedby="tiandao_player_mode_hint">
                                        <option value="auto">自动判断</option>
                                        <option value="player">玩家入局</option>
                                        <option value="observer">旁观小说</option>
                                    </select>
                                </div>
                                <p id="tiandao_player_mode_hint" class="tiandao-field-caption"></p>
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
                                <div class="tiandao-input-block tiandao-summary-instruction-block">
                                    <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:4px;">
                                        <label class="tiandao-field-label" for="tiandao_custom_summary_instruction">总结指导（可自定义替换）</label>
                                        <button type="button" id="tiandao_reset_summary_instruction_btn" class="tiandao-btn tiandao-btn-sm">恢复默认</button>
                                    </div>
                                    <textarea id="tiandao_custom_summary_instruction" class="tiandao-input tiandao-summary-instruction" maxlength="6000" rows="4" aria-describedby="tiandao_custom_summary_hint" spellcheck="false"></textarea>
                                    <div id="tiandao_custom_summary_hint" class="tiandao-field-caption">留空即使用内置默认指导，填写后替换；内置格式与证据规则仍生效。</div>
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
                                <span class="tiandao-sec-mark" aria-hidden="true"></span>
                                <span class="tiandao-sec-title">层级与状态</span>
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
                            <div id="tiandao_state_update_hint" class="tiandao-field-caption">正在计算状态与 L0 的 API 频率…</div>
                            <details class="tiandao-inline-help">
                                <summary>状态更新说明</summary>
                                <p>频率提示按当前 L0 自动/手动方式、每条 L0 轮数及状态模式计算。独立模式每轮调用总结 API；与同轮到期的自动 L0 合并复用一次请求。正文模式由主模型随回复返回，不增加请求；状态区块发送时剔除，漏写只提示，不自动补跑，重新读取正文状态也不调用 API。切换只作用于后续回复，不会重跑历史。</p>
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
                                <div class="tiandao-field-caption">步长 N 表示每批合并条数；L0 保留最近 5 条，默认满 10 条时首次生成 L1。</div>
                        </div>

                        <div class="tiandao-card-panel" id="tiandao_history_retrieval_panel">
                            <div class="tiandao-panel-title">
                                <span class="tiandao-sec-mark" aria-hidden="true"></span>
                                <span class="tiandao-sec-title">历史召回</span>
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
                                <span class="tiandao-toggle-label">场景召回</span>
                                <input id="tiandao_scene_memory" type="checkbox" class="tiandao-checkbox" />
                            </label>
                            <p class="tiandao-field-caption">重逢或重访时，根据近期对话找回旧事。</p>
                            <label class="tiandao-toggle-row">
                                <span class="tiandao-toggle-label">按场景加载人物</span>
                                <input id="tiandao_scoped_ledger" type="checkbox" class="tiandao-checkbox" />
                            </label>
                            <p class="tiandao-field-caption">生成时只带相关人物的账本，完整档案保留。</p>
                            <label class="tiandao-toggle-row">
                                <span class="tiandao-toggle-label">剧情脉络</span>
                                <input id="tiandao_narrative_memory" type="checkbox" class="tiandao-checkbox" />
                            </label>
                            <p class="tiandao-field-caption">行为后果、线索和篇章见「档案 → 脉络」，组织动态见「档案 → 势力」，个人经历见「档案 → 人物」。</p>
                            <div class="tiandao-form-row">
                                <label class="tiandao-field-label" for="tiandao_clue_reminder_days">伏笔提醒间隔（剧情日）</label>
                                <input id="tiandao_clue_reminder_days" type="number" class="tiandao-input tiandao-input-sm" min="0" max="365" step="1" placeholder="3" aria-describedby="tiandao_clue_reminder_hint" />
                            </div>
                            <p id="tiandao_clue_reminder_hint" class="tiandao-field-caption">同时开启场景召回和剧情脉络后生效。填 0 只在首次满足条件时提醒，主动询问不受间隔限制。</p>
                            <label class="tiandao-toggle-row">
                                <span class="tiandao-toggle-label">总结参考用户/角色设定与世界书</span>
                                <input id="tiandao_include_host_context" type="checkbox" class="tiandao-checkbox" />
                            </label>
                            <p class="tiandao-field-caption">归档与状态整理时附带用户设定、角色卡及已激活相关世界书，仅用于人物身份、称呼与性别消歧（会发送给总结 API）。</p>
                        </div>
                        <div class="tiandao-card-panel">
                            <label class="tiandao-toggle-row">
                                <span class="tiandao-toggle-label">启用世界档案 · 地点</span>
                                <input id="tiandao_place_memory" type="checkbox" class="tiandao-checkbox" />
                            </label>
                            <p class="tiandao-field-caption">在「档案 → 地点」查看当地变迁、重要事件和约定。</p>
                        </div>
                        <div class="tiandao-card-panel">
                            <label class="tiandao-toggle-row">
                                <span class="tiandao-toggle-label">启用世界档案 · 人物往来</span>
                                <input id="tiandao_relationship_memory" type="checkbox" class="tiandao-checkbox" />
                            </label>
                            <p class="tiandao-field-caption">在「档案 → 人物 → 往来」按对象查看关系、态度与情感、相处经历和纪念日。演绎按话题和知情范围取用。</p>
                            <button type="button" id="tiandao_world_open" class="tiandao-link-btn">设置离场人物与剧情推进</button>
                        </div>
                        <div class="tiandao-card-panel" id="tiandao_long_term_settings">
                            <div class="tiandao-panel-title">
                                <span class="tiandao-sec-mark" aria-hidden="true"></span>
                                <span class="tiandao-sec-title">长期事实</span>
                            </div>
                            <label class="tiandao-toggle-row">
                                <span class="tiandao-toggle-label">启用独立长期事实</span>
                                <input id="tiandao_long_term_memory" type="checkbox" class="tiandao-checkbox" />
                            </label>
                            <p class="tiandao-field-caption">随总结保存，独立于历史召回。旧历史在「档案 → 事实」提取。</p>
                            <p id="tiandao_facts_retrieval_status" class="tiandao-field-caption" role="status"></p>
                        </div>
                    </div>

                    <!-- 设置分页 2 · API -->
                    <div id="tiandao_settings_api" class="tiandao-settings-page" role="tabpanel" aria-labelledby="tiandao_settings_api_tab" hidden>
                        <div class="tiandao-card-panel">
                            <div class="tiandao-panel-title" aria-label="总结 API 配置档案">
                                <span class="tiandao-sec-mark" aria-hidden="true"></span>
                                <span class="tiandao-sec-title">接口档案</span>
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
                                <span class="tiandao-sec-mark" aria-hidden="true"></span>
                                <span class="tiandao-sec-title">总结 API</span>
                            </div>

                            <div class="tiandao-input-block">
                                <label class="tiandao-field-caption" for="tiandao_api_url">API 地址 (Base URL)</label>
                                <div class="tiandao-input-wrapper">
                                    <i class="fa-solid fa-link tiandao-input-icon" aria-hidden="true"></i>
                                    <input id="tiandao_api_url" type="text" class="tiandao-input with-icon" placeholder="https://api.deepseek.com/v1" aria-describedby="tiandao_api_url_hint" />
                                </div>
                                <div id="tiandao_api_url_hint" class="tiandao-field-caption" style="margin:5px 0 0;">建议 HTTPS；HTTP 会明文传输 Key 与剧情内容。</div>
                            </div>

                            <div class="tiandao-form-row">
                                <label class="tiandao-field-label" for="tiandao_api_transport">连接方式</label>
                                <select id="tiandao_api_transport" class="tiandao-select" aria-describedby="tiandao_api_transport_hint">
                                    <option value="auto">自动（拉取时检测）</option>
                                    <option value="tavern">酒馆后端</option>
                                    <option value="direct">浏览器直连</option>
                                </select>
                            </div>
                            <div id="tiandao_api_transport_hint" class="tiandao-field-caption">
                                自动模式拉取列表时先直连。若改用酒馆后端成功，后续总结也由酒馆转发。仅在信任的酒馆上使用后端，Key 和请求内容会经过该服务器。后端不强制 JSON 格式。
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
                                <span class="tiandao-sec-mark" aria-hidden="true"></span>
                                <span class="tiandao-sec-title">向量接口</span>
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
                                    <div id="tiandao_emb_url_hint" class="tiandao-field-caption">Base URL 或 /embeddings。列表直连失败时会通过酒馆后端转发 Key 拉取，实际向量请求仍需直连。</div>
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
                                <span class="tiandao-sec-mark" aria-hidden="true"></span>
                                <span class="tiandao-sec-title">向量索引</span>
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
                                <span class="tiandao-sec-mark" aria-hidden="true"></span>
                                <span class="tiandao-sec-title">记忆维护</span>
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
                            <div class="tiandao-panel-title"><span class="tiandao-sec-mark" aria-hidden="true"></span><span class="tiandao-sec-title">备份恢复</span></div>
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
                                <span class="tiandao-sec-mark" aria-hidden="true"></span>
                                <span class="tiandao-sec-title">导入导出</span>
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
                        <div class="tiandao-card-panel tiandao-settings-card">
                            <div class="tiandao-panel-title tiandao-theme-heading">
                                <span class="tiandao-sec-mark" aria-hidden="true"></span>
                                <span class="tiandao-sec-title">主题外观</span>
                                <span id="tiandao_theme_current" class="tiandao-dock-chip" aria-live="polite">玫瑰花窗</span>
                            </div>
                            <div id="tiandao_theme_gallery" class="tiandao-theme-gallery" role="group" aria-label="八款特色主题">
                                <button type="button" class="tiandao-theme-pick-card active" data-theme-pick="rose" aria-pressed="true">
                                    <span class="tiandao-theme-pick-head">
                                        <span class="tiandao-theme-sample-orb" aria-hidden="true"></span>
                                        <strong>玫瑰花窗</strong>
                                        <span class="tiandao-theme-check" aria-hidden="true">✓</span>
                                    </span>
                                    <span class="tiandao-theme-pick-craft">象牙玻璃 · 莓红玫瑰 · 细铜嵌条</span>
                                </button>
                                <button type="button" class="tiandao-theme-pick-card" data-theme-pick="moonveil" aria-pressed="false">
                                    <span class="tiandao-theme-pick-head">
                                        <span class="tiandao-theme-sample-orb" aria-hidden="true"></span>
                                        <strong>月白蝶梦</strong>
                                        <span class="tiandao-theme-check" aria-hidden="true">✓</span>
                                    </span>
                                    <span class="tiandao-theme-pick-craft">月白绢纱 · 雾紫蝶翼 · 银线弦月</span>
                                </button>
                                <button type="button" class="tiandao-theme-pick-card" data-theme-pick="emerald" aria-pressed="false">
                                    <span class="tiandao-theme-pick-head">
                                        <span class="tiandao-theme-sample-orb" aria-hidden="true"></span>
                                        <strong>翡翠鎏金</strong>
                                        <span class="tiandao-theme-check" aria-hidden="true">✓</span>
                                    </span>
                                    <span class="tiandao-theme-pick-craft">孔雀翎扇 · 阶梯金线 · 祖母绿切面</span>
                                </button>
                                <button type="button" class="tiandao-theme-pick-card" data-theme-pick="threadbook" aria-pressed="false">
                                    <span class="tiandao-theme-pick-head">
                                        <span class="tiandao-theme-sample-orb" aria-hidden="true"></span>
                                        <strong>线装手札</strong>
                                        <span class="tiandao-theme-check" aria-hidden="true">✓</span>
                                    </span>
                                    <span class="tiandao-theme-pick-craft">竹纸朱丝栏 · 包背线装脊 · 书卷宋</span>
                                </button>
                                <button type="button" class="tiandao-theme-pick-card" data-theme-pick="starglass" aria-pressed="false">
                                    <span class="tiandao-theme-pick-head">
                                        <span class="tiandao-theme-sample-orb" aria-hidden="true"></span>
                                        <strong>琉璃星夜</strong>
                                        <span class="tiandao-theme-check" aria-hidden="true">✓</span>
                                    </span>
                                    <span class="tiandao-theme-pick-craft">鎏金星象仪 · 幻彩折光边 · 八芒罗盘</span>
                                </button>
                                <button type="button" class="tiandao-theme-pick-card" data-theme-pick="washipaper" aria-pressed="false">
                                    <span class="tiandao-theme-pick-head">
                                        <span class="tiandao-theme-sample-orb" aria-hidden="true"></span>
                                        <strong>和纸剪影</strong>
                                        <span class="tiandao-theme-check" aria-hidden="true">✓</span>
                                    </span>
                                    <span class="tiandao-theme-pick-craft">草木纤维纸 · 和纸胶带贴 · 手帐虚线</span>
                                </button>
                                <button type="button" class="tiandao-theme-pick-card" data-theme-pick="pudding" aria-pressed="false">
                                    <span class="tiandao-theme-pick-head">
                                        <span class="tiandao-theme-sample-orb" aria-hidden="true"></span>
                                        <strong>奶盐布丁</strong>
                                        <span class="tiandao-theme-check" aria-hidden="true">✓</span>
                                    </span>
                                    <span class="tiandao-theme-pick-craft">香草奶油边 · 焦糖海盐绿 · 小布丁章</span>
                                </button>
                                <button type="button" class="tiandao-theme-pick-card" data-theme-pick="grimoire" aria-pressed="false">
                                    <span class="tiandao-theme-pick-head">
                                        <span class="tiandao-theme-sample-orb" aria-hidden="true"></span>
                                        <strong>奥术秘典</strong>
                                        <span class="tiandao-theme-check" aria-hidden="true">✓</span>
                                    </span>
                                    <span class="tiandao-theme-pick-craft">天鹅绒法阵 · 哥特鎏金框 · 圣剑血玉</span>
                                </button>
                            </div>
                            <select id="tiandao_widget_theme" class="tiandao-select" aria-label="看板主题" hidden>
                                <option value="rose">玫瑰花窗</option>
                                <option value="moonveil">月白蝶梦</option>
                                <option value="emerald">翡翠鎏金</option>
                                <option value="threadbook">线装手札</option>
                                <option value="starglass">琉璃星夜</option>
                                <option value="washipaper">和纸剪影</option>
                                <option value="pudding">奶盐布丁</option>
                                <option value="grimoire">奥术秘典</option>
                            </select>
                        </div>
                        <div class="tiandao-card-panel tiandao-settings-card">
                            <div class="tiandao-panel-title tiandao-theme-heading">
                                <span class="tiandao-sec-mark" aria-hidden="true"></span>
                                <span class="tiandao-sec-title">字体与悬浮球</span>
                                <button type="button" id="tiandao_reset_appearance_btn" class="tiandao-btn tiandao-btn-sm">恢复默认外观</button>
                            </div>
                            <div class="tiandao-form-row">
                                <label class="tiandao-field-label" for="tiandao_font_family">界面字体</label>
                                <select id="tiandao_font_family" class="tiandao-select">
                                    <option value="inherit">跟随主题</option>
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
                            <div class="tiandao-form-row">
                                <label class="tiandao-field-label" for="tiandao_widget_dock">悬浮球位置</label>
                                <select id="tiandao_widget_dock" class="tiandao-select" aria-describedby="tiandao_widget_dock_hint">
                                    <option value="free">自由移动</option>
                                    <option value="left">贴左收起</option>
                                    <option value="right">贴右收起</option>
                                </select>
                            </div>
                            <div id="tiandao_widget_dock_hint" class="tiandao-field-caption tiandao-appearance-hint">
                                拖到左右边缘收起，向内拖出恢复。悬浮球会自动避开输入框，位置只保存在当前浏览器。
                            </div>
                        </div>
                    </div>
                </div>
            </div>

        </div>

    `;
}
