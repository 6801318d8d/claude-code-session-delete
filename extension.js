// A Delete button for Claude Code sessions: the Claude Code extension can only archive them, and archived sessions
// pile up with their transcripts (anthropics/claude-code#91945). The chosen sessions of the workspace (transcript and
// sidecar folder) go to the Recycle Bin / Trash or are deleted permanently, as the user chooses in the confirmation
// dialog; cloud sessions have no Recycle Bin, so they can only be deleted permanently.
const vscode = require("vscode");
const os = require("os");
const fs = require("fs");
const path = require("path");
const { listSessions, sessionsViewPart, openSessionIds, inUse } = require("./sessions");
const { readAuth, listCloudSessions, deleteCloudSession } = require("./cloud");
const { listMemories, pruneIndex } = require("./memories");

const BIN = process.platform === "win32" ? "Recycle Bin" : "Trash";
const TRASH = `Move to ${BIN}`;
const DELETE = "Delete permanently";

const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
const iso = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace("T", " ");

async function remove(p, useTrash) {
  await vscode.workspace.fs.delete(vscode.Uri.file(p), { recursive: true, useTrash });
}

// The menu of the "Select" and "Unselect" buttons.
const SCOPES = [
  { label: "All", description: "sessions and memories", has: () => true },
  { label: "All Local", description: "sessions on this PC", has: (s) => !s.cloud && !s.memory },
  { label: "All Archived", description: "archived sessions on this PC", has: (s) => !s.cloud && !s.memory && s.archived },
  { label: "All Cloud", description: "cloud sessions", has: (s) => !!s.cloud },
  { label: "All Memories", description: "memories of this project", has: (s) => !!s.memory },
];

// A multi-select list with "Select" and "Unselect" in its title bar, each opening the menu All / All Local / All Cloud;
// resolves to the ticked items, or undefined when dismissed. VS Code shows one quick input at a time: the list hides
// while the menu is open, then comes back with its ticks and filter text.
function pickSessions(items, options) {
  return new Promise((resolve) => {
    const qp = vscode.window.createQuickPick();
    const select = { iconPath: new vscode.ThemeIcon("check-all"), tooltip: "Select" };
    const unselect = { iconPath: new vscode.ThemeIcon("clear-all"), tooltip: "Unselect" };
    Object.assign(qp, options, { items, canSelectMany: true, buttons: [select, unselect] });
    let result;
    let inMenu = false;
    qp.onDidTriggerButton(async (button) => {
      const ticked = qp.selectedItems;
      const filterText = qp.value;
      const filter = filterText.trim().toLowerCase();
      inMenu = true;
      const scope = await vscode.window.showQuickPick(SCOPES, {
        title: button.tooltip,
        placeHolder: button === select && filter ? `Those that contain "${filterText.trim()}", never the sessions in use` :
          button === select ? "Never the sessions in use" : undefined,
      });
      inMenu = false;
      let next = ticked;
      if (scope && button === unselect) next = ticked.filter((i) => !scope.has(i.session));
      if (scope && button === select) {
        // the sessions that can be removed and contain the filter text: a subset of what VS Code's fuzzy filter shows
        const has = (text) => text.toLowerCase().includes(filter);
        const shown = items.filter((i) => i.session && !i.inUse && scope.has(i.session) &&
          (has(i.label.replace(/\$\([^)]*\)\s*/g, "")) || has(i.description)));
        next = [...new Set([...ticked, ...shown])];
      }
      qp.value = filterText;
      qp.selectedItems = next;
      qp.show();
    });
    qp.onDidAccept(() => {
      result = [...qp.selectedItems];
      qp.hide();
    });
    qp.onDidHide(() => {
      if (inMenu) return; // hidden by the Select / Unselect menu, shown again after it
      qp.dispose();
      resolve(result);
    });
    qp.show();
  });
}

const CLOSE_PART = {
  Sidebar: "workbench.action.closeSidebar",
  Panel: "workbench.action.closePanel",
  AuxiliaryBar: "workbench.action.closeAuxiliaryBar",
};

