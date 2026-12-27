import { timingSafeEqual } from "node:crypto";
import { getDb } from "./db";
import { getAppSettings } from "./app-settings";

/** The extension sends the token from Settings in this header on every request. */
export const TOKEN_HEADER = "x-extension-token";

export function isAuthorized(req: Request): boolean {
  const sent = Buffer.from(req.headers.get(TOKEN_HEADER) ?? "");
  const expected = Buffer.from(getAppSettings(getDb()).extensionToken);
  return sent.length === expected.length && timingSafeEqual(sent, expected);
}

export const unauthorized = () => Response.json({ error: "Missing or wrong extension token. Copy it from Settings." }, { status: 401 });
