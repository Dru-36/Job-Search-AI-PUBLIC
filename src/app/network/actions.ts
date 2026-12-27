"use server";

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { ClaudeCodeEngine } from "@/lib/engines/claude-code";
import {
  addManualContact, ASK_STATUSES, deleteAsk, deleteContact, draftReferral, getAsk, importConnections, markReferred, setAskNotes, setAskStatus,
  setFollowUp, updateAskMessage, updateContact, type AskStatus,
} from "@/lib/network";
import { loadProfile } from "@/lib/profile";

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

/** Back to /network with a message, keeping the filter that was on screen. */
function back(msg: string, extra: Record<string, string> = {}, hash = ""): never {
  const q = new URLSearchParams({ ...extra, msg });
  redirect(`/network?${q.toString()}${hash}`);
}
const keep = (form: FormData) => {
  const out: Record<string, string> = {};
  const company = text(form, "company_filter");
  if (company) out.company = company;
  return out;
};

/** Reads an uploaded file through an OS temp folder that is removed afterwards, whatever happens. */
async function readUpload(file: File): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "jobsearch-import-"));
  try {
    const target = path.join(dir, "upload.csv");
    await writeFile(target, Buffer.from(await file.arrayBuffer()), { mode: 0o600 });
    return await readFile(target, "utf8");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function importConnectionsAction(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) back("Choose your Connections.csv file first.");
  if (file.size > MAX_UPLOAD_BYTES) back("That file is over 5 MB. LinkedIn's Connections.csv is normally well under 1 MB: check it's the right file.");
  let msg: string;
  try {
    const r = importConnections(getDb(), await readUpload(file));
    msg = `Imported ${r.added} new and updated ${r.updated} people from ${file.name}${r.skipped ? ` (${r.skipped} rows without a name skipped)` : ""}.`;
  } catch (err) {
    msg = (err as Error).message;
  }
  revalidatePath("/network");
  back(msg);
}

export async function addContactAction(form: FormData) {
  let msg: string;
  try {
    const c = addManualContact(getDb(), {
      name: text(form, "name"), company: text(form, "company"), position: text(form, "position"),
      relationship: text(form, "relationship"),
      ...(/^[^\s/]+@[^\s/]+$/.test(text(form, "url")) ? { email: text(form, "url") } : { url: text(form, "url") }),
    });
    msg = `Saved ${c.name}.`;
  } catch (err) {
    msg = (err as Error).message;
  }
  revalidatePath("/network");
  back(msg);
}

export async function updateContactAction(form: FormData) {
  updateContact(getDb(), Number(form.get("id")), { relationship: text(form, "relationship"), notes: text(form, "notes"), position: text(form, "position") });
  revalidatePath("/network");
  back("Saved.", keep(form));
}

export async function deleteContactAction(form: FormData) {
  deleteContact(getDb(), Number(form.get("id")));
  revalidatePath("/network");
  back("Removed from your contacts.", keep(form));
}

/** Drafts the ask on Claude: 20 to 60 seconds. */
export async function draftAction(form: FormData) {
  const db = getDb();
  const contactId = Number(form.get("contactId"));
  const jobId = text(form, "jobId");
  let job = { id: null as string | null, title: text(form, "title"), company: text(form, "company"), url: text(form, "url") };
  if (jobId) {
    const r = db.prepare("SELECT id, title, company, url FROM jobs WHERE id = ?").get(jobId) as { id: string; title: string; company: string; url: string } | undefined;
    if (r) job = r;
  }
  let msg: string;
  let hash = "";
  try {
    const ask = await draftReferral(db, contactId, job, loadProfile(), { model: new ClaudeCodeEngine() });
    msg = ask.flags.some((f) => f.severity === "error") ? "Drafted, but the checks found a problem: read the notes under the message." : "Drafted. Read it, edit it if you like, then copy it and send it yourself.";
    hash = `#ask-${ask.id}`;
  } catch (err) {
    msg = `Couldn't draft it: ${(err as Error).message}`;
  }
  revalidatePath("/network");
  back(msg, keep(form), hash);
}

export async function saveMessageAction(form: FormData) {
  const id = Number(form.get("id"));
  updateAskMessage(getDb(), id, String(form.get("message") ?? ""), loadProfile());
  revalidatePath("/network");
  back("Saved and checked again.", keep(form), `#ask-${id}`);
}

export async function askStatusAction(form: FormData) {
  const id = Number(form.get("id"));
  const status = text(form, "status") as AskStatus;
  let msg: string;
  try {
    if (!ASK_STATUSES.includes(status)) throw new Error("Unknown status");
    if (status === "referred") {
      const r = markReferred(getDb(), id);
      msg = r.channelSet ? "Marked as referred, and the application now counts as a referral." : "Marked as referred.";
    } else {
      const ask = setAskStatus(getDb(), id, status);
      msg = status === "asked" ? `Marked as asked. Follow up on ${ask.followUpOn}.` : "Updated.";
    }
  } catch (err) {
    msg = (err as Error).message;
  }
  revalidatePath("/network");
  back(msg, keep(form), `#ask-${id}`);
}

export async function followUpAction(form: FormData) {
  const id = Number(form.get("id"));
  let msg = "Follow-up date saved.";
  try {
    setFollowUp(getDb(), id, text(form, "date"));
  } catch (err) {
    msg = (err as Error).message;
  }
  revalidatePath("/network");
  back(msg, keep(form), `#ask-${id}`);
}

export async function askNotesAction(form: FormData) {
  const id = Number(form.get("id"));
  setAskNotes(getDb(), id, String(form.get("notes") ?? ""));
  revalidatePath("/network");
  back("Notes saved.", keep(form), `#ask-${id}`);
}

export async function deleteAskAction(form: FormData) {
  if (getAsk(getDb(), Number(form.get("id")))) deleteAsk(getDb(), Number(form.get("id")));
  revalidatePath("/network");
  back("Deleted.", keep(form));
}
