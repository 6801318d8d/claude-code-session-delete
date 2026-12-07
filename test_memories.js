// Self-check of memories.js: node test_memories.js (no VS Code needed).
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { repoRoot, memoryDir, frontField, listMemories, pruneIndex } = require("./memories");
const { projectDir } = require("./sessions");

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "csd_mem_")));
const config = path.join(tmp, "claude");
const repo = path.join(tmp, "repo");
const sub = path.join(repo, "src", "lib");
const wt = path.join(tmp, "wt");
fs.mkdirSync(path.join(repo, ".git", "worktrees", "wt"), { recursive: true });
fs.mkdirSync(sub, { recursive: true });
fs.mkdirSync(wt);
fs.writeFileSync(path.join(wt, ".git"), `gitdir: ${path.join(repo, ".git", "worktrees", "wt")}\n`);
fs.mkdirSync(config);

// repository root: from a subfolder, from a linked worktree, outside any repository
assert.strictEqual(repoRoot(sub), repo);
assert.strictEqual(repoRoot(wt), repo);
const plain = path.join(tmp, "plain");
fs.mkdirSync(plain);
assert.strictEqual(repoRoot(plain), plain);

// memory folder: derived from the repository, then the user, project and local settings in rising precedence
assert.strictEqual(memoryDir(sub, config), path.join(projectDir(repo, config), "memory"));
const setting = (file, dir) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ autoMemoryDirectory: dir }));
};
setting(path.join(config, "settings.json"), "~/user_mem");
assert.strictEqual(memoryDir(plain, config), path.join(os.homedir(), "user_mem"));
setting(path.join(plain, ".claude", "settings.json"), path.join(tmp, "project_mem"));
assert.strictEqual(memoryDir(plain, config), path.join(tmp, "project_mem"));
setting(path.join(plain, ".claude", "settings.local.json"), "relative/ignored");
assert.strictEqual(memoryDir(plain, config), path.join(tmp, "project_mem"));
const local = path.join(tmp, "local_mem");
setting(path.join(plain, ".claude", "settings.local.json"), local);
assert.strictEqual(memoryDir(plain, config), local);

assert.strictEqual(frontField('---\nname: a-b\ndescription: "x: y"\n---\nbody', "description"), "x: y");
assert.strictEqual(frontField("no front matter", "name"), undefined);

assert.strictEqual(
  pruneIndex("# Index\n- [A](a.md) — one\n- [B](./b.md) — two\n- [C](c.md) — see [A](a.md)\n- [AB](ab.md)\n", ["a.md", "b.md"]),
  "# Index\n- [C](c.md) — see [A](a.md)\n- [AB](ab.md)\n");

(async () => {
  fs.mkdirSync(local);
  fs.writeFileSync(path.join(local, "MEMORY.md"), "- [Kept](kept.md)\n");
  fs.writeFileSync(path.join(local, "kept.md"), "---\nname: kept-rule\ndescription: A rule\n---\nText\n");
  fs.writeFileSync(path.join(local, "bare.md"), "No front matter\n");
  fs.writeFileSync(path.join(local, "notes.txt"), "not a memory");
  const { dir, memories } = await listMemories(plain, { configDir: config });
  assert.strictEqual(dir, local);
  assert.deepStrictEqual(memories.map((m) => [m.id, m.title, m.description]).sort(),
    [["bare.md", "bare", ""], ["kept.md", "kept-rule", "A rule"]]);
  assert.deepStrictEqual((await listMemories(repo, { configDir: config })).memories, []);
  fs.rmSync(tmp, { recursive: true });
  console.log("ok");
})().catch((e) => { console.error(e); process.exit(1); });
