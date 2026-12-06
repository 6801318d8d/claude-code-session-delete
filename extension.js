// A Delete button for Claude Code sessions: the Claude Code extension can only archive them, and archived sessions
// pile up with their transcripts (anthropics/claude-code#91945). The chosen sessions of the workspace (transcript and
// sidecar folder) are deleted permanently, not moved to the Recycle Bin / Trash: the confirmation dialog says so.
const vscode = require("vscode");
const os = require("os");
const fs = require("fs");
const path = require("path");
const { listSessions } = require("./sessions");
const { readAuth, listCloudSessions, deleteCloudSession } = require("./cloud");

const IN_USE_MS = 5 * 60 * 1000; // a transcript written in the last 5 minutes may belong to an open session
const DELETE = "Delete permanently";

const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
const iso = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace("T", " ");

async function remove(p) {
  await vscode.workspace.fs.delete(vscode.Uri.file(p), { recursive: true, useTrash: false });
}

async function deleteSessions(stateDb) {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.homedir();
  const { dir, sessions } = await listSessions(folder, { stateDb });
  let auth;
  let cloud = [];
  try {
    auth = readAuth();
    if (auth) cloud = await listCloudSessions(auth);
  } catch (e) {
    vscode.window.showWarningMessage(`Cloud sessions not listed: ${e.message}`);
  }
  if (sessions.length === 0 && cloud.length === 0) {
    vscode.window.showInformationMessage(`No Claude Code sessions for ${folder}.`);
    return;
  }
  const now = Date.now();
  const inUse = (s) => now - s.mtimeMs < IN_USE_MS;
  const free = sessions.filter((s) => !inUse(s)).map((s) => ({
    label: (s.archived ? "$(archive) " : "") + s.title,
    description: `${s.archived ? "archived · " : ""}${iso(s.mtimeMs)} · ${mb(s.size)}`,
    session: s,
  }));
  // shown, so that no session seems missing, but never deleted: an open session would be written again half-empty
  const busy = sessions.filter(inUse).map((s) => ({
    label: `$(lock) ${s.title}`,
    description: `in use, changed in the last 5 minutes: close it and wait · ${mb(s.size)}`,
    session: s,
    inUse: true,
  }));
  const cloudFree = cloud.filter((s) => !s.inUse).map((s) => ({
    label: `$(cloud) ${s.archived ? "$(archive) " : ""}${s.title}`,
    description: `cloud · ${s.archived ? "archived · " : ""}${s.remoteControl ? "Remote Control · " : ""}${iso(s.updatedMs)}`,
    session: s,
  }));
  const cloudBusy = cloud.filter((s) => s.inUse).map((s) => ({
    label: `$(lock) $(cloud) ${s.title}`,
    description: `cloud · in use (${s.status}) or changed in the last 5 minutes: wait until it is idle`,
    session: s,
    inUse: true,
  }));
  const section = (label, list) => (list.length ? [{ label, kind: vscode.QuickPickItemKind.Separator }, ...list] : []);
  const items = [...section("This PC", free), ...section("Cloud", cloudFree), ...section("In use", [...busy, ...cloudBusy])];
  const ticked = await vscode.window.showQuickPick(items, {
    canPickMany: true,
    matchOnDescription: true,
    title: `Claude Code sessions of ${folder} and in the cloud`,
    placeHolder: 'Tick the sessions to delete permanently; type "archived" and tick the top box to select all archived ones',
  });
  const skipped = ticked?.filter((p) => p.inUse) ?? [];
  if (skipped.length) {
    vscode.window.showWarningMessage(
      `Skipped ${skipped.length} session(s) in use: close them and wait 5 minutes, then delete them.`);
  }
  const picked = ticked?.filter((p) => p.session && !p.inUse) ?? [];
  if (!picked.length) return;
  const local = picked.filter((p) => !p.session.cloud);
  const remote = picked.length - local.length;
  const total = local.reduce((n, p) => n + p.session.size, 0);
  const names = picked.slice(0, 15).map((p) => `• ${p.session.title}`).join("\n") + (picked.length > 15 ? "\n…" : "");
  const where = [
    local.length ? `${local.length} on this PC, ${mb(total)}, in ${dir}` : "",
    remote ? `${remote} in the cloud: they also disappear from claude.ai/code and the Claude app` : "",
  ].filter(Boolean).join("\n");
  const answer = await vscode.window.showWarningMessage(
    `Delete ${picked.length} Claude Code session(s) permanently?`,
    { modal: true, detail: `${names}\n\n${where}\n\nNothing goes to a Recycle Bin / Trash: this cannot be undone.` },
    DELETE);
  if (answer !== DELETE) return;

  let deleted = 0;
  const failed = [];
  for (const { session: s } of picked) {
    try {
      if (s.cloud) {
        await deleteCloudSession(auth, s.id);
        deleted++;
        continue;
      }
      // re-checked here: the session may have been resumed while the dialogs were open
      if (Date.now() - fs.statSync(s.file).mtimeMs < IN_USE_MS) throw new Error("written in the last 5 minutes");
      await remove(s.file);
      if (s.sidecar) await remove(s.sidecar);
      deleted++;
    } catch (e) {
      failed.push(`${s.title}: ${e.message}`);
    }
  }
  if (failed.length) vscode.window.showErrorMessage(`Not deleted: ${failed.join("; ")}`);
  const reload = "Reload Window";
  const choice = await vscode.window.showInformationMessage(
    `Deleted ${deleted} session(s) permanently. The Claude Code list drops them after "Reload Window" ` +
    "(it interrupts Claude turns in progress).", reload);
  if (choice === reload) vscode.commands.executeCommand("workbench.action.reloadWindow");
}

function activate(context) {
  // VS Code's global state lives next to the extensions' globalStorage folders, on every platform and edition
  const stateDb = path.join(path.dirname(context.globalStorageUri.fsPath), "state.vscdb");
  context.subscriptions.push(vscode.commands.registerCommand("claudeSessionDelete.delete", () =>
    deleteSessions(stateDb).catch((e) => vscode.window.showErrorMessage(`Claude Code session delete: ${e.message}`))));
}

module.exports = { activate, deactivate() {} };