// The Claude Code panel reads its Cloud list again only when the list is shown again (or on "Reload Window"): close the
// part of the window that holds its "Sessions" view and open the view again. true if done.
async function refreshSessionsView(stateDb) {
  const part = sessionsViewPart(stateDb);
  if (!part) return false;
  await vscode.commands.executeCommand(CLOSE_PART[part]);
  await vscode.commands.executeCommand("claudeVSCodeSessionsList.focus");
  return true;
}

// MEMORY.md without the entries of the removed memories; with the Recycle Bin, the old MEMORY.md goes there with them.
async function pruneMemoryIndex(dir, names, useTrash) {
  const index = path.join(dir, "MEMORY.md");
  if (!names.length || !fs.existsSync(index)) return;
  const text = fs.readFileSync(index, "utf8");
  const pruned = pruneIndex(text, names);
  if (pruned === text) return;
  if (useTrash) await remove(index, true);
  fs.writeFileSync(index, pruned);
}

async function deleteSessions(stateDb, fromSessionsView) {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.homedir();
  const { dir, sessions, registry } = await listSessions(folder, { stateDb });
  const { dir: memDir, memories } = await listMemories(folder);
  let auth;
  let cloud = [];
  try {
    auth = readAuth();
    if (auth) cloud = await listCloudSessions(auth);
  } catch (e) {
    vscode.window.showWarningMessage(`Cloud sessions not listed: ${e.message}`);
  }
  if (sessions.length === 0 && cloud.length === 0 && memories.length === 0) {
    vscode.window.showInformationMessage(`No Claude Code sessions or memories for ${folder}.`);
    return;
  }
  const why = registry ? "open in Claude Code: close it first" : "changed in the last 5 minutes: close it and wait";
  const free = sessions.filter((s) => !s.inUse).map((s) => ({
    label: `${s.archived ? "$(archive)" : "$(comment-discussion)"} ${s.title}`,
    description: `${s.archived ? "archived · " : ""}${iso(s.mtimeMs)} · ${mb(s.size)}`,
    session: s,
  }));
  // shown, so that no session seems missing, but never deleted: an open session would be written again half-empty
  const busy = sessions.filter((s) => s.inUse).map((s) => ({
    label: `$(lock) ${s.title}`,
    description: `in use, ${why} · ${mb(s.size)}`,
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
  const mem = memories.map((m) => ({
    label: `$(book) ${m.title}`,
    description: `memory · ${iso(m.mtimeMs)} · ${m.description}`,
    session: m,
  }));
  const section = (label, list) =>
    (list.length ? [{ label: `${label} (${list.length})`, kind: vscode.QuickPickItemKind.Separator }, ...list] : []);
  const items = [...section("Sessions", free.filter((i) => !i.session.archived)),
    ...section("Archived sessions", free.filter((i) => i.session.archived)), ...section("Cloud", cloudFree),
    ...section("Memories", mem), ...section("In use", [...busy, ...cloudBusy])];
  const ticked = await pickSessions(items, {
    matchOnDescription: true,
    title: `Claude Code sessions of ${folder} and in the cloud, and the project's memories`,
    placeholder: 'Tick what to remove; "Select" (title bar) ticks all, local, archived, cloud sessions or memories the filter shows',
  });
  const skipped = ticked?.filter((p) => p.inUse) ?? [];
  if (skipped.length) {
    vscode.window.showWarningMessage(
      `Skipped ${skipped.length} session(s) in use: close them${registry ? "" : " and wait 5 minutes"}, then delete them.`);
  }
  const picked = ticked?.filter((p) => p.session && !p.inUse) ?? [];
  if (!picked.length) return;
  const local = picked.filter((p) => !p.session.cloud && !p.session.memory);
  const memPicked = picked.filter((p) => p.session.memory);
  const remote = picked.filter((p) => p.session.cloud).length;
  const total = local.reduce((n, p) => n + p.session.size, 0);
  const nMemories = (n) => `${n} memor${n === 1 ? "y" : "ies"}`;
  const names = picked.slice(0, 15).map((p) => `• ${p.session.memory ? "Memory: " : ""}${p.session.title}`).join("\n") +
    (picked.length > 15 ? "\n…" : "");
  const notes = [
    local.length ? `${local.length} session(s) on this PC, ${mb(total)}, in ${dir}` : "",
    remote ? `${remote} session(s) in the cloud: "${DELETE}" also removes them from claude.ai/code and the Claude app` : "",
    memPicked.length ? `${nMemories(memPicked.length)} of this project, in ${memDir}; their lines leave MEMORY.md` : "",
    "",
    local.length || memPicked.length ? `"${TRASH}": the sessions on this PC and the memories (with the old MEMORY.md) can be restored from the ${BIN}.` : "",
    `"${DELETE}": nothing can be restored.`,
    remote && (local.length || memPicked.length) ? `Cloud sessions have no ${BIN}: "${TRASH}" leaves them as they are.` : "",
  ];
  const what = [local.length + remote ? `${local.length + remote} Claude Code session(s)` : "",
    memPicked.length ? nMemories(memPicked.length) : ""].filter(Boolean).join(" and ");
  const answer = await vscode.window.showWarningMessage(
    `Remove ${what}?`,
    { modal: true, detail: `${names}\n\n${notes.filter((n, i) => n || i === 3).join("\n")}` },
    ...(local.length || memPicked.length ? [TRASH] : []), DELETE);
  if (answer !== TRASH && answer !== DELETE) return;
  const useTrash = answer === TRASH;

  let done = 0;
  let doneCloud = 0;
  let keptCloud = 0;
  const removedMem = [];
  const failed = [];
  for (const { session: s } of picked) {
    try {
      if (s.memory) {
        await remove(s.file, useTrash);
        removedMem.push(s.id);
        continue;
      }
      if (s.cloud) {
        if (useTrash) {
          keptCloud++;
          continue;
        }
        await deleteCloudSession(auth, s.id);
        done++;
        doneCloud++;
        continue;
      }
      // re-checked here: the session may have been resumed while the dialogs were open
      if (inUse(openSessionIds(), s.id, fs.statSync(s.file).mtimeMs)) throw new Error(why);
      await remove(s.file, useTrash);
      if (s.sidecar) await remove(s.sidecar, useTrash);
      done++;
    } catch (e) {
      failed.push(`${s.title}: ${e.message}`);
    }
  }
  try {
    await pruneMemoryIndex(memDir, removedMem, useTrash);
  } catch (e) {
    failed.push(`MEMORY.md not updated: ${e.message}`);
  }
  if (failed.length) vscode.window.showErrorMessage(`Not removed: ${failed.join("; ")}`);
  // started from the Sessions view, so the view is on screen and can be shown again; elsewhere it may be hidden
  const refreshed = doneCloud > 0 && fromSessionsView && await refreshSessionsView(stateDb);
  const doneLocal = done - doneCloud;
  const reload = "Reload Window";
  const count = `${done} session(s)${removedMem.length ? ` and ${nMemories(removedMem.length)}` : ""}`;
  const choice = await vscode.window.showInformationMessage(
    `${useTrash ? `Moved ${count} to the ${BIN}` : `Deleted ${count} permanently`}` +
    `${keptCloud ? `; ${keptCloud} cloud session(s) left as they are (no ${BIN})` : ""}.` +
    (doneCloud && !refreshed ? ' If the Claude Code Cloud list still shows them, switch it to "Local" and back to "Cloud".' : "") +
    (doneLocal ? ' The Claude Code list drops those on this PC after "Reload Window" (it interrupts Claude turns in progress).' : ""),
    ...(doneLocal ? [reload] : []));
  if (choice === reload) vscode.commands.executeCommand("workbench.action.reloadWindow");
}

function activate(context) {
  // VS Code's global state lives next to the extensions' globalStorage folders, on every platform and edition
  const stateDb = path.join(path.dirname(context.globalStorageUri.fsPath), "state.vscdb");
  const run = (fromSessionsView) => () => deleteSessions(stateDb, fromSessionsView)
    .catch((e) => vscode.window.showErrorMessage(`Claude Code session delete: ${e.message}`));
  context.subscriptions.push(
    vscode.commands.registerCommand("claudeSessionDelete.delete", run(false)),
    // the trash button of the "Sessions" view: the same command, which also shows that view's Cloud list again
    vscode.commands.registerCommand("claudeSessionDelete.deleteInSessionsView", run(true)));
}

module.exports = { activate, deactivate() {} };
