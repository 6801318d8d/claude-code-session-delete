# Claude Code session delete

A small VS Code extension that deletes Claude Code sessions. The Claude Code extension can only archive
them: archived sessions pile up under "Archived sessions", with their full transcripts on disk
(anthropics/claude-code#91945). Not affiliated with Anthropic; it does not modify the Claude Code extension.

## Use

- the trash button in the header of the Claude Code panels ("Claude Code: Sessions" and the Claude Code
  sidebars);
- right-click inside a Claude Code editor tab;
- Command Palette: "Claude Code: Delete Sessions…".

A list of the workspace's sessions opens, with their titles, last change, size and an "archived" mark.
Tick the ones to delete and confirm: they are deleted permanently. They do not go to the Recycle Bin /
Trash, and the deletion cannot be undone.
To delete every archived session, type `archived` in the list and tick the box at the top.

The Claude Code list drops the deleted sessions after "Developer: Reload Window" (offered at the end; it
interrupts Claude turns in progress).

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
3. It lists the sessions written in the last 5 minutes apart, under "In use", with a padlock: they may be
   open, and Claude would write an open session again half-empty, so they are skipped even when ticked.
   It checks again before moving each session.
4. It deletes each ticked session, transcript and sidecar folder `<id>/`, permanently with VS Code's own
   file API (no Recycle Bin / Trash).

The ids of deleted sessions stay in `hiddenSessionIds`, where they are harmless.

Limits: workspace paths whose folder name would exceed 200 characters (Claude Code shortens them with a
hash) and sessions of the workspace's git worktrees are not listed. Tested with Claude Code 2.1.332 and
VS Code 1.148 on Windows 11; not yet on macOS or Linux.

## Install

Download the `.vsix` from the latest release, then:

    code --install-extension claude-session-delete-<version>.vsix

## Develop

    node test_sessions.js            # unit tests, no VS Code needed
    node run_integration_test.js     # runs the command in a separate VS Code instance on fake sessions
    npx --yes @vscode/vsce@3.2.1 package

`run_integration_test.js` takes the path of the VS Code executable as its argument (default: the
Windows user install).

## License

MIT
