// Lists the Claude Code sessions of a workspace folder as the Claude Code extension's session list shows them
// (read from its extension.js, version 2.1.332): transcripts ~/.claude/projects/<folder>/<id>.jsonl, title from the
// first and last 64 KiB, sidechain and SDK sessions left out. No vscode import, so test_sessions.js runs it with node.
const fs = require("fs");
const os = require("os");
const path = require("path");

const CHUNK = 65536;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SDK = /"entrypoint":\s*"(sdk-cli|sdk-ts|sdk-py)"/;
const DAEMON = /"sessionKind":\s*"daemon(-worker)?"/;
const RECENT_MS = 5 * 60 * 1000;

const defaultConfigDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM"; // exists, owned by another user
  }
}

// Ids of the sessions open in a running Claude Code process. Claude Code (2.1.337) keeps <config>/sessions/<pid>.json
// with the process's sessionId while the process runs, and removes it when the session's tab is closed. null when there
// is no such folder (older Claude Code).
// shortcut: an entry left by a crashed process whose pid was reused keeps its session locked (the safe side).
function openSessionIds(configDir = defaultConfigDir()) {
  const dir = path.join(configDir, "sessions");
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return null;
  }
  const ids = new Set();
  for (const name of names.filter((n) => /^\d+\.json$/.test(n))) {
    try {
      const { pid, sessionId } = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
      if (sessionId && alive(pid)) ids.add(sessionId);
    } catch {
      // being written
    }
  }
  return ids;
}

// Whether a session may be open: registered by a running process or, without the registry, written in the last 5 minutes.
// A closed session is written once more as it closes, so its time alone would keep it locked for 5 minutes.
const inUse = (open, id, mtimeMs, now = Date.now()) => (open ? open.has(id) : now - mtimeMs < RECENT_MS);

function projectDir(folder, configDir = defaultConfigDir()) {
  const name = folder.replace(/[^a-zA-Z0-9]/g, "-");
  // shortcut: Claude Code shortens names over 200 characters with a hash not reproduced here; such folders are not found
  if (name.length > 200) return null;
  return path.join(configDir, "projects", name);
}

// Last string value of `field` in the JSON lines of `text` (of records of `type`, if given); cut lines are skipped.
function lastField(text, field, type) {
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line.includes(`"${field}":`)) continue;
    try {
      const rec = JSON.parse(line);
      if ((type === undefined || rec.type === type) && typeof rec[field] === "string") return rec[field];
    } catch {
      // a line cut by the 64 KiB window
    }
  }
  return undefined;
}

function firstPrompt(head) {
  for (const line of head.split("\n")) {
    if (!line.includes('"type":"user"') || line.includes('"tool_result"')) continue;
    if (line.includes('"isMeta":true') || line.includes('"isCompactSummary":true')) continue;
    try {
      const content = JSON.parse(line).message?.content;
      const text = typeof content === "string" ? content : content?.find((b) => b.type === "text")?.text;
      if (text?.trim()) return text.trim().replace(/\s+/g, " ").slice(0, 80);
    } catch {
      // cut line
    }
  }
  return undefined;
}

function title(head, tail) {
  return (
    lastField(tail, "customTitle", "custom-title") ?? lastField(head, "customTitle", "custom-title") ??
    lastField(tail, "aiTitle", "ai-title") ?? lastField(head, "aiTitle", "ai-title") ??
    lastField(tail, "lastPrompt") ?? lastField(tail, "summary") ?? firstPrompt(head) ?? "(untitled)"
  );
}

// Sessions the Claude Code list does not show: subagent sidechains, SDK runs, daemons.
function hidden(head, tail) {
  const first = head.slice(0, head.indexOf("\n") >>> 0);
  if (first.includes('"isSidechain":true')) return true;
  const parentLine = head.split("\n").find((l) => l.includes('"parentUuid":')) ?? head;
  return SDK.test(head) || SDK.test(tail) || DAEMON.test(parentLine);
}

async function headTail(file) {
  const fh = await fs.promises.open(file, "r");
  try {
    const { size, mtimeMs } = await fh.stat();
    const buf = Buffer.alloc(Math.min(CHUNK, size));
    await fh.read(buf, 0, buf.length, 0);
    const head = buf.toString("utf8");
    let tail = head;
    if (size > CHUNK) {
      await fh.read(buf, 0, CHUNK, size - CHUNK);
      tail = buf.toString("utf8");
    }
    return { head, tail, size, mtimeMs };
  } finally {
    await fh.close();
  }
}

async function dirSize(dir) {
  let total = 0;
  for (const e of await fs.promises.readdir(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) total += (await fs.promises.stat(path.join(e.parentPath, e.name))).size;
  }
  return total;
}

// A JSON value of VS Code's global state (state.vscdb); undefined if it cannot be read (node:sqlite needs Node 22.5).
function readState(stateDb, key) {
  if (!stateDb) return undefined;
  try {
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(stateDb, { readOnly: true });
    try {
      const row = db.prepare("select value from ItemTable where key = ?").get(key);
      return row ? JSON.parse(row.value) : undefined;
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
}

// Ids the Claude Code extension keeps as archived; empty if they cannot be read.
function archivedIds(stateDb) {
  return new Set(readState(stateDb, "Anthropic.claude-code")?.hiddenSessionIds ?? []);
}

// The part of the window that shows Claude Code's "Sessions" view: "Sidebar" (its default place), "Panel" or
// "AuxiliaryBar" (the secondary side bar), from the layout VS Code keeps in views.customizations, where a moved view
// container has its ViewContainerLocation 0, 1 or 2. null when the view itself was dragged into another container.
function sessionsViewPart(stateDb) {
  const layout = readState(stateDb, "views.customizations") ?? {};
  if (layout.viewLocations?.claudeVSCodeSessionsList) return null;
  const where = layout.viewContainerLocations?.["workbench.view.extension.claude-sessions-sidebar"] ?? 0;
  return ["Sidebar", "Panel", "AuxiliaryBar"][where] ?? null;
}

async function listSessions(folder, opts = {}) {
  const real = await fs.promises.realpath(folder).catch(() => folder);
  const dir = projectDir(real, opts.configDir);
  const open = openSessionIds(opts.configDir);
  if (!dir || !fs.existsSync(dir)) return { dir, sessions: [], registry: !!open };
  const archived = archivedIds(opts.stateDb);
  const now = Date.now();
  const sessions = [];
  for (const name of await fs.promises.readdir(dir)) {
    const id = name.slice(0, -6);
    if (!name.endsWith(".jsonl") || !UUID.test(id)) continue;
    const file = path.join(dir, name);
    const { head, tail, size, mtimeMs } = await headTail(file);
    if (!head || hidden(head, tail)) continue;
    const sidecar = path.join(dir, id);
    const hasSidecar = fs.existsSync(sidecar);
    sessions.push({
      id, file, sidecar: hasSidecar ? sidecar : null, mtimeMs, archived: archived.has(id),
      title: title(head, tail), size: size + (hasSidecar ? await dirSize(sidecar) : 0),
      inUse: inUse(open, id, mtimeMs, now),
    });
  }
  sessions.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return { dir, sessions, registry: !!open };
}

module.exports = { projectDir, title, hidden, listSessions, archivedIds, sessionsViewPart, openSessionIds, inUse };
