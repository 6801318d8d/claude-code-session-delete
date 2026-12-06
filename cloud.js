// Cloud sessions (the "Cloud" tab of the Claude Code panel: claude.ai/code sessions and Remote Control sessions), read and
// deleted through the same API the Claude Code extension and CLI call (read from its extension.js, version 2.1.337):
// GET /v1/sessions, DELETE /v1/sessions/<id>, signed in with Claude Code's own claude.ai login. Deleting a session
// removes it and its data for good, as "Delete" does on claude.ai/code. No vscode import, so test_cloud.js runs it with node.
const fs = require("fs");
const os = require("os");
const path = require("path");

const API = "https://api.anthropic.com";
const BUSY = new Set(["running", "requires_action"]);

function configDir() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
}

// Claude Code's claude.ai login: token from .credentials.json, organization from the global config (.claude.json, in the
// home folder unless CLAUDE_CONFIG_DIR is set). null when Claude Code has no claude.ai login.
// shortcut: on macOS Claude Code keeps the token in the Keychain, not in .credentials.json; cloud sessions are not listed there.
function readAuth(dir = configDir()) {
  const credFile = path.join(dir, ".credentials.json");
  const cfgFile = process.env.CLAUDE_CONFIG_DIR ? path.join(dir, ".claude.json") : path.join(os.homedir(), ".claude.json");
  const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
  const oauth = fs.existsSync(credFile) ? read(credFile).claudeAiOauth : undefined;
  if (!oauth?.accessToken) return null; // signed in with an API key or a cloud provider: no cloud sessions
  if (oauth.expiresAt && oauth.expiresAt < Date.now()) {
    throw new Error("the Claude Code login has expired: send a message in a Claude Code chat to renew it, then retry");
  }
  const org = fs.existsSync(cfgFile) ? read(cfgFile).oauthAccount?.organizationUuid : undefined;
  if (!org) throw new Error(`no organization in ${cfgFile}`);
  return { token: oauth.accessToken, org };
}

function headers({ token, org }) {
  return {
    Authorization: `Bearer ${token}`,
    "anthropic-version": "2023-06-01",
    "anthropic-beta": "ccr-byoc-2025-07-29",
    "x-organization-uuid": org,
  };
}

async function apiError(res, what) {
  const body = await res.text().catch(() => "");
  let msg = body;
  try {
    msg = JSON.parse(body).error?.message ?? body;
  } catch {
    // not JSON
  }
  return new Error(`${what}: HTTP ${res.status} ${msg}`.slice(0, 300));
}

async function listCloudSessions(auth, now = Date.now(), inUseMs = 5 * 60 * 1000) {
  const res = await fetch(`${API}/v1/sessions`, { headers: headers(auth), signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw await apiError(res, "cannot list the cloud sessions");
  const { data } = await res.json();
  return data.map((s) => {
    const updatedMs = Date.parse(s.updated_at);
    return {
      cloud: true,
      id: s.id,
      title: s.title || "(untitled)",
      archived: s.session_status === "archived",
      status: s.session_status,
      updatedMs,
      remoteControl: s.environment_kind === "bridge",
      // a session still working, waiting for an answer or changed a moment ago may be open somewhere
      inUse: BUSY.has(s.session_status) || now - updatedMs < inUseMs,
    };
  }).sort((a, b) => b.updatedMs - a.updatedMs);
}

async function deleteCloudSession(auth, id) {
  const res = await fetch(`${API}/v1/sessions/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: headers(auth),
    signal: AbortSignal.timeout(20000),
  });
  if (res.ok || res.status === 404) return; // 404: already gone
  throw await apiError(res, "not deleted");
}

module.exports = { readAuth, listCloudSessions, deleteCloudSession };
