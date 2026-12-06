// Integration test, run inside a VS Code instance by run_integration_test.js: the dialogs are stubbed (the last button,
// "Delete permanently", is chosen), the permanent deletion is real. Sessions: OLD (archived-like, an hour old, with a sidecar folder) and NEW (written now).
const assert = require("assert");
const fs = require("fs");
const vscode = require("vscode");

exports.run = async () => {
  const { oldFile, oldSidecar, newFile } = JSON.parse(process.env.CSD_TEST);
  let listed;
  const selections = [];
  const warnings = [];
  const labels = (items) => items.map((i) => i.label);
  // the list: "Select All", "Unselect All", "Select All" again, then the session in use ticked by hand, then OK
  vscode.window.createQuickPick = () => {
    const on = {};
    const qp = {
      selectedItems: [],
      value: "",
      onDidTriggerButton: (fn) => { on.button = fn; },
      onDidAccept: (fn) => { on.accept = fn; },
      onDidHide: (fn) => { on.hide = fn; },
      show() {
        listed = qp.items;
        for (const b of [0, 1, 0]) {
          on.button(qp.buttons[b]);
          selections.push(labels(qp.selectedItems));
        }
        qp.selectedItems = [...qp.selectedItems, qp.items.find((i) => i.inUse)];
        on.accept();
      },
      hide() { on.hide(); },
      dispose() {},
    };
    return qp;
  };
  vscode.window.showWarningMessage = async (...args) => { warnings.push(args[0]); return args[args.length - 1]; };
  vscode.window.showInformationMessage = async () => undefined;
  vscode.window.showErrorMessage = async (msg) => { throw new Error(msg); };

  await vscode.extensions.getExtension("6801318d8d.claude-session-delete").activate();
  await vscode.commands.executeCommand("claudeSessionDelete.delete");

  assert.deepStrictEqual(listed.map((i) => i.label), ["This PC", "Old session", "In use", "$(lock) Session in use"],
    "the session in use is listed apart");
  assert.deepStrictEqual(selections, [["Old session"], [], ["Old session"]], "Select All skips the session in use");
  assert.ok(warnings[0].startsWith("Skipped 1 session(s) in use"), `skip warning: ${warnings[0]}`);
  assert.ok(!fs.existsSync(oldFile) && !fs.existsSync(oldSidecar), "old session deleted");
  assert.ok(fs.existsSync(newFile), "session in use kept");
};
