// Job Search AI extension: polls the local app for applications you approved at Gate 2,
// opens each form in your own browser, fills it, and submits only where allowed.

const DEFAULTS = { appUrl: "http://127.0.0.1:3717", token: "", enabled: false, log: [], clicked: {} };
const AUTO_SUBMIT = ["greenhouse", "lever", "ashby"];
let busy = false;

async function settings() {
  return { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) };
}

async function addLog(entry) {
  const { log } = await settings();
  const next = [{ at: new Date().toISOString(), ...entry }, ...log].slice(0, 20);
  await chrome.storage.local.set({ log: next });
}

/** What to tell the user when the app can't be reached: the address tried and where to find the right one. */
export function unreachableMessage(base) {
  return `Can't reach the app at ${base}. Open Job Search AI and compare the address under Automation.`;
}

async function api(path, init = {}) {
  const s = await settings();
  const base = s.appUrl.replace(/\/$/, "");
  let res;
  try {
    res = await fetch(`${base}${path}`, {
      ...init,
      headers: { ...(init.headers || {}), "x-extension-token": s.token, "content-type": "application/json" },
    });
  } catch {
    // The app isn't running there, or it moved to another port (the Mac app does that when its port is busy).
    throw new Error(unreachableMessage(base));
  }
  if (!res.ok) throw new Error(`${path}: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res;
}

/** Lever and Ashby put the form on a separate page from the posting. */
export function applyUrl(url, source) {
  const u = new URL(url);
  if (source === "lever" && !/\/apply\/?$/.test(u.pathname)) u.pathname = `${u.pathname.replace(/\/$/, "")}/apply`;
  if (source === "ashby" && !/\/application\/?$/.test(u.pathname)) u.pathname = `${u.pathname.replace(/\/$/, "")}/application`;
  return u.toString();
}

function waitForLoad(tabId, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { chrome.tabs.onUpdated.removeListener(listener); reject(new Error("Page took too long to load")); }, timeoutMs);
    function listener(id, info) {
      if (id === tabId && info.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function inject(tabId, func, args = []) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["lib/filler.js"] });
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return res?.result;
}

async function cvBase64(item) {
  const res = await api(item.cvPath);
  const buf = new Uint8Array(await res.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

/**
 * Remembers that Submit was clicked, and how it ended, until the app has been told: a lost report is sent again
 * on the next poll and never leads to a second application. `result` null = forget it.
 */
async function setClicked(item, result) {
  const { clicked } = await settings();
  const rest = { ...clicked };
  delete rest[item.applicationId];
  if (result) rest[item.applicationId] = result;
  await chrome.storage.local.set({ clicked: rest });
}
const LOST = { outcome: "failed", message: "Submit was clicked earlier, but the outcome is unknown. Check with the employer's site or your email before applying again." };

async function report(item, result) {
  if ((await settings()).clicked[item.applicationId]) await setClicked(item, result);
  await api(`/api/extension/result/${item.applicationId}`, { method: "POST", body: JSON.stringify(result) });
  await setClicked(item, null);
  await addLog({ applicationId: item.applicationId, company: item.company, title: item.title, outcome: result.outcome, message: result.message || "" });
}

async function processItem(item) {
  const earlier = (await settings()).clicked[item.applicationId];
  if (earlier) return report(item, earlier);
  const tab = await chrome.tabs.create({ url: applyUrl(item.url, item.source), active: true });
  await waitForLoad(tab.id);
  await sleep(2500); // let single-page forms render
  const cv = await cvBase64(item);
  let filled;
  try {
    filled = await inject(tab.id, (it, b64) => globalThis.JobFiller.fill(it, b64), [item, cv]);
  } catch {
    // No host permission for the page (an employer site reached from a portal), or a browser-internal page.
    filled = null;
  }
  const where = await chrome.tabs.get(tab.id).then((t) => new URL(t.url).hostname).catch(() => "this page");
  if (!filled) return report(item, { outcome: "failed", message: `Couldn't read the form on ${where}: the extension can't open it. Apply there yourself.` });
  if (!filled.fieldCount || (!filled.filled.length && !filled.unknownFields.length)) {
    return report(item, { outcome: "failed", message: `Couldn't read the form on ${where}: no application form was found (a login, the portal's own apply flow, or a posting without a form). Apply there yourself.`, finalUrl: filled.url });
  }

  if (filled.unknownFields.length) {
    return report(item, { outcome: "needs_input", unknownFields: filled.unknownFields, message: `Filled ${filled.filled.length} fields`, finalUrl: filled.url });
  }
  if (!item.autoSubmit || !AUTO_SUBMIT.includes(item.source)) {
    const why = item.dryRun ? "Dry run" : `${item.source} is pre-fill only`;
    return report(item, { outcome: "prefilled", message: `${why}: filled ${filled.filled.length} fields; review and click Submit yourself`, finalUrl: filled.url });
  }

  // You may have sent it back to review while the form was being filled.
  const { items } = await (await api("/api/extension/queue")).json();
  if (!items.some((i) => i.applicationId === item.applicationId)) return addLog({ applicationId: item.applicationId, company: item.company, title: item.title, outcome: "skipped", message: "No longer approved, so it wasn't submitted" });
  await setClicked(item, LOST);
  const click = await inject(tab.id, (source) => globalThis.JobFiller.clickSubmit(source), [item.source]);
  if (!click?.clicked) return report(item, { outcome: "failed", message: click?.message || "Couldn't click Submit" });

  // The page may navigate after submit: poll the tab for a confirmation for up to 30 seconds.
  let last = null;
  for (let i = 0; i < 15; i++) {
    await sleep(2000);
    try {
      last = await inject(tab.id, (before) => globalThis.JobFiller.checkConfirmation(before), [click.before]);
      if (last?.confirmed) return report(item, { outcome: "submitted", confirmation: last.text, finalUrl: last.url });
    } catch {
      // mid-navigation; try again
    }
  }
  return report(item, {
    outcome: "failed",
    message: `Clicked Submit but saw no confirmation${last?.errors?.length ? `; the page shows: ${last.errors.join(" | ")}` : ""}. Check the tab before retrying.`,
    finalUrl: last?.url,
  });
}

export async function poll() {
  if (busy) return { skipped: "busy" };
  const s = await settings();
  if (!s.enabled || !s.token) return { skipped: "disabled" };
  busy = true;
  try {
    const { items } = await (await api("/api/extension/queue")).json();
    if (!items.length) return { processed: 0 };
    const item = items[0]; // one application at a time, at a human pace
    try {
      await processItem(item);
    } catch (err) {
      // After a click, keep what is already stored: this error may only be the report not getting through.
      const stored = (await settings()).clicked[item.applicationId];
      await report(item, stored || { outcome: "failed", message: String(err.message || err) }).catch(() => {});
    }
    return { processed: 1, applicationId: item.applicationId };
  } catch (err) {
    await addLog({ outcome: "error", message: String(err.message || err) });
    return { error: String(err.message || err) };
  } finally {
    busy = false;
  }
}

chrome.runtime.onInstalled.addListener(() => chrome.alarms.create("poll", { periodInMinutes: 2 }));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create("poll", { periodInMinutes: 2 }));
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "poll") poll(); });
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "poll-now") { poll().then(sendResponse); return true; }
  return false;
});
self.jobSearchPoll = poll;
