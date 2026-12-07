// Self-check of sessions.js: node test_sessions.js (no VS Code needed).
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { projectDir, title, hidden, listSessions, sessionsViewPart, openSessionIds } = require("./sessions");

const j = (o) => JSON.stringify(o);
const user = j({ type: "user", parentUuid: null, message: { role: "user", content: "Fix the   flaky test\nplease" } });

assert.strictEqual(path.basename(projectDir("c:\\work\\my_project", "X")), "c--work-my-project");
assert.strictEqual(path.basename(projectDir("/home/me/my.app", "X")), "-home-me-my-app");
assert.strictEqual(projectDir("c:\\" + "a".repeat(300), "X"), null);

// title: rename beats AI title, the later record wins, then last prompt, then the first prompt
const ai = (t) => j({ type: "ai-title", aiTitle: t });
const custom = (t) => j({ type: "custom-title", customTitle: t });
assert.strictEqual(title([user, ai("Old")].join("\n"), [ai("New"), custom("Mine")].join("\n")), "Mine");
assert.strictEqual(title(user, [ai("Old"), ai("New")].join("\n")), "New");
assert.strictEqual(title(user, j({ type: "last-prompt", lastPrompt: "Last" })), "Last");
assert.strictEqual(title(user, '{"type":"ai-title","aiTi'), "Fix the flaky test please");

assert.strictEqual(hidden(j({ isSidechain: true }) + "\n" + user, ""), true);
assert.strictEqual(hidden(j({ type: "user", parentUuid: null, entrypoint: "sdk-cli" }), ""), true);
assert.strictEqual(hidden(user, ""), false);

// listSessions on a temporary config dir: a sidechain is left out, the sidecar folder counts in the size
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "csd_"));
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  const dir = projectDir(fs.realpathSync(ws), tmp);
  fs.mkdirSync(path.join(dir, "11111111-1111-1111-1111-111111111111"), { recursive: true });
  fs.writeFileSync(path.join(dir, "11111111-1111-1111-1111-111111111111", "x.txt"), "12345");
  fs.writeFileSync(path.join(dir, "11111111-1111-1111-1111-111111111111.jsonl"), user + "\n" + ai("Kept") + "\n");
  fs.writeFileSync(path.join(dir, "22222222-2222-2222-2222-222222222222.jsonl"), j({ isSidechain: true }) + "\n");
  fs.writeFileSync(path.join(dir, "notes.jsonl"), user);
  const { sessions } = await listSessions(ws, { configDir: tmp, stateDb: path.join(tmp, "none.vscdb") });
  assert.strictEqual(sessions.length, 1);
  assert.strictEqual(sessions[0].title, "Kept");
  assert.strictEqual(sessions[0].archived, false);
  assert.strictEqual(sessions[0].size, fs.statSync(sessions[0].file).size + 5);
  // no registry folder: a session written just now counts as in use
  assert.strictEqual(sessions[0].inUse, true);

  // the registry of open sessions: a live process (this one), a dead one, a file being written
  const reg = path.join(tmp, "sessions");
  fs.mkdirSync(reg);
  const dead = require("child_process").spawnSync(process.execPath, ["-e", "0"]).pid;
  fs.writeFileSync(path.join(reg, `${process.pid}.json`), j({ pid: process.pid, sessionId: "open-1" }));
  fs.writeFileSync(path.join(reg, `${dead}.json`), j({ pid: dead, sessionId: "closed-1" }));
  fs.writeFileSync(path.join(reg, "1.json"), '{"pid":1,"sessi');
  assert.deepStrictEqual([...openSessionIds(tmp)], ["open-1"]);
  assert.strictEqual(openSessionIds(path.join(tmp, "nowhere")), null);
  // with the registry, a session written just now but not open is free (closing a session writes to it once more)
  const again = await listSessions(ws, { configDir: tmp, stateDb: path.join(tmp, "none.vscdb") });
  assert.strictEqual(again.registry, true);
  assert.strictEqual(again.sessions[0].inUse, false);
  fs.writeFileSync(path.join(reg, `${process.pid}.json`), j({ pid: process.pid, sessionId: sessions[0].id }));
  const old = new Date(Date.now() - 3600e3);
  fs.utimesSync(sessions[0].file, old, old);
  // an open session is in use however old its transcript
  assert.strictEqual((await listSessions(ws, { configDir: tmp, stateDb: path.join(tmp, "none.vscdb") })).sessions[0].inUse, true);

  // sessionsViewPart: default place, container moved to the secondary side bar, view dragged elsewhere, no state
  const { DatabaseSync } = require("node:sqlite");
  const stateDb = path.join(tmp, "state.vscdb");
  const db = new DatabaseSync(stateDb);
  db.exec("create table ItemTable (key text unique on conflict replace, value blob)");
  const layout = (v) => db.prepare("insert into ItemTable values ('views.customizations', ?)").run(j(v));
  assert.strictEqual(sessionsViewPart(stateDb), "Sidebar");
  layout({ viewContainerLocations: { "workbench.view.extension.claude-sessions-sidebar": 2 }, viewLocations: {} });
  assert.strictEqual(sessionsViewPart(stateDb), "AuxiliaryBar");
  layout({ viewContainerLocations: {}, viewLocations: { claudeVSCodeSessionsList: "workbench.panel.output" } });
  assert.strictEqual(sessionsViewPart(stateDb), null);
  db.close();
  assert.strictEqual(sessionsViewPart(path.join(tmp, "none.vscdb")), "Sidebar");
  fs.rmSync(tmp, { recursive: true });
  console.log("ok");
})().catch((e) => { console.error(e); process.exit(1); });
