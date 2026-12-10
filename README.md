# Claude Code session delete

A small VS Code extension that deletes Claude Code sessions and auto memories, the project's and the global ones. The Claude
Code extension can only archive sessions: archived sessions pile up under "Archived sessions", with their full transcripts on disk
(anthropics/claude-code#91945). Not affiliated with Anthropic; it does not modify the Claude Code extension.

## Use

- the trash button in the header of the Claude Code panels ("Claude Code: Sessions" and the Claude Code
  sidebars);
- right-click inside a Claude Code editor tab;
- Command Palette: "Claude Code: Delete Sessions and Memories…".

A list opens with one section per kind, each with its count: "Sessions", the workspace's sessions on this PC;
"Archived sessions", those of them that Claude Code archived; "Cloud", the cloud sessions of the
Claude Code panel's Cloud tab (claude.ai/code sessions and Remote Control sessions); "Project memories", the auto
memories of the project: the notes Claude keeps for itself, one file each, with their name and description;
"Global memories", the auto memories of the home folder, kept by the sessions started there (without a workspace
folder), which serve as global memories; "In use", the sessions open in Claude Code, shown but never removed.
Sessions show their title, last change and size.
Tick the ones to remove and choose in the confirmation dialog. "Select" and "Unselect", in the list's
title bar, open a menu: "All", "All Local" (the sessions on this PC), "All Archived" (the archived sessions on
this PC), "All Cloud", "All Project Memories" or "All Global Memories". The confirmation
dialog offers:

- "Move to Recycle Bin" ("Move to Trash" on macOS and Linux): the sessions on this PC and the memories
  (with the `MEMORY.md` they were listed in) can be restored from there; cloud sessions have no Recycle Bin and are left as they are;
- "Delete permanently": nothing can be restored; cloud sessions also disappear from claude.ai/code and
  the Claude app, as with "Delete" there.

To remove every archived session, choose "Select" → "All Archived". With text typed in the list, "Select" → "All"
ticks the sessions and memories that contain the typed text in their title or description (never one in use), and keeps
those already ticked. "All Local", "All Archived", "All Cloud", "All Project Memories" and "All Global Memories" do the
same for one kind; "Unselect"
unticks everything ticked, or one kind, whatever the typed text.

After deleting cloud sessions with the trash button of the "Sessions" view, the view closes and opens
again for an instant: the Claude Code panel reads its Cloud list only when the list is shown again, so
the deleted sessions disappear from it. Started elsewhere, switch the Cloud list to "Local" and back to
"Cloud". The Claude Code list drops deleted sessions of this PC after "Developer: Reload Window"
(offered at the end; it interrupts Claude turns in progress).

## How it works

1. It reads the sessions of the first workspace folder (the home folder without one) as the Claude Code
   list does: transcripts `~/.claude/projects/<folder>/<id>.jsonl` (`$CLAUDE_CONFIG_DIR/projects` if set),
   where `<folder>` is the workspace's real path with every character other than a letter or a digit
   replaced by `-`. Title: the renamed title, else the AI title, else the last prompt, the summary or
   the first prompt, read from the first and last 64 KiB. Subagent sidechains, SDK runs and daemons
   are left out.
2. It marks the archived ones, read from VS Code's global state (`state.vscdb`, key
   `Anthropic.claude-code`, `hiddenSessionIds`) with `node:sqlite` (VS Code with Node 22.5 or later;
   otherwise no marks).
3. It lists the sessions open in Claude Code apart, under "In use", with a padlock: Claude would write an
   open session again half-empty, so they are skipped even when ticked. A session is open while a
   running Claude Code process lists it in `~/.claude/sessions/<pid>.json`, the registry Claude Code
   keeps of its processes; it is removed when the session's tab is closed. Without that folder (older
   Claude Code) the sessions written in the last 5 minutes count as open. It checks again before
   removing each session.
4. It moves each ticked session, transcript and sidecar folder `<id>/`, to the Recycle Bin / Trash or
   deletes it permanently, as chosen, with VS Code's own file API.
5. Cloud sessions: it signs in with Claude Code's own claude.ai login (`.credentials.json` in
   `~/.claude`, organization from `~/.claude.json`), lists them with `GET /v1/sessions` and deletes the
   ticked ones with `DELETE /v1/sessions/<id>`, the calls the Claude Code extension and CLI use. Sessions
   still running, waiting for an answer or changed in the last 5 minutes are listed under "In use" and
   skipped. Without a claude.ai login (API key, cloud provider) no cloud sessions are listed; on macOS
   Claude Code keeps the login in the Keychain, which this extension does not read.
6. Memories: Claude Code's auto memory folder of the workspace, one Markdown file per memory indexed by
   `MEMORY.md`: `autoMemoryDirectory` from the workspace's `.claude/settings.local.json`, its
   `.claude/settings.json` or the user's `~/.claude/settings.json`, in that order; else
   `~/.claude/projects/<repository>/memory`, named after the git repository's root as above (the main
   working tree for a worktree), or after the workspace outside a repository. Name and description come
   from each file's front matter. A removed memory's line leaves `MEMORY.md`. Sessions already open keep
   the memories they loaded until they are restarted.
7. Global memories: the memory folder of the home folder, found as in 6 (`~/.claude/projects/<home>/memory`
   unless a setting moves it), with its own `MEMORY.md`. When the workspace's memory folder is that same folder
   (the home folder itself, or one `autoMemoryDirectory` for every project), its memories are listed once, as
   global memories.

The ids of deleted sessions stay in `hiddenSessionIds`, where they are harmless.

Limits: managed (policy) settings, `--settings` and `CLAUDE_CODE_PROJECT_DIR_NAME` are not read for
the memory folder; workspace paths whose folder name would exceed 200 characters (Claude Code shortens them with a
hash) and sessions of the workspace's git worktrees are not listed. Tested with Claude Code 2.1.332 and
VS Code 1.148 on Windows 11; not yet on macOS or Linux.

## Install

Download the `.vsix` from the latest release, then:

    code --install-extension claude-session-delete-<version>.vsix

## Develop

    node test_sessions.js            # unit tests, no VS Code needed
    node test_cloud.js               # unit tests of the cloud calls, with a fake fetch
    node test_memories.js            # unit tests of the memory folder and MEMORY.md
    node run_integration_test.js     # runs the command in a separate VS Code instance on fake sessions
    npx --yes @vscode/vsce@3.2.1 package

`run_integration_test.js` takes the path of the VS Code executable as its argument (default: the
Windows user install).

## License

MIT
