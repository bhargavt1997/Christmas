"use strict";

const http = require("node:http");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const DEFAULT_PUBLIC_DIR = path.join(__dirname, "public");
const DEFAULT_DATA_FILE = path.join(__dirname, "data", "greetings.json");
const MAX_BODY_BYTES = 16 * 1024;
const MAX_NAME_LENGTH = 60;
const MAX_MESSAGE_LENGTH = 280;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

/**
 * Serialized JSON-file store for greetings with atomic write-and-rename.
 */
class GreetingStore {
  constructor(dataFile) {
    this.dataFile = dataFile;
    this.greetings = [];
    this.writeQueue = Promise.resolve();
  }

  async init() {
    await fsp.mkdir(path.dirname(this.dataFile), { recursive: true });
    try {
      const raw = await fsp.readFile(this.dataFile, "utf8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        this.greetings = parsed.filter(
          (item) =>
            item &&
            typeof item.id === "string" &&
            typeof item.name === "string" &&
            typeof item.message === "string"
        );
      }
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
      await this.#persist();
    }
  }

  list() {
    return this.greetings.slice();
  }

  async add(name, message) {
    const entry = {
      id: crypto.randomUUID(),
      name,
      message,
      opened: false,
      createdAt: new Date().toISOString(),
    };
    this.greetings.push(entry);
    await this.#enqueuePersist();
    return entry;
  }

  async setOpened(id, opened) {
    const entry = this.greetings.find((item) => item.id === id);
    if (!entry) {
      return null;
    }
    entry.opened = opened;
    await this.#enqueuePersist();
    return entry;
  }

  #enqueuePersist() {
    const task = this.writeQueue.then(() => this.#persist());
    this.writeQueue = task.catch(() => {});
    return task;
  }

  async #persist() {
    const tempFile = `${this.dataFile}.${process.pid}.${Date.now()}.tmp`;
    const payload = JSON.stringify(this.greetings, null, 2);
    await fsp.writeFile(tempFile, payload, "utf8");
    await fsp.rename(tempFile, this.dataFile);
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Robots-Tag": "none",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

function sendText(res, statusCode, text, contentType = "text/plain; charset=utf-8") {
  res.writeHead(statusCode, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "X-Robots-Tag": "none",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(text);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Request body too large."), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error("Invalid JSON body."), { statusCode: 400 }));
      }
    });
    req.on("error", (err) => reject(err));
  });
}

function escapeJsonForHtml(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

async function createAppServer(options = {}) {
  const publicDir = options.publicDir || DEFAULT_PUBLIC_DIR;
  const dataFile = options.dataFile || process.env.DATA_FILE || DEFAULT_DATA_FILE;
  const store = new GreetingStore(dataFile);
  await store.init();

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      const pathname = decodeURIComponent(url.pathname);

      if (pathname === "/api/health" && req.method === "GET") {
        sendJson(res, 200, { ok: true, count: store.list().length });
        return;
      }

      if (pathname === "/api/greetings" && req.method === "GET") {
        sendJson(res, 200, store.list());
        return;
      }

      if (pathname === "/api/greetings" && req.method === "POST") {
        const body = await readJsonBody(req);
        if (typeof body.name !== "string" || typeof body.message !== "string") {
          sendJson(res, 400, { error: "Name and message must be strings." });
          return;
        }
        const name = body.name.trim();
        const message = body.message.trim();
        if (!name || !message) {
          sendJson(res, 400, { error: "Please enter your name and a greeting." });
          return;
        }
        if (name.length > MAX_NAME_LENGTH) {
          sendJson(res, 400, { error: `Name must be at most ${MAX_NAME_LENGTH} characters.` });
          return;
        }
        if (message.length > MAX_MESSAGE_LENGTH) {
          sendJson(res, 400, { error: `Greeting must be at most ${MAX_MESSAGE_LENGTH} characters.` });
          return;
        }
        const created = await store.add(name, message);
        sendJson(res, 201, created);
        return;
      }

      if (pathname.startsWith("/api/greetings/") && req.method === "PATCH") {
        const id = pathname.slice("/api/greetings/".length);
        if (!id || id.includes("/")) {
          sendJson(res, 404, { error: "Greeting not found." });
          return;
        }
        const body = await readJsonBody(req);
        if (typeof body.opened !== "boolean") {
          sendJson(res, 400, { error: "Field 'opened' must be a boolean." });
          return;
        }
        const updated = await store.setOpened(id, body.opened);
        if (!updated) {
          sendJson(res, 404, { error: "Greeting not found." });
          return;
        }
        sendJson(res, 200, updated);
        return;
      }

      if (req.method !== "GET" && req.method !== "HEAD") {
        sendJson(res, 405, { error: "Method not allowed." });
        return;
      }

      if (pathname === "/" || pathname === "/index.html") {
        const template = await fsp.readFile(path.join(publicDir, "index.html"), "utf8");
        const html = template.replace(
          "__INITIAL_GREETINGS__",
          () => escapeJsonForHtml(store.list())
        );
        sendText(res, 200, req.method === "HEAD" ? "" : html, MIME_TYPES[".html"]);
        return;
      }

      if (pathname === "/wish.html" || pathname === "/wish") {
        const html = await fsp.readFile(path.join(publicDir, "wish.html"), "utf8");
        sendText(res, 200, req.method === "HEAD" ? "" : html, MIME_TYPES[".html"]);
        return;
      }

      const staticFiles = new Set(["/styles.css", "/app.js"]);
      if (staticFiles.has(pathname)) {
        const filePath = path.join(publicDir, pathname.slice(1));
        if (fs.existsSync(filePath)) {
          const ext = path.extname(filePath);
          const content = await fsp.readFile(filePath, "utf8");
          sendText(res, 200, req.method === "HEAD" ? "" : content, MIME_TYPES[ext]);
          return;
        }
      }

      sendText(res, 404, "Not found");
    } catch (error) {
      if (error && error.statusCode) {
        sendJson(res, error.statusCode, { error: error.message });
        return;
      }
      console.error("Server error:", error);
      sendJson(res, 500, { error: "Internal server error." });
    }
  });

  return { server, store };
}

async function main() {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || "0.0.0.0";
  const { server } = await createAppServer();
  server.listen(port, host, () => {
    console.log(`Christmas Greetings Tree listening on http://localhost:${port}`);
  });
}

if (require.main === module) {
  main().catch((error) => {
    console.error("Failed to start server:", error);
    process.exit(1);
  });
}

module.exports = { createAppServer, GreetingStore };
