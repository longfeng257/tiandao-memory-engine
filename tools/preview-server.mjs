import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const root = new URL("../", import.meta.url);
const allowed = new Set(["index.js", "memory-engine.js", "llm-client.js", "raw-vectors.js", "summary-sanitizer.js", "long-term-memory.js", "fact-vectors.js", "host-persistence.js", "memory-backup.js", "task-gate.js", "recovery-store.js", "history-builder.js", "native-visibility.js", "prompt-bridge.js", "host-prompt.js", "state-protocol.js", "character-memory.js", "style.css", "tests/fixtures/widget-preview.html"]);
allowed.add("place-memory.js");
allowed.add("place-archive-view.js");
allowed.add("place-empty.js");
allowed.add("faction-empty.js");
for (const theme of ["rose", "moonveil", "emerald", "threadbook", "starglass", "washipaper", "pudding", "grimoire"]) {
    allowed.add(`media/places/${theme}.webp`);
}
allowed.add("relationship-memory.js");
allowed.add("world-story.js");
allowed.add("widget-template.js");
allowed.add("widget-launcher.js");
allowed.add("player-mode.js");
allowed.add("archive-view-ui.js");
allowed.add("archive-frame.js");
allowed.add("world-empty.js");
for (const module of ["character-plans", "character-details", "todo-memory", "archive-cleanup", "ledger-cleanup", "memory-cleanup", "scene-memory", "narrative-memory", "narrative-view",
    "character-status-sync", "character-status", "character-events", "character-archive", "character-art", "character-empty", "character-timeline",
    "ledger-overview", "ledger-art", "world-delivery", "story-consequences", "scene-journeys", "clue-reminders",
    "archive-insights", "growth-continuity", "place-identity", "host-context", "archive-events", "archive-index-cache", "archive-records",
    "archive-retrieval-index", "debounced-task", "evidence-view", "extraction-context", "far-history", "live-archive",
    "memory-plan", "roleplay-context", "source-provenance", "story-clock", "state-variables", "mvu-reader"]) {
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
        const type = path.endsWith(".webp") ? "image/webp" : path.endsWith(".js") ? "text/javascript; charset=utf-8"
            : path.endsWith(".css") ? "text/css; charset=utf-8" : "text/html; charset=utf-8";
        response.setHeader("Content-Type", type);
        response.setHeader("Cache-Control", "no-store");
        response.end(content);
    } catch { response.writeHead(500); response.end("Preview failed"); }
});
server.listen(17851, "127.0.0.1", () => console.log("Widget fixture: http://127.0.0.1:17851"));
