"use strict";
// Job Search AI desktop wrapper: starts the Next standalone server as a child process (Electron's own Node via
// ELECTRON_RUN_AS_NODE), shows it in a window, lives in the menu bar, and relays notifications from the server.
const { app, BrowserWindow, Menu, Tray, Notification, shell, screen, nativeImage, session } = require("electron");
const { spawn, execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const NAME = "Job Search AI";
const HOME = os.homedir();
const JOB_HOME = process.env.JOB_HOME || path.join(HOME, "Library", "Application Support", NAME);
const LOG_DIR = path.join(HOME, "Library", "Logs", NAME);
const DEV_URL = process.env.JOB_DEV_URL || ""; // dev mode: use an already-running server, spawn nothing
const DEFAULT_PORT = 3717;

app.setName(NAME);
// Electron's own state must not collide with the personal files in JOB_HOME.
app.setPath("userData", path.join(JOB_HOME, ".electron"));
fs.mkdirSync(app.getPath("userData"), { recursive: true });
fs.mkdirSync(LOG_DIR, { recursive: true });

let win = null;
let tray = null;
let child = null;
let appUrl = "";
let notifyServer = null;
let portMoved = false; // the usual port was busy, so the extension's saved address is wrong
let quitting = false;
let booting = false;
const tail = []; // last server log lines, for the error screen
const notifyToken = crypto.randomBytes(24).toString("hex");

// ---------- logging ----------
function rotate(file) {
  try { if (fs.statSync(file).size > 5 * 1024 * 1024) fs.renameSync(file, file + ".1"); } catch {}
}
const mainLogFile = path.join(LOG_DIR, "main.log");
const serverLogFile = path.join(LOG_DIR, "server.log");
rotate(mainLogFile); rotate(serverLogFile);
const serverLog = fs.createWriteStream(serverLogFile, { flags: "a" });
function log(...a) {
  const line = `${new Date().toISOString()} ${a.join(" ")}\n`;
  try { fs.appendFileSync(mainLogFile, line); } catch {}
  if (!app.isPackaged) process.stdout.write(line);
}
function pushTail(chunk) {
  serverLog.write(chunk);
  for (const l of chunk.toString().split("\n")) if (l.trim()) { tail.push(l); if (tail.length > 80) tail.shift(); }
}

// ---------- single instance ----------
if (!app.requestSingleInstanceLock()) { app.exit(0); }
app.on("second-instance", () => showWindow());

// ---------- environment ----------
function loginShellPath() {
  try {
    const out = execFileSync(process.env.SHELL || "/bin/zsh", ["-ilc", 'printf "__P__%s__P__" "$PATH"'], { timeout: 8000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const m = out.match(/__P__(.*?)__P__/s);
    return m ? m[1] : "";
  } catch (e) { log("login shell PATH failed:", e.message); return ""; }
}
function mergedPath() {
  const parts = [...loginShellPath().split(":"), ...(process.env.PATH || "").split(":"), path.join(HOME, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
  return [...new Set(parts.filter(Boolean))].join(":");
}
function readDotEnv(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const raw of fs.readFileSync(file, "utf8").split("\n")) {
    const m = raw.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || raw.trim().startsWith("#")) continue;
    let v = m[2];
    if (/^(".*"|'.*')$/.test(v)) v = v.slice(1, -1); else v = v.replace(/\s+#.*$/, "");
    out[m[1]] = v;
  }
  return out;
}
function isFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(false));
    s.listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
  });
}
async function pickPort(start) {
  const first = Number(process.env.JOB_PORT) || start;
  for (let p = first; p < first + 100; p++) if (await isFree(p)) return p;
  throw new Error(`No free port found from ${first}`);
}

