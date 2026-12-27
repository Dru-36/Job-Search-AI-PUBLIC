const $ = (id) => document.getElementById(id);
const status = (msg, ok) => { $("status").textContent = msg; $("status").className = ok ? "ok" : "bad"; };

async function load() {
  const s = await chrome.storage.local.get(["appUrl", "token", "enabled", "log"]);
  $("appUrl").value = s.appUrl || "http://127.0.0.1:3717";
  $("token").value = s.token || "";
  $("enabled").checked = Boolean(s.enabled);
  const log = s.log || [];
  if (log.length) {
    $("log").replaceChildren(...log.map((e) => {
      const li = document.createElement("li");
      li.textContent = `${e.at.slice(5, 16).replace("T", " ")} · ${e.outcome}${e.company ? ` · ${e.company}` : ""}${e.message ? ` – ${e.message}` : ""}`;
      return li;
    }));
  }
}

$("save").addEventListener("click", async () => {
  await chrome.storage.local.set({ appUrl: $("appUrl").value.trim(), token: $("token").value.trim(), enabled: $("enabled").checked });
  status("Saved.", true);
});

$("test").addEventListener("click", async () => {
  try {
    const base = $("appUrl").value.trim().replace(/\/$/, "");
    let res;
    try {
      res = await fetch(`${base}/api/extension/queue`, { headers: { "x-extension-token": $("token").value.trim() } });
    } catch {
      // Same wording as background.js: the address tried, and where to find the right one.
      throw new Error(`Can't reach the app at ${base}. Open Job Search AI and compare the address under Automation.`);
    }
    if (!res.ok) throw new Error(res.status === 401 ? "Wrong token" : `HTTP ${res.status}`);
    const { items } = await res.json();
    status(`Connected. ${items.length} application(s) waiting.`, true);
  } catch (err) {
    status(err.message.startsWith("Can't reach") ? err.message : `Can't use the app's answer: ${err.message}`, false);
  }
});

$("now").addEventListener("click", async () => {
  status("Working…", true);
  const res = await chrome.runtime.sendMessage({ type: "poll-now" });
  status(res?.error ? res.error : res?.processed ? "Processed one application." : res?.skipped ? `Skipped: ${res.skipped}` : "Nothing waiting.", !res?.error);
  load();
});

load();
