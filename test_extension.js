// Integration test, run inside a VS Code instance by run_integration_test.js: the dialogs are stubbed, the move to the
// Recycle Bin / Trash is real. Sessions: OLD (archived-like, an hour old, with a sidecar folder) and NEW (written now).
const assert = require("assert");
const fs = require("fs");
const vscode = require("vscode");

exports.run = async () => {
  const { oldFile, oldSidecar, newFile } = JSON.parse(process.env.CSD_TEST);
  let listed;
  vscode.window.showQuickPick = async (items) => { listed = items; return items; };
  vscode.window.showWarningMessage = async (...args) => args[args.length - 1]; // the confirm button
  vscode.window.showInformationMessage = async () => undefined;
  vscode.window.showErrorMessage = async (msg) => { throw new Error(msg); };

  await vscode.extensions.getExtension("6801318d8d.claude-session-delete").activate();
  await vscode.commands.executeCommand("claudeSessionDelete.delete");

  assert.deepStrictEqual(listed.map((i) => i.label), ["Old session"], "only the session not in use is listed");
  assert.ok(!fs.existsSync(oldFile) && !fs.existsSync(oldSidecar), "old session moved to the bin");
  assert.ok(fs.existsSync(newFile), "session in use kept");
};
