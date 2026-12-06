// A Delete button for Claude Code sessions: the Claude Code extension can only archive them, and archived sessions
// pile up with their transcripts (anthropics/claude-code#91945). The chosen sessions of the workspace (transcript and
// sidecar folder) go to the Recycle Bin / Trash or are deleted permanently, as the user chooses in the confirmation
// dialog; cloud sessions have no Recycle Bin, so they can only be deleted permanently.
const vscode = require("vscode");
const os = require("os");
const fs = require("fs");
const path = require("path");
const { listSessions } = require("./sessions");
const { readAuth, listCloudSessions, deleteCloudSession } = require("./cloud");

const IN_USE_MS = 5 * 60 * 1000; // a transcript written in the last 5 minutes may belong to an open session
const BIN = process.platform === "win32" ? "Recycle Bin" : "Trash";
const TRASH = `Move to ${BIN}`;
const DELETE = "Delete permanently";

const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
const iso = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace("T", " ");

async function remove(p, useTrash) {
  await vscode.workspace.fs.delete(vscode.Uri.file(p), { recursive: true, useTrash });
}

// A multi-select list with "Select All" and "Unselect All" in its title bar; resolves to the ticked items, or undefined
// when dismissed.
function pickSessions(items, options) {
  return new Promise((resolve) => {
    const qp = vscode.window.createQuickPick();
    const selectAll = { iconPath: new vscode.ThemeIcon("check-all"), tooltip: "Select All" };
    const unselectAll = { iconPath: new vscode.ThemeIcon("clear-all"), tooltip: "Unselect All" };
    Object.assign(qp, options, { items, canSelectMany: true, buttons: [selectAll, unselectAll] });
    let result;
    qp.onDidTriggerButton((button) => {
      if (button === unselectAll) {
        qp.selectedItems = [];
        return;
      }
      // the sessions that can be removed and contain the filter text: a subset of what VS Code's fuzzy filter shows
      const filter = qp.value.trim().toLowerCase();
      const has = (text) => text.toLowerCase().includes(filter);
      const shown = items.filter((i) => i.session && !i.inUse &&
        (has(i.label.replace(/\$\([^)]*\)\s*/g, "")) || has(i.description)));
      qp.selectedItems = [...new Set([...qp.selectedItems, ...shown])];
    });
    qp.onDidAccept(() => {
      result = [...qp.selectedItems];
      qp.hide();
    });
    qp.onDidHide(() => {
      qp.dispose();
      resolve(result);
    });
    qp.show();
  });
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
  const ticked = await pickSessions(items, {
    matchOnDescription: true,
    title: `Claude Code sessions of ${folder} and in the cloud`,
    placeholder: 'Tick the sessions to remove; "Select All" (title bar) ticks those the filter shows, e.g. type "archived"',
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
  const notes = [
    local.length ? `${local.length} on this PC, ${mb(total)}, in ${dir}` : "",
    remote ? `${remote} in the cloud: "${DELETE}" also removes them from claude.ai/code and the Claude app` : "",
    "",
    local.length ? `"${TRASH}": the sessions on this PC can be restored from the ${BIN}.` : "",
    `"${DELETE}": nothing can be restored.`,
    local.length && remote ? `Cloud sessions have no ${BIN}: "${TRASH}" leaves them as they are.` : "",
  ];
  const answer = await vscode.window.showWarningMessage(
    `Remove ${picked.length} Claude Code session(s)?`,
    { modal: true, detail: `${names}\n\n${notes.filter((n, i) => n || i === 2).join("\n")}` },
    ...(local.length ? [TRASH] : []), DELETE);
  if (answer !== TRASH && answer !== DELETE) return;
  const useTrash = answer === TRASH;

  let done = 0;
  let keptCloud = 0;
  const failed = [];
  for (const { session: s } of picked) {
    try {
      if (s.cloud) {
        if (useTrash) {
          keptCloud++;
          continue;
        }
        await deleteCloudSession(auth, s.id);
        done++;
        continue;
      }
      // re-checked here: the session may have been resumed while the dialogs were open
      if (Date.now() - fs.statSync(s.file).mtimeMs < IN_USE_MS) throw new Error("written in the last 5 minutes");
      await remove(s.file, useTrash);
      if (s.sidecar) await remove(s.sidecar, useTrash);
      done++;
    } catch (e) {
      failed.push(`${s.title}: ${e.message}`);
    }
  }
  if (failed.length) vscode.window.showErrorMessage(`Not removed: ${failed.join("; ")}`);
  const reload = "Reload Window";
  const choice = await vscode.window.showInformationMessage(
    `${useTrash ? `Moved ${done} session(s) to the ${BIN}` : `Deleted ${done} session(s) permanently`}` +
    `${keptCloud ? `; ${keptCloud} cloud session(s) left as they are (no ${BIN})` : ""}. ` +
    'The Claude Code list drops them after "Reload Window" (it interrupts Claude turns in progress).', reload);
  if (choice === reload) vscode.commands.executeCommand("workbench.action.reloadWindow");
}

function activate(context) {
  // VS Code's global state lives next to the extensions' globalStorage folders, on every platform and edition
  const stateDb = path.join(path.dirname(context.globalStorageUri.fsPath), "state.vscdb");
  context.subscriptions.push(vscode.commands.registerCommand("claudeSessionDelete.delete", () =>
    deleteSessions(stateDb).catch((e) => vscode.window.showErrorMessage(`Claude Code session delete: ${e.message}`))));
}

module.exports = { activate, deactivate() {} };
