// Unit tests of cloud.js with a fake fetch and a fake config folder: node test_cloud.js
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "csd_cloud_"));
process.env.CLAUDE_CONFIG_DIR = tmp;
const { readAuth, listCloudSessions, deleteCloudSession } = require("./cloud");

const write = (name, obj) => fs.writeFileSync(path.join(tmp, name), JSON.stringify(obj));
const calls = [];
const reply = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });

(async () => {
  try {
    assert.strictEqual(readAuth(), null, "no claude.ai login: no cloud sessions, no error");

    write(".credentials.json", { claudeAiOauth: { accessToken: "tok", expiresAt: Date.now() - 1000 } });
    write(".claude.json", { oauthAccount: { organizationUuid: "org-1" } });
    assert.throws(() => readAuth(), /expired/);

    write(".credentials.json", { claudeAiOauth: { accessToken: "tok", expiresAt: Date.now() + 3600e3 } });
    const auth = readAuth();
    assert.deepStrictEqual(auth, { token: "tok", org: "org-1" });

    const now = Date.parse("2026-12-06T12:00:00Z");
    global.fetch = async (url, opts = {}) => {
      calls.push({ url, method: opts.method ?? "GET", headers: opts.headers });
      if (!opts.method) {
        return reply(200, { data: [
          { id: "session_old", title: "Old", session_status: "archived", environment_kind: "bridge", updated_at: "2026-06-01T00:00:00Z" },
          { id: "session_run", title: "Busy", session_status: "running", environment_kind: "anthropic_cloud", updated_at: "2026-12-01T00:00:00Z" },
          { id: "session_new", title: "", session_status: "idle", environment_kind: "bridge", updated_at: "2026-12-06T11:58:00Z" },
        ] });
      }
      if (url.endsWith("/session_gone")) return reply(404, { error: { message: "not found" } });
      if (url.endsWith("/session_bad")) return reply(500, { error: { message: "boom" } });
      return reply(204, {});
    };

    const list = await listCloudSessions(auth, now);
    assert.deepStrictEqual(list.map((s) => [s.id, s.title, s.archived, s.inUse, s.remoteControl]), [
      ["session_new", "(untitled)", false, true, true], // changed 2 minutes ago
      ["session_run", "Busy", false, true, false], // still running
      ["session_old", "Old", true, false, true],
    ]);
    assert.strictEqual(calls[0].headers["x-organization-uuid"], "org-1");
    assert.strictEqual(calls[0].headers.Authorization, "Bearer tok");

    await deleteCloudSession(auth, "session_old");
    assert.deepStrictEqual([calls[1].method, calls[1].url], ["DELETE", "https://api.anthropic.com/v1/sessions/session_old"]);
    await deleteCloudSession(auth, "session_gone"); // already gone: no error
    await assert.rejects(deleteCloudSession(auth, "session_bad"), /HTTP 500 boom/);
    console.log("ok");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