// ---------- notify listener (loopback only, token protected) ----------
function startNotifyListener() {
  if (notifyServer) return Promise.resolve(notifyServer.address().port);
  return new Promise((resolve, reject) => {
    notifyServer = http.createServer((req, res) => {
      const end = (code, msg) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(msg)); };
      if (req.method !== "POST" || req.url !== "/notify") return end(404, { error: "not found" });
      const given = Buffer.from(String(req.headers["x-notify-token"] || ""));
      const want = Buffer.from(notifyToken);
      if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return end(401, { error: "bad token" });
      let body = "";
      req.on("data", (c) => { body += c; if (body.length > 16384) req.destroy(); });
      req.on("end", () => {
        try {
          const { title, body: text, url } = JSON.parse(body);
          if (typeof title !== "string" || !title) return end(400, { error: "title required" });
          notify(title, typeof text === "string" ? text : "", typeof url === "string" ? url : "/today");
          end(200, { ok: true });
        } catch { end(400, { error: "bad json" }); }
      });
    });
    notifyServer.once("error", reject);
    notifyServer.listen(0, "127.0.0.1", () => resolve(notifyServer.address().port));
  });
}
function safePath(url) {
  if (!url) return "/today";
  try {
    const u = new URL(url, appUrl);
    if (u.origin !== new URL(appUrl).origin) return "/today";
    return u.pathname + u.search + u.hash;
  } catch { return "/today"; }
}
function notify(title, body, url) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body });
  const target = safePath(url);
  n.on("click", () => { showWindow(); if (win && appUrl) win.loadURL(appUrl + target); });
  n.show();
}

// ---------- server child ----------
function serverDir() {
  return app.isPackaged ? path.join(process.resourcesPath, "server") : path.join(__dirname, "..", "build", "server");
}
const pidFile = () => path.join(app.getPath("userData"), "server.pid");
function killStale() {
  try {
    const pid = Number(fs.readFileSync(pidFile(), "utf8"));
    if (!pid) return;
    const cmd = execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    if (/server[\\/]server\.js/.test(cmd)) { process.kill(pid, "SIGKILL"); log("killed stale server", pid); }
  } catch {}
  try { fs.unlinkSync(pidFile()); } catch {}
}
function stopServer() {
  return new Promise((resolve) => {
    const c = child;
    child = null;
    if (!c || c.exitCode !== null || c.signalCode) return resolve();
    // The server stops its own Claude/Python children first (about 2 s), so give it longer than that before SIGKILL.
    const t = setTimeout(() => { try { c.kill("SIGKILL"); } catch {} }, 8000);
    c.once("exit", () => { clearTimeout(t); resolve(); });
    try { c.kill("SIGTERM"); } catch { clearTimeout(t); resolve(); }
  });
}
async function waitHealthy(port) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (!child || child.exitCode !== null) throw new Error("The server process exited during start-up.");
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(20_000) });
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error("The server did not answer /api/health within 90 seconds.");
}
async function startServer() {
  const dir = serverDir();
  const entry = path.join(dir, "server.js");
  if (!fs.existsSync(entry)) throw new Error(`Server bundle not found at ${entry}. Run "npm run build" in desktop/.`);
  killStale();
  fs.mkdirSync(path.join(JOB_HOME, "data"), { recursive: true });
  const port = await pickPort(DEFAULT_PORT);
  const notifyPort = await startNotifyListener();
  appUrl = `http://127.0.0.1:${port}`;
  portMoved = port !== DEFAULT_PORT;
  if (portMoved) log("port", DEFAULT_PORT, "is busy, using", port);
  const env = {
    ...process.env,
    ...readDotEnv(path.join(JOB_HOME, ".env.local")),
    ELECTRON_RUN_AS_NODE: "1",
    NODE_ENV: "production",
    PATH: mergedPath(),
    PORT: String(port),
    HOSTNAME: "127.0.0.1",
    APP_URL: appUrl,
    JOB_DESKTOP: "1",
    JOB_HOME,
    JOB_DB_PATH: path.join(JOB_HOME, "data", "app.db"),
    JOB_NOTIFY_URL: `http://127.0.0.1:${notifyPort}/notify`,
    JOB_NOTIFY_TOKEN: notifyToken,
  };
  // Never forced on: a metered API key would silently bypass the Claude subscription.
  if (!readDotEnv(path.join(JOB_HOME, ".env.local")).ANTHROPIC_API_KEY) delete env.ANTHROPIC_API_KEY;
  tail.length = 0;
  pushTail(`--- starting server on ${appUrl} (${new Date().toISOString()}) ---\n`);
  child = spawn(process.execPath, [entry], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] });
  const me = child;
  fs.writeFileSync(pidFile(), String(child.pid));
  child.stdout.on("data", pushTail);
  child.stderr.on("data", pushTail);
  child.on("error", (e) => pushTail(`spawn error: ${e.message}\n`));
  child.on("exit", (code, sig) => {
    pushTail(`--- server exited (code ${code}, signal ${sig}) ---\n`);
    try { fs.unlinkSync(pidFile()); } catch {}
    if (!quitting && child === me) { child = null; showError("The server stopped unexpectedly."); }
  });
  await waitHealthy(port);
}

