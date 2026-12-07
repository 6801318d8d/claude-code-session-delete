// The auto memory of a workspace as Claude Code keeps it (code.claude.com/docs/en/memory): one Markdown file per memory
// in the memory folder, indexed by MEMORY.md. No vscode import, so test_memories.js runs it with node.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { projectDir } = require("./sessions");

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
};

// The folder of the git repository holding `folder`; the main working tree for a linked worktree, since all worktrees
// of a repository share one memory folder. `folder` itself outside a repository.
function repoRoot(folder) {
  for (let dir = folder; ; dir = path.dirname(dir)) {
    const git = path.join(dir, ".git");
    let stat;
    try {
      stat = fs.statSync(git);
    } catch {
      if (path.dirname(dir) === dir) return folder;
      continue;
    }
    if (stat.isFile()) {
      // a linked worktree: "gitdir: <main>/.git/worktrees/<name>"; a submodule points elsewhere and is a repository itself
      const gitdir = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(git, "utf8"))?.[1].trim();
      const main = gitdir && /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(path.resolve(dir, gitdir));
      if (main) return main[1];
    }
    return dir;
  }
}

// The memory folder of a workspace: autoMemoryDirectory from the local, project or user settings, in Claude Code's
// order of precedence, else <config>/projects/<repository>/memory.
// shortcut: managed (policy) settings, --settings and CLAUDE_CODE_PROJECT_DIR_NAME are not read; read them if needed.
function memoryDir(folder, configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude")) {
  const set = [
    path.join(folder, ".claude", "settings.local.json"),
    path.join(folder, ".claude", "settings.json"),
    path.join(configDir, "settings.json"),
  ].map((f) => readJson(f)?.autoMemoryDirectory)
    // Claude Code takes only an absolute path or one starting with ~/
    .find((v) => typeof v === "string" && (v.startsWith("~/") || path.isAbsolute(v)));
  if (set) return path.normalize(set.startsWith("~/") ? path.join(os.homedir(), set.slice(2)) : set);
  const dir = projectDir(repoRoot(folder), configDir);
  return dir && path.join(dir, "memory");
}

// A field of the YAML front matter, unquoted.
function frontField(text, field) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  const value = new RegExp(`^${field}:\\s*(.*)$`, "m").exec(front)?.[1].trim();
  return value?.replace(/^(["'])(.*)\1$/, "$2") || undefined;
}

async function listMemories(folder, opts = {}) {
  const real = await fs.promises.realpath(folder).catch(() => folder);
  const dir = memoryDir(real, opts.configDir);
  let names = [];
  try {
    names = await fs.promises.readdir(dir);
  } catch {
    return { dir, memories: [] };
  }
  const memories = [];
  for (const name of names.filter((n) => n.endsWith(".md") && n !== "MEMORY.md")) {
    const file = path.join(dir, name);
    const stat = await fs.promises.stat(file);
    if (!stat.isFile()) continue;
    const text = (await fs.promises.readFile(file, "utf8")).slice(0, 4096);
    memories.push({
      memory: true, id: name, file, mtimeMs: stat.mtimeMs, size: stat.size,
      title: frontField(text, "name") ?? name.slice(0, -3), description: frontField(text, "description") ?? "",
    });
  }
  memories.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return { dir, memories };
}

// MEMORY.md without the entries of the removed memory files: the lines whose first link points to one of them.
function pruneIndex(text, removed) {
  const gone = new Set(removed);
  const target = (line) => /\]\(([^)]+)\)/.exec(line)?.[1].replace(/^\.\//, "");
  return text.split(/(?<=\n)/).filter((line) => !gone.has(target(line))).join("");
}

module.exports = { repoRoot, memoryDir, frontField, listMemories, pruneIndex };
