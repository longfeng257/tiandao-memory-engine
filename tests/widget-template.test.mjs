import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWidgetMarkup } from '../widget-template.js';

test('floating widget template keeps required runtime hooks unique', () => {
    const markup = buildWidgetMarkup();
    const ids = [...markup.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => id);
    const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
    assert.deepEqual(duplicates, []);
    for (const id of [
        'tiandao_widget_pill', 'tiandao_widget_card',
        'tiandao_tab_ledger_btn', 'tiandao_tab_story_btn', 'tiandao_tab_debug_btn',
        'tiandao_tab_settings_btn', 'tiandao_places_panel', 'tiandao_relationships_panel',
        'tiandao_world_panel', 'tiandao_summary_progress_stop',
    ]) assert.match(markup, new RegExp(`\\bid="${id}"`));
});

