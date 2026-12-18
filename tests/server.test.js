"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createAppServer } = require("../server");

async function startTestServer(dataFile) {
  const { server } = await createAppServer({ dataFile });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

describe("Christmas Greetings Tree server", () => {
  let tmpDir;
  let dataFile;
  let instance;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "christmas-tree-test-"));
    dataFile = path.join(tmpDir, "greetings.json");
    instance = await startTestServer(dataFile);
  });

  afterEach(async () => {
    if (instance) await instance.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("serves index.html, wish.html, styles.css, and app.js", async () => {
    const [homeRes, wishRes, cssRes, jsRes] = await Promise.all([
      fetch(`${instance.baseUrl}/`),
      fetch(`${instance.baseUrl}/wish.html`),
      fetch(`${instance.baseUrl}/styles.css`),
      fetch(`${instance.baseUrl}/app.js`),
    ]);

    assert.equal(homeRes.status, 200);
    assert.equal(wishRes.status, 200);
    assert.equal(cssRes.status, 200);
    assert.equal(jsRes.status, 200);

    const homeHtml = await homeRes.text();
    const wishHtml = await wishRes.text();
    const appJs = await jsRes.text();
    assert.match(homeHtml, /Christmas Greetings Tree/);
    assert.match(homeHtml, /window\.LOCAL_INITIAL_GREETINGS = \[\];/);
    assert.match(wishHtml, /Leave a little magic/);
    assert.match(appJs, /Sending your greeting\.\.\./);
    assert.match(appJs, /setTimeout\(resolve,\s*2500\)/);
  });

  it("creates, lists, updates, and persists greetings across restarts", async () => {
    const createRes = await fetch(`${instance.baseUrl}/api/greetings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "  Alice  ",
        message: "  Warm wishes for a joyful holiday! </script> ",
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.name, "Alice");
    assert.equal(created.message, "Warm wishes for a joyful holiday! </script>");
    assert.equal(created.opened, false);
    assert.ok(created.id);

    const patchRes = await fetch(`${instance.baseUrl}/api/greetings/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ opened: true }),
    });
    assert.equal(patchRes.status, 200);
    const updated = await patchRes.json();
    assert.equal(updated.opened, true);

    const homeHtml = await (await fetch(`${instance.baseUrl}/`)).text();
    assert.ok(!homeHtml.includes("</script> \""));
    assert.ok(homeHtml.includes("\\u003c/script>"));

    // Restart server against the same dataFile to verify persistence
    await instance.close();
    instance = await startTestServer(dataFile);

    const listRes = await fetch(`${instance.baseUrl}/api/greetings`);
    assert.equal(listRes.status, 200);
    const greetings = await listRes.json();
    assert.equal(greetings.length, 1);
    assert.equal(greetings[0].id, created.id);
    assert.equal(greetings[0].name, "Alice");
    assert.equal(greetings[0].opened, true);
  });

  it("validates greeting payloads and handles missing IDs", async () => {
    const emptyRes = await fetch(`${instance.baseUrl}/api/greetings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "   ", message: "Hi" }),
    });
    assert.equal(emptyRes.status, 400);

    const longNameRes = await fetch(`${instance.baseUrl}/api/greetings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "a".repeat(61), message: "Hi" }),
    });
    assert.equal(longNameRes.status, 400);

    const longMessageRes = await fetch(`${instance.baseUrl}/api/greetings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Bob", message: "a".repeat(281) }),
    });
    assert.equal(longMessageRes.status, 400);

    const badPatchRes = await fetch(`${instance.baseUrl}/api/greetings/nonexistent`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ opened: true }),
    });
    assert.equal(badPatchRes.status, 404);
  });
});
