// Integration test, run inside a VS Code instance by run_integration_test.js: the dialogs are stubbed (the last button,
// "Delete permanently", is chosen), the permanent deletion is real. Sessions: OLD (archived-like, an hour old, with a
// sidecar folder), NEW (open in a running process) and one cloud session, served by a fake fetch with a fake claude.ai login,
// two project memories and two global ones (of the home folder, under the fake config folder).
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vscode = require("vscode");

exports.run = async () => {
  const { oldFile, oldSidecar, newFile, memIndex, memOld, memKept, globIndex, globOld, globKept } =
    JSON.parse(process.env.CSD_TEST);
  const config = process.env.CLAUDE_CONFIG_DIR;
  fs.writeFileSync(path.join(config, ".credentials.json"),
    JSON.stringify({ claudeAiOauth: { accessToken: "tok", expiresAt: Date.now() + 3600e3 } }));
  fs.writeFileSync(path.join(config, ".claude.json"), JSON.stringify({ oauthAccount: { organizationUuid: "org-1" } }));
  const deletedCloud = [];
  globalThis.fetch = async (url, init = {}) => {
    const reply = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
    if (init.method === "DELETE") {
      deletedCloud.push(url.split("/").pop());
      return reply({});
    }
    const hourAgo = new Date(Date.now() - 3600e3).toISOString();
    return reply({ data: [{ id: "session_c1", title: "Cloud one", session_status: "idle", updated_at: hourAgo }] });
  };

  let listed;
  const selections = [];
  const warnings = [];
  const labels = (items) => items.map((i) => i.label);
  // the list: each [button, menu choice] in turn, then by hand kept-note and kept-global unticked and the session in use
  // ticked, then OK
  const steps = [[0, "All Local"], [0, "All Cloud"], [1, "All Local"], [0, "All Project Memories"],
    [0, "All Global Memories"], [1, "All Project Memories"], [1, "All"], [0, "All"], [1, "All Global Memories"],
    [0, "All"], [1, undefined]];
  const kept = "$(book) kept-note";
  const gone = "$(book) old-note";
  const gKept = "$(globe) kept-global";
  const gGone = "$(globe) old-global";
  let menuChoice;
  vscode.window.showQuickPick = async (scopes) => scopes.find((s) => s.label === menuChoice);
  let shows = 0;
  vscode.window.createQuickPick = () => {
    const on = {};
    const qp = {
      selectedItems: [],
      value: "",
      onDidTriggerButton: (fn) => { on.button = fn; },
      onDidAccept: (fn) => { on.accept = fn; },
      onDidHide: (fn) => { on.hide = fn; },
      show() {
        if (shows++) return; // shown again after each menu
        listed = qp.items;
        (async () => {
          for (const [b, choice] of steps) {
            menuChoice = choice;
            await on.button(qp.buttons[b]);
            selections.push(labels(qp.selectedItems));
          }
          qp.selectedItems = [...qp.selectedItems.filter((i) => i.label !== kept && i.label !== gKept),
            qp.items.find((i) => i.inUse)];
          on.accept();
        })();
      },
      hide() { on.hide(); },
      dispose() {},
    };
    return qp;
  };
  vscode.window.showWarningMessage = async (...args) => { warnings.push(args[0]); return args[args.length - 1]; };
  let info;
  vscode.window.showInformationMessage = async (msg) => { info = msg; };
  vscode.window.showErrorMessage = async (msg) => { throw new Error(msg); };
  // the layout commands of the Sessions view refresh are recorded, not run (no Claude Code in this instance)
  const ran = [];
  const exec = vscode.commands.executeCommand;
  vscode.commands.executeCommand = async (id, ...rest) => {
    if (id.startsWith("workbench.action.close") || id === "claudeVSCodeSessionsList.focus") return void ran.push(id);
    return exec.call(vscode.commands, id, ...rest);
  };

  await vscode.extensions.getExtension("6801318d8d.claude-session-delete").activate();
  await vscode.commands.executeCommand("claudeSessionDelete.deleteInSessionsView");

  const cloud = "$(cloud) Cloud one";
  const local = "$(comment-discussion) Old session";
  assert.deepStrictEqual(listed.map((i) => i.label),
    ["Sessions (1)", local, "Cloud (1)", cloud, "Project memories (2)", kept, gone, "Global memories (2)", gKept, gGone,
      "In use (1)", "$(lock) Session in use"],
    "each kind in its own section with its count, the session in use listed apart");
  const all = [local, cloud, kept, gone, gKept, gGone];
  assert.deepStrictEqual(selections, [
    [local], [local, cloud], [cloud], [cloud, kept, gone], [cloud, kept, gone, gKept, gGone], [cloud, gKept, gGone], [],
    all, [local, cloud, kept, gone], all, all,
  ], "Select / Unselect by scope, never the session in use; a dismissed menu changes nothing");
  assert.ok(warnings[0].startsWith("Skipped 1 session(s) in use"), `skip warning: ${warnings[0]}`);
  assert.strictEqual(warnings[1], "Remove 2 Claude Code session(s) and 2 memories?");
  assert.ok(!fs.existsSync(oldFile) && !fs.existsSync(oldSidecar), "old session deleted");
  assert.ok(fs.existsSync(newFile), "session in use kept");
  assert.ok(!fs.existsSync(memOld) && fs.existsSync(memKept), "the ticked memory deleted, the other kept");
  assert.strictEqual(fs.readFileSync(memIndex, "utf8"), "- [Kept note](kept_note.md) — stays\n", "its line left MEMORY.md");
  assert.ok(!fs.existsSync(globOld) && fs.existsSync(globKept), "the ticked global memory deleted, the other kept");
  assert.strictEqual(fs.readFileSync(globIndex, "utf8"), "- [Kept global](kept_global.md) — stays\n",
    "its line left the global MEMORY.md");
  assert.ok(info.startsWith("Deleted 2 session(s) and 2 memories permanently."), `final message: ${info}`);
  assert.deepStrictEqual(deletedCloud, ["session_c1"], "cloud session deleted");
  assert.deepStrictEqual(ran, ["workbench.action.closeSidebar", "claudeVSCodeSessionsList.focus"],
    "the Sessions view is shown again, so that its Cloud list is read again");
  assert.ok(!info.includes('"Local" and back'), `no hand refresh asked: ${info}`);
};
