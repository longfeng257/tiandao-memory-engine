import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const root = new URL("../", import.meta.url);
const allowed = new Set(["index.js", "memory-engine.js", "llm-client.js", "raw-vectors.js", "summary-sanitizer.js", "long-term-memory.js", "fact-vectors.js", "host-persistence.js", "memory-backup.js", "task-gate.js", "recovery-store.js", "history-builder.js", "native-visibility.js", "prompt-bridge.js", "host-prompt.js", "state-protocol.js", "character-memory.js", "style.css", "tests/fixtures/widget-preview.html"]);
allowed.add("place-memory.js");
allowed.add("relationship-memory.js");
allowed.add("world-story.js");
allowed.add("widget-template.js");
allowed.add("archive-view-ui.js");
for (const name of ['character-art', 'character-archive', 'character-timeline', 'character-status', 'character-status-sync', 'character-events']) allowed.add(name + '.js');
for (const module of ["todo-memory", "archive-cleanup", "ledger-cleanup", "memory-cleanup", "scene-memory", "narrative-memory", "narrative-view",
    "archive-insights", "growth-continuity", "place-identity", "host-context", "archive-events", "archive-index-cache", "archive-records",
    "archive-retrieval-index", "debounced-task", "evidence-view", "extraction-context", "far-history", "live-archive",
    "memory-plan", "roleplay-context", "source-provenance", "story-clock", "state-variables", "mvu-reader",
    "scene-journeys", "world-delivery", "clue-reminders", "story-consequences", "ledger-overview", "ledger-art"]) {
    allowed.add(module + ".js");
}
allowed.add("ui-redesign-preview.html");

const server = http.createServer(async (request, response) => {
    let path;
    try { path = decodeURIComponent(new URL(request.url, "http://localhost").pathname).slice(1) || "tests/fixtures/widget-preview.html"; }
    catch { response.writeHead(400); response.end("Invalid path"); return; }
    if (!allowed.has(path)) { response.writeHead(404); response.end("Not found"); return; }
    try {
        const content = await readFile(fileURLToPath(new URL(path, root)));
        response.setHeader("Content-Type", path.endsWith(".js") ? "text/javascript; charset=utf-8" : path.endsWith(".css") ? "text/css; charset=utf-8" : "text/html; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        response.end(content);
    } catch { response.writeHead(500); response.end("Preview failed"); }
});
server.listen(17851, "127.0.0.1", () => console.log("Widget fixture: http://127.0.0.1:17851"));
