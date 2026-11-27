// Integration test, run inside a VS Code instance by run_integration_test.js: the dialogs are stubbed, the move to the
// Recycle Bin / Trash is real. Sessions: OLD (archived-like, an hour old, with a sidecar folder) and NEW (written now).
const assert = require("assert");
const fs = require("fs");
const vscode = require("vscode");

exports.run = async () => {
  const { oldFile, oldSidecar, newFile } = JSON.parse(process.env.CSD_TEST);
  let listed;
  const warnings = [];
  vscode.window.showQuickPick = async (items) => { listed = items; return items; }; // ticks everything
  vscode.window.showWarningMessage = async (...args) => { warnings.push(args[0]); return args[args.length - 1]; };
  vscode.window.showInformationMessage = async () => undefined;
  vscode.window.showErrorMessage = async (msg) => { throw new Error(msg); };

  await vscode.extensions.getExtension("6801318d8d.claude-session-delete").activate();
  await vscode.commands.executeCommand("claudeSessionDelete.delete");

  assert.deepStrictEqual(listed.map((i) => i.label), ["Old session", "In use", "$(lock) Session in use"],
    "the session in use is listed apart");
  assert.ok(warnings[0].startsWith("Skipped 1 session(s) in use"), `skip warning: ${warnings[0]}`);
  assert.ok(!fs.existsSync(oldFile) && !fs.existsSync(oldSidecar), "old session moved to the bin");
  assert.ok(fs.existsSync(newFile), "session in use kept");
};