// ---------- window ----------
const stateFile = () => path.join(app.getPath("userData"), "window-state.json");
function loadState() {
  const def = { width: 1280, height: 860 };
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), "utf8"));
    if (s.x !== undefined) {
      const ok = screen.getAllDisplays().some((d) => { const b = d.workArea; return s.x < b.x + b.width - 50 && s.x + s.width > b.x + 50 && s.y >= b.y - 10 && s.y < b.y + b.height - 50; });
      if (!ok) { delete s.x; delete s.y; }
    }
    return { ...def, ...s };
  } catch { return def; }
}
function saveStateSoon() {
  clearTimeout(saveStateSoon.t);
  saveStateSoon.t = setTimeout(() => {
    if (!win || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    try { fs.writeFileSync(stateFile(), JSON.stringify(win.getNormalBounds ? win.getNormalBounds() : win.getBounds())); } catch {}
  }, 400);
}
function isInternalPage(url) { return url.startsWith("data:") || url.startsWith("file:"); }
function openExternal(url) {
  try { const u = new URL(url); if (["http:", "https:", "mailto:"].includes(u.protocol)) shell.openExternal(url); } catch {}
}
function createWindow() {
  const st = loadState();
  win = new BrowserWindow({
    ...st, minWidth: 900, minHeight: 600, show: false, title: NAME,
    titleBarStyle: "hiddenInset", backgroundColor: "#eff3f7",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.once("ready-to-show", () => win.show());
  for (const ev of ["resize", "move"]) win.on(ev, saveStateSoon);
  win.on("close", (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
  win.on("closed", () => { win = null; });
  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    if (appUrl && new URL(url).origin === new URL(appUrl).origin) { setImmediate(() => win && win.loadURL(url)); } else openExternal(url);
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, url) => {
    if (url === "retry://now") { e.preventDefault(); boot(); return; }
    if (isInternalPage(url)) return;
    if (appUrl && new URL(url).origin === new URL(appUrl).origin) return;
    e.preventDefault(); openExternal(url);
  });
  wc.on("did-finish-load", () => capture());
}
function showWindow() {
  if (!win) createWindow();
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
const PAGE_CSS = `body{margin:0;height:100svh;display:flex;align-items:center;justify-content:center;font:14px -apple-system,system-ui,sans-serif;background:#eff3f7;color:#151c26;-webkit-user-select:none}
@media(prefers-color-scheme:dark){body{background:#10141a;color:#e8ecf1}pre{background:#1a2027!important}}
.drag{position:fixed;top:0;left:0;right:0;height:38px;-webkit-app-region:drag}
.box{max-width:720px;padding:24px;text-align:center}h1{font-size:18px;margin:0 0 8px}p{margin:6px 0;opacity:.7}
.spin{width:28px;height:28px;border:3px solid rgba(110,127,148,.35);border-top-color:#065cbe;border-radius:50%;margin:0 auto 18px;animation:s 1s linear infinite}@keyframes s{to{transform:rotate(360deg)}}
pre{text-align:left;background:#fdfeff;border-radius:8px;padding:12px;max-height:300px;overflow-y:auto;overflow-x:hidden;overflow-wrap:anywhere;font:500 11.5px ui-monospace,Menlo,monospace;font-variant-numeric:slashed-zero;white-space:pre-wrap;-webkit-user-select:text;user-select:text}
a.btn{display:inline-block;margin-top:14px;padding:8px 18px;border-radius:8px;background:#065cbe;color:#fdfeff;text-decoration:none;font-weight:600;white-space:nowrap}a.btn:focus-visible{outline:2px solid #065cbe;outline-offset:2px}`;
function internalPage(inner) {
  const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${NAME}</title><style>${PAGE_CSS}</style><div class="drag"></div>${inner}`;
  if (!win) createWindow();
  win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
}
function showLoading() { internalPage(`<div class="box"><div class="spin"></div><h1>Starting ${NAME}</h1><p>Starting the local server, one moment.</p></div>`); }
function showError(msg) {
  booting = false;
  log("error screen:", msg);
  internalPage(`<div class="box"><h1>${NAME} could not start</h1><p>${esc(msg)}</p><pre>${esc(tail.slice(-40).join("\n") || "(no server output)")}</pre><p>Full logs: ~/Library/Logs/${NAME}/</p><a class="btn" href="retry://now">Retry</a></div>`);
  showWindow();
}
async function boot() {
  if (booting) return;
  booting = true;
  showLoading();
  showWindow();
  try {
    if (DEV_URL) { appUrl = DEV_URL.replace(/\/$/, ""); await startNotifyListener(); log("dev mode, notify at", notifyServer.address().port, "token", notifyToken); }
    else { await stopServer(); await startServer(); }
    booting = false;
    if (portMoved) {
      refreshTray();
      notify("Using a different address", `Port ${DEFAULT_PORT} was busy, so ${NAME} is at ${appUrl}. Update the address in the Chrome extension (Automation page shows it).`, "/automation");
    }
    await win.loadURL(appUrl + "/today").catch(() => win.loadURL(appUrl));
  } catch (e) { showError(e.message || String(e)); }
}
let captured = false;
function capture() {
  const file = process.env.JOB_DESKTOP_CAPTURE;
  if (!file || captured || !win || !appUrl || !win.webContents.getURL().startsWith(appUrl)) return;
  captured = true;
  setTimeout(async () => {
    try { fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG()); log("captured", file, win.webContents.getURL()); } catch (e) { log("capture failed", e.message); }
  }, 2000);
}

// ---------- tray and menus ----------
async function runMorning() {
  try {
    const r = await fetch(`${appUrl}/api/run/start`, { method: "POST", headers: { origin: appUrl }, signal: AbortSignal.timeout(30_000) });
    notify(r.ok ? "Morning check started" : "Morning check failed", r.ok ? "Results will appear in Today's picks." : `The server answered HTTP ${r.status}.`, "/today");
  } catch (e) { notify("Morning check failed", e.message, "/today"); }
}
function go(p) { showWindow(); if (appUrl) win.loadURL(appUrl + p); }
let refreshTray = () => {};
function buildTray() {
  const img = nativeImage.createFromPath(path.join(__dirname, "..", "assets", "trayTemplate.png"));
  img.setTemplateImage(true);
  tray = new Tray(img);
  tray.setToolTip(NAME);
  refreshTray = () => tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Open ${NAME}`, click: () => showWindow() },
    ...(portMoved ? [{ label: `Running at ${appUrl.replace("http://", "")} (update the extension)`, enabled: false }, { type: "separator" }] : []),
    { label: "Today's picks", click: () => go("/today") },
    { label: "Run morning check now", click: () => runMorning() },
    { type: "separator" },
    { label: "Open at login", type: "checkbox", checked: app.getLoginItemSettings().openAtLogin, click: (i) => { app.setLoginItemSettings({ openAtLogin: i.checked }); refreshTray(); } },
    { type: "separator" },
    { label: "Quit", click: () => app.quit() },
  ]));
  refreshTray();
  tray.on("click", () => showWindow());
}
function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: NAME, submenu: [{ role: "about" }, { type: "separator" }, { role: "services" }, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit" }] },
    { role: "editMenu" },
    { label: "View", submenu: [{ role: "reload" }, { role: "forceReload" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn", accelerator: "CommandOrControl+=" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }, ...(app.isPackaged ? [] : [{ role: "toggleDevTools" }])] },
    { role: "windowMenu" },
  ]));
}

// ---------- lifecycle ----------
app.on("before-quit", (e) => {
  if (quitting) return;
  quitting = true;
  if (child) { e.preventDefault(); stopServer().finally(() => app.quit()); }
});
app.on("will-quit", () => { try { if (child) child.kill("SIGKILL"); } catch {} if (notifyServer) notifyServer.close(); });
process.on("exit", () => { try { if (child) child.kill("SIGKILL"); } catch {} });
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => app.quit());
app.on("activate", () => showWindow());
app.on("window-all-closed", () => {}); // keep running in the menu bar

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  app.setAboutPanelOptions({ applicationName: NAME, applicationVersion: app.getVersion() });
  buildMenu();
  buildTray();
  boot();
}).catch((e) => { log("fatal", e.stack || e); app.exit(1); });
