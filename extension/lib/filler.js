/*
 * Job Search AI form filler. Injected into an application page by the extension
 * (and loaded directly by the tests). Exposes globalThis.JobFiller with three steps:
 *   fill(item, cvBase64)  -> fills the form; reports unknown required fields
 *   clickSubmit(source)   -> clicks the ATS's submit button (only for auto-submit sources)
 *   checkConfirmation()   -> looks for the "application received" page
 * It never invents answers: anything it can't match from your profile or approved answers is left
 * blank, and blank required fields send the application back to Gate 2.
 */
(() => {
  if (globalThis.JobFiller) return;

  const STANDARD = [
    { key: "firstName", re: /\b(first|given|preferred first)\s*name\b|^first$/i },
    { key: "lastName", re: /\b(last|family|sur)\s*name\b|^last$/i },
    { key: "email", re: /e-?mail/i },
    { key: "phone", re: /phone|mobile|telephone/i },
    { key: "linkedin", re: /linkedin/i },
    { key: "github", re: /github/i },
    { key: "website", re: /website|portfolio|personal (site|url)|other url/i },
    { key: "location", re: /^(current\s*)?(location|city)\b|where are you (based|located)|^location/i },
    { key: "fullName", re: /^(full\s*|legal\s*)?name\b|your name/i },
  ];
  /** The only other words allowed beside a contact field's name: "email marketing experience" is not your email. */
  const CONTACT_WORDS = new Set(("your my the a an and or of in is what where are you please enter provide add share current primary personal preferred contact legal full first last given family sur surname middle " +
    "name number no address id url link profile page site website personal portfolio other mobile cell phone telephone whatsapp e mail email with country code city state location residence based located " +
    "linkedin github required optional if any applicable candidate applicant").split(" "));
  const isContactLabel = (label) => norm(label).split(" ").every((t) => CONTACT_WORDS.has(t));
  const RESUME = /resume|r[ée]sum[ée]|\bcv\b|curriculum/i;
  const COVER = /cover\s*letter/i;
  const YES = /^(yes|y|true|i agree|agree|i accept|accept|i confirm|confirm)\b/i;

  const SUBMIT = {
    greenhouse: ["#submit_app", "button[type=submit]", "input[type=submit]"],
    lever: ["#btn-submit", "button[type=submit]", "button.postings-btn"],
    ashby: ["button[type=submit]", "button.ashby-application-form-submit-button"],
  };
  const CONFIRM = /thank(s| you)[^.]{0,40}(appl|interest)|application (has been |was )?(received|submitted)|we('ve| have) received your application|successfully submitted/gi;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const humanPause = () => sleep(120 + Math.random() * 280);
  const clean = (s) => (s || "").replace(/\*/g, "").replace(/\s+/g, " ").trim();
  const norm = (s) => clean(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

  function textOf(el) {
    return el ? clean(el.innerText || el.textContent || "") : "";
  }

  function labelFor(el) {
    if (el.labels && el.labels.length) return textOf(el.labels[0]);
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = by.split(/\s+/).map((id) => textOf(document.getElementById(id))).join(" ");
      if (t) return t;
    }
    if (el.getAttribute("aria-label")) return clean(el.getAttribute("aria-label"));
    const wrapLabel = el.closest("label");
    if (wrapLabel) return textOf(wrapLabel);
    const box = el.closest("fieldset, .field, .application-question, .application-field, [class*='question'], [class*='field'], li, div");
    if (box) {
      const l = box.querySelector("legend, label, .application-label, [class*='label']");
      if (l && l !== el) return textOf(l);
    }
    return clean(el.getAttribute("placeholder") || el.name || el.id || "");
  }

  function groupLabel(el) {
    const fs = el.closest("fieldset");
    if (fs) {
      const legend = fs.querySelector("legend");
      if (legend) return textOf(legend);
    }
    const box = el.closest(".application-question, [class*='question'], [role='radiogroup'], [role='group'], li, div");
    if (box) {
      const l = box.querySelector("legend, .application-label, [class*='label'], label:not(:has(input))");
      if (l) return textOf(l);
    }
    return labelFor(el);
  }

  function isRequired(el, label) {
    return el.required || el.getAttribute("aria-required") === "true" || /\*\s*$/.test((el.labels && el.labels[0] && el.labels[0].textContent) || "") || /\(required\)/i.test(label);
  }

  function visible(el) {
    const s = getComputedStyle(el);
    return s.display !== "none" && s.visibility !== "hidden" && !(el.type === "hidden");
  }

  /** Every fillable control, with radio buttons and checkbox groups collapsed into one entry per question. */
  function collectFields(root) {
    const fields = [];
    const seenGroups = new Set();
    const els = root.querySelectorAll("input, textarea, select");
    for (const el of els) {
      const type = (el.type || el.tagName).toLowerCase();
      if (["hidden", "submit", "button", "reset", "image", "search"].includes(type)) continue;
      if (type !== "file" && !visible(el)) continue;
      if (type === "radio" || (type === "checkbox" && el.name && root.querySelectorAll(`input[type=checkbox][name="${CSS.escape(el.name)}"]`).length > 1)) {
        const key = `${type}:${el.name}`;
        if (seenGroups.has(key)) continue;
        seenGroups.add(key);
        const options = [...root.querySelectorAll(`input[type=${type}][name="${CSS.escape(el.name)}"]`)];
        const label = groupLabel(el);
        fields.push({ kind: type === "radio" ? "radio" : "checkgroup", options, label, required: options.some((o) => o.required) || isRequired(el, label) });
        continue;
      }
      const label = labelFor(el);
      fields.push({ kind: type === "checkbox" ? "checkbox" : type === "file" ? "file" : el.tagName === "SELECT" ? "select" : "text", el, label, required: isRequired(el, label) });
    }
    return fields;
  }

  function similarity(a, b) {
    const x = norm(a), y = norm(b);
    if (!x || !y) return 0;
    if (x === y) return 1;
    // Whole words only, and a bare "no" or "yes" inside a sentence is not the answer.
    const [long, short] = x.length >= y.length ? [x, y] : [y, x];
    const words = (t) => ` ${t} `.replace(/s(?= )/g, ""); // "locations" and "location" are the same word
    if (short !== "no" && short !== "yes" && words(long).includes(words(short))) return 0.9;
    const xs = new Set(x.split(" ")), ys = new Set(y.split(" "));
    const inter = [...xs].filter((t) => ys.has(t)).length;
    return inter / new Set([...xs, ...ys]).size;
  }

  /*
   * Alias layer. The server sends each standard answer with `aliases`: other ways forms word the
   * same question (one table, ANSWER_ALIASES in src/lib/india.ts). Rules, in order:
   *  1. Labels that are too vague to tell apart ("Salary", "CTC", "Experience") match nothing.
   *  2. A direct match (similarity >= 0.6 with an answer's question text) always wins.
   *  3. Otherwise the label must be an alias plus only filler words ("what is your ...", "in LPA").
   *     Anything else in the label ("years of experience in product management") means no match.
   *  4. Aliases of two different answers both present: blank, unless it is the same phrase.
   *  5. Amounts are never converted: a label that names a unit the stored answer doesn't state is skipped.
   */
  const FILLER_WORDS = new Set(("what is your the a an please enter mention specify provide state in of for are you do have how many much can will would now or future legally india indian e g to " +
    "lpa inr rupees rupee lakhs lakh lac lacs per annum annual annually yearly monthly month years year yrs fixed variable").split(" "));
  const VAGUE = new Set(["salary", "ctc", "compensation", "package", "remuneration", "pay", "experience", "experience years", "notice", "expectation", "expectations"]);
  const GUARD_STRIP = new Set("what is your the a an please enter mention specify provide state in lpa inr rupees lakhs per annum annual annually yearly monthly e g you are do have".split(" "));

  const isVague = (label) => VAGUE.has(norm(label).split(" ").filter((t) => !GUARD_STRIP.has(t)).join(" "));

  const MONEY = /\b(ctc|salary|compensation|package|remuneration|pay)\b/i;
  function unitMismatch(label, answer) {
    if (!MONEY.test(label) || !/\d/.test(answer)) return false;
    const l = label.toLowerCase(), a = answer.toLowerCase();
    if (/\b(monthly|per month|a month)\b|\/\s*month/.test(l) && !/month|\bpm\b|\/\s*m\b/.test(a)) return true;
    if (/\b(lpa|lakhs?|lacs?|per annum|annual|annually|yearly|per year|p\.?a\.?)\b/.test(l) && !/\b(lpa|lakhs?|lacs?|crores?|annum|annual|yearly|year|p\.?a\.?)\b|\/\s*(yr|year)/.test(a)) return true;
    if (/\b(inr|rupees?)\b|\u20b9|\brs\b/.test(l) && !/\b(inr|rupees?|rs|lpa|lakhs?|lacs?|crores?)\b|\u20b9/.test(a)) return true;
    if (/\b(usd|dollars?)\b|\$/.test(l) && !/\b(usd|dollars?)\b|\$/.test(a)) return true;
    return false;
  }

  function aliasMatch(label, answers) {
    const padded = ` ${norm(label)} `;
    const hits = [];
    for (const a of answers) {
      for (const alias of a.aliases || []) {
        const na = norm(alias);
        if (!na || !padded.includes(` ${na} `)) continue;
        const rest = padded.replace(` ${na} `, " ").split(" ").filter(Boolean);
        if (rest.every((t) => FILLER_WORDS.has(t))) hits.push({ a, na });
      }
    }
    if (!hits.length) return null;
    const phrases = new Set(hits.map((h) => h.na));
    const answersHit = new Set(hits.map((h) => h.a));
    return answersHit.size === 1 || phrases.size === 1 ? hits[0].a : null;
  }

  function bestAnswer(label, answers) {
    if (isVague(label)) return null;
    let best = null, score = 0;
    for (const a of answers) {
      const s = similarity(label, a.question);
      if (s > score) { best = a; score = s; }
    }
    if (score < 0.6) best = aliasMatch(label, answers);
    if (best && unitMismatch(label, best.answer)) return null;
    return best;
  }

  function setNativeValue(el, value) {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  }

  function optionLabel(input) {
    return labelFor(input) || input.value;
  }

  const QUALIFIER = /\b(less|more|under|over|within|above|below|beyond|greater|max|maximum|min|minimum|upto|up|at least|atleast)\b/i;

  function chooseOption(texts, answer) {
    // "Yes, to Bengaluru or Hyderabad" on a Yes/No question: the leading word is the answer.
    const leadOf = (t) => (norm(t).match(/^(yes|no)\b/) || [])[1];
    const lead = leadOf(answer);
    if (lead) {
      const hits = texts.map((t, i) => (norm(t) === lead ? i : -1)).filter((i) => i >= 0);
      if (hits.length === 1) return hits[0];
    }
    let best = -1, score = 0;
    texts.forEach((t, i) => {
      if (lead && leadOf(t) && leadOf(t) !== lead) return;
      // "Less than 60 days" is not "60 days": an option with a range word the answer lacks is never picked.
      if (QUALIFIER.test(t) && !QUALIFIER.test(answer)) return;
      const s = similarity(t, answer);
      if (s > score) { best = i; score = s; }
    });
    return score >= 0.6 ? best : -1;
  }

  function isEmpty(f) {
    switch (f.kind) {
      case "radio": return !f.options.some((o) => o.checked);
      case "checkgroup": return !f.options.some((o) => o.checked);
      case "checkbox": return !f.el.checked;
      case "file": return !f.el.files || f.el.files.length === 0;
      default: return !String(f.el.value || "").trim();
    }
  }

  function base64ToFile(b64, name) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], name, { type: "application/pdf" });
  }

  async function fill(item, cvBase64) {
    const root = document.querySelector("form#application-form, form#application_form, form[action*='apply'], form.application-form, form") || document;
    const fields = collectFields(root);
    const filled = [];
    const unknown = [];
    const cvName = `${(item.fields.fullName || "CV").replace(/[^A-Za-z0-9]+/g, "_")}_CV.pdf`;

    for (const f of fields) {
      if (!isEmpty(f) && f.kind !== "file") continue; // keep whatever the page or you already filled
      let done = false;
      if (f.kind === "file") {
        if (RESUME.test(f.label) && cvBase64 && !COVER.test(f.label)) {
          const dt = new DataTransfer();
          dt.items.add(base64ToFile(cvBase64, cvName));
          f.el.files = dt.files;
          f.el.dispatchEvent(new Event("change", { bubbles: true }));
          done = true;
        }
      } else if (f.kind === "text" && COVER.test(f.label) && item.coverNote) {
        setNativeValue(f.el, item.coverNote);
        done = true;
      } else if (f.kind === "text") {
        const std = isContactLabel(f.label) && STANDARD.find((s) => s.re.test(f.label));
        const value = std ? item.fields[std.key] : bestAnswer(f.label, item.answers)?.answer;
        // A number box can't hold "24 LPA", and the amount is never reduced to a bare number for you.
        if (value && !(f.el.type === "number" && !/^\d+(\.\d+)?$/.test(value.trim()))) {
          setNativeValue(f.el, value);
          done = String(f.el.value || "") !== "";
        }
      } else {
        const ans = bestAnswer(f.label, item.answers)?.answer;
        if (ans) {
          if (f.kind === "select") {
            const opts = [...f.el.options].filter((o) => o.value !== "");
            const i = chooseOption(opts.map((o) => o.text), ans);
            if (i >= 0) { setNativeValue(f.el, opts[i].value); done = true; }
          } else if (f.kind === "radio") {
            const i = chooseOption(f.options.map(optionLabel), ans);
            if (i >= 0) { f.options[i].click(); done = true; }
          } else if (f.kind === "checkbox") {
            if (YES.test(ans)) { if (!f.el.checked) f.el.click(); done = true; }
          } else if (f.kind === "checkgroup") {
            const parts = ans.split(/[,;]/).map((s) => s.trim());
            for (const p of parts) {
              const i = chooseOption(f.options.map(optionLabel), p);
              if (i >= 0 && !f.options[i].checked) { f.options[i].click(); done = true; }
            }
          }
        }
      }
      if (done) {
        filled.push(f.label);
        await humanPause();
      }
    }

    for (const f of fields) {
      if (f.required && isEmpty(f)) unknown.push({ label: f.label || "(unlabelled field)", required: true });
    }
    return { filled, unknownFields: unknown, url: location.href, fieldCount: fields.length };
  }

  function findSubmit(source) {
    const selectors = SUBMIT[source] || [];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && visible(el) && !el.disabled) return el;
    }
    return [...document.querySelectorAll("button, input[type=submit]")].find(
      (b) => /submit( your)? application|^apply$|^submit$/i.test(clean(b.innerText || b.value)) && visible(b) && !b.disabled,
    ) || null;
  }

  async function clickSubmit(source) {
    if (!SUBMIT[source]) return { clicked: false, message: `Auto-submit isn't supported on ${source}` };
    const btn = findSubmit(source);
    if (!btn) return { clicked: false, message: "Couldn't find the submit button" };
    await sleep(600 + Math.random() * 900);
    const before = confirmations();
    btn.click();
    return { clicked: true, before };
  }

  const confirmations = () => (clean(document.body ? document.body.innerText : "").match(CONFIRM) || []).map((t) => t.toLowerCase());

  /** `before`: confirmation-like wording already on the page before Submit ("thank you for your interest" in the posting). */
  function checkConfirmation(before = []) {
    const m = confirmations().find((t) => !before.includes(t));
    const errors = [...document.querySelectorAll("[role=alert], .error, .field-error, [class*='error']")]
      .map(textOf)
      .filter((t) => t && t.length < 200)
      .slice(0, 5);
    return { confirmed: Boolean(m), text: m || "", errors, url: location.href };
  }

  globalThis.JobFiller = { fill, clickSubmit, checkConfirmation, collectFields, similarity, labelFor, bestAnswer, chooseOption, isContactLabel, isVague };
})();
