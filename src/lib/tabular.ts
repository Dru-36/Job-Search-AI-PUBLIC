import { inflateRawSync } from "node:zlib";
import { htmlToText } from "./sources";

/**
 * Readers for the formats government registers publish: CSV, Excel (.xlsx) and HTML tables.
 * Each returns rows of cell text. No dependencies: an .xlsx file is a zip of XML parts, and
 * only the first worksheet and the shared strings are needed.
 */

export type Rows = string[][];

/** CSV with quoted fields, doubled quotes, CRLF, and either "," or ";" as the delimiter. */
export function parseCsv(text: string): Rows {
  const body = text.replace(/^﻿/, "");
  const firstLine = body.slice(0, body.indexOf("\n") >>> 0);
  const delim = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: Rows = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && body[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) rows.push([...row, cell]);
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ""));
}

/** Every <table> row on an HTML page, header cells included. */
export function parseHtmlTable(html: string): Rows {
  const rows: Rows = [];
  for (const tr of html.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
    const cells = [...tr.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) => htmlToText(m[1]).replace(/\s+/g, " ").trim());
    if (cells.some((c) => c !== "")) rows.push(cells);
  }
  return rows;
}

const xmlText = (s: string) =>
  s
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");

/** A zip entry may inflate to at most this much, and the whole archive to MAX_ZIP_TOTAL: a tiny upload must not fill memory. */
export const MAX_ZIP_ENTRY = 32 * 1024 * 1024;
export const MAX_ZIP_TOTAL = 64 * 1024 * 1024;

/** Thrown when an archive inflates past the limits above (a decompression bomb, or simply a huge file). */
export class ZipTooLarge extends Error {
  constructor() {
    super(`That file expands to more than ${MAX_ZIP_TOTAL / 1024 / 1024} MB when opened (one part over ${MAX_ZIP_ENTRY / 1024 / 1024} MB), which is far beyond a normal spreadsheet or document, so it was not opened.`);
  }
}

/** The files inside a zip archive, by name. Supports stored and deflated entries (all .xlsx files use these). */
export function unzip(buf: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a zip file (is this really .xlsx?)");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map<string, Buffer>();
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("corrupt zip directory");
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    if (method === 0 || method === 8) {
      let data = raw;
      if (method === 8) {
        try {
          data = inflateRawSync(raw, { maxOutputLength: Math.min(MAX_ZIP_ENTRY, MAX_ZIP_TOTAL - total) });
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") throw new ZipTooLarge();
          throw err;
        }
      }
      total += data.length;
      if (data.length > MAX_ZIP_ENTRY || total > MAX_ZIP_TOTAL) throw new ZipTooLarge();
      files.set(name, data);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const colIndex = (ref: string) => {
  const letters = ref.replace(/\d+/g, "");
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** Rows of the first worksheet of an .xlsx file. */
export function parseXlsx(buf: Buffer): Rows {
  const files = unzip(buf);
  const shared = files.get("xl/sharedStrings.xml")?.toString("utf8") ?? "";
  const strings = [...shared.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => xmlText(t[1])).join(""),
  );
  const sheetName = [...files.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort(
    (a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]),
  )[0];
  if (!sheetName) throw new Error("no worksheet in this .xlsx file");
  const sheet = files.get(sheetName)!.toString("utf8");
  const rows: Rows = [];
  for (const r of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    for (const c of r[1].matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1];
      const ref = attrs.match(/r="([A-Z]+\d+)"/)?.[1];
      const type = attrs.match(/t="(\w+)"/)?.[1];
      const inner = c[2] ?? "";
      let value = "";
      if (type === "s") value = strings[Number(inner.match(/<v>([\s\S]*?)<\/v>/)?.[1])] ?? "";
      else if (type === "inlineStr") value = [...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => xmlText(t[1])).join("");
      else value = xmlText(inner.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? "");
      row[ref ? colIndex(ref) : row.length] = value.trim();
    }
    const filled = Array.from(row, (v) => v ?? "");
    if (filled.some((v) => v !== "")) rows.push(filled);
  }
  return rows;
}

/** Picks the reader from the file name or the content. */
export function parseTable(content: Buffer, fileName = ""): Rows {
  const isZip = content.length > 4 && content.readUInt32LE(0) === 0x04034b50;
  if (isZip || /\.xlsx$/i.test(fileName)) return parseXlsx(content);
  const text = content.toString("utf8");
  if (/\.html?$/i.test(fileName) || /<table/i.test(text)) return parseHtmlTable(text);
  return parseCsv(text);
}
