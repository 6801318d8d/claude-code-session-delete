// Runs test_extension.js in a separate VS Code instance (own profile and extensions folder, fake ~/.claude):
//   node run_integration_test.js [path of the VS Code executable]
// Default executable: %LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe (Windows user install).
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { projectDir } = require("./sessions");
const { memoryDir } = require("./memories");

const exe = process.argv[2] || path.join(process.env.LOCALAPPDATA || "", "Programs", "Microsoft VS Code", "Code.exe");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "csd_it_"));
const ws = path.join(tmp, "workspace");
fs.mkdirSync(ws);
const dir = projectDir(fs.realpathSync.native(ws), path.join(tmp, "claude"));
fs.mkdirSync(dir, { recursive: true });

const line = (o) => JSON.stringify(o) + "\n";
const user = line({ type: "user", parentUuid: null, message: { role: "user", content: "hello" } });
const oldId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const newId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const files = {
  oldFile: path.join(dir, `${oldId}.jsonl`),
  oldSidecar: path.join(dir, oldId),
  newFile: path.join(dir, `${newId}.jsonl`),
  // the workspace is no git repository and no setting moves the memory: <config>/projects/<workspace>/memory
  memIndex: path.join(dir, "memory", "MEMORY.md"),
  memOld: path.join(dir, "memory", "old_note.md"),
  memKept: path.join(dir, "memory", "kept_note.md"),
};
// the global memories: those of the home folder, under the fake config folder
const globalDir = memoryDir(fs.realpathSync.native(os.homedir()), path.join(tmp, "claude"));
if (path.relative(tmp, globalDir).startsWith("..")) {
  // an autoMemoryDirectory in the real ~/.claude settings: the test would delete real memories
  console.error(`FAILED: the global memory folder is ${globalDir}, outside the test folder`);
  process.exit(1);
}
Object.assign(files, {
  globIndex: path.join(globalDir, "MEMORY.md"),
  globOld: path.join(globalDir, "old_global.md"),
  globKept: path.join(globalDir, "kept_global.md"),
});
fs.mkdirSync(globalDir, { recursive: true });
fs.writeFileSync(files.globIndex, "- [Old global](old_global.md) — gone\n- [Kept global](kept_global.md) — stays\n");
fs.writeFileSync(files.globOld, "---\nname: old-global\ndescription: To delete\n---\nx\n");
fs.writeFileSync(files.globKept, "---\nname: kept-global\ndescription: To keep\n---\ny\n");
fs.mkdirSync(path.join(dir, "memory"));
fs.writeFileSync(files.memIndex, "- [Old note](old_note.md) — gone\n- [Kept note](kept_note.md) — stays\n");
fs.writeFileSync(files.memOld, "---\nname: old-note\ndescription: To delete\n---\nx\n");
fs.writeFileSync(files.memKept, "---\nname: kept-note\ndescription: To keep\n---\ny\n");
fs.writeFileSync(files.oldFile, user + line({ type: "ai-title", aiTitle: "Old session" }));
fs.mkdirSync(files.oldSidecar);
fs.writeFileSync(path.join(files.oldSidecar, "tool_result.txt"), "x");
const hourAgo = new Date(Date.now() - 3600e3);
fs.utimesSync(files.oldFile, hourAgo, hourAgo);
fs.utimesSync(files.memOld, hourAgo, hourAgo); // listed after kept_note.md, the newer one
fs.utimesSync(files.globOld, hourAgo, hourAgo);
fs.writeFileSync(files.newFile, user + line({ type: "ai-title", aiTitle: "Session in use" }));
// in use only because a running process (this script) has it open: its transcript is as old as the other one
fs.utimesSync(files.newFile, hourAgo, hourAgo);
fs.mkdirSync(path.join(tmp, "claude", "sessions"));
fs.writeFileSync(path.join(tmp, "claude", "sessions", `${process.pid}.json`), line({ pid: process.pid, sessionId: newId }));

const env = { ...process.env, CLAUDE_CONFIG_DIR: path.join(tmp, "claude"), CSD_TEST: JSON.stringify(files) };
delete env.ELECTRON_RUN_AS_NODE; // set inside VS Code terminals; even empty it makes Code.exe run as plain node
console.log(`running ${exe} on ${ws} ...`);
const r = spawnSync(exe, [
  `--extensionDevelopmentPath=${__dirname}`,
  `--extensionTestsPath=${path.join(__dirname, "test_extension.js")}`,
  `--user-data-dir=${path.join(tmp, "user")}`,
  `--extensions-dir=${path.join(tmp, "extensions")}`,
  "--disable-workspace-trust", "--skip-welcome", "--skip-release-notes", "--new-window", ws,
], { env, encoding: "utf8", timeout: 120e3 });
const out = `${r.stdout || ""}${r.stderr || ""}`;
console.log(out.split("\n").filter((l) => /assert|fail/i.test(l)).slice(-20).join("\n"));
// checked here too, so a test that never ran cannot pass
const deleted = !fs.existsSync(files.oldFile) && !fs.existsSync(files.oldSidecar) && fs.existsSync(files.newFile) &&
  !fs.existsSync(files.globOld) && fs.existsSync(files.globKept);
fs.rmSync(tmp, { recursive: true, force: true });
if (r.status !== 0 || !deleted) {
  console.error(`FAILED: exit ${r.status}${r.error ? `, ${r.error.message}` : ""}`);
  process.exit(1);
}
console.log("ok");
