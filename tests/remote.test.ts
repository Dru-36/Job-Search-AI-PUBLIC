import { test } from "node:test";
import assert from "node:assert/strict";
import { remoteHosts } from "../next.config";

test("remoteHosts: empty or unset gives no hosts", () => {
  assert.deepEqual(remoteHosts(""), []);
  assert.deepEqual(remoteHosts(undefined), []);
  assert.deepEqual(remoteHosts(" , ,"), []);
});

test("remoteHosts: one host", () => {
  assert.deepEqual(remoteHosts("my-mac.tail1234.ts.net"), ["my-mac.tail1234.ts.net"]);
});

test("remoteHosts: several hosts, spaces trimmed", () => {
  assert.deepEqual(remoteHosts(" a.ts.net ,b.ts.net,  localhost:4100 "), ["a.ts.net", "b.ts.net", "localhost:4100"]);
});

test("remoteHosts: a pasted URL with a path is reduced to the host", () => {
  assert.deepEqual(remoteHosts("https://my-mac.tail1234.ts.net/today?x=1"), ["my-mac.tail1234.ts.net"]);
  assert.deepEqual(remoteHosts("http://a.ts.net/"), ["a.ts.net"]);
});

test("remoteHosts: upper case is lowered", () => {
  assert.deepEqual(remoteHosts("My-Mac.TAIL1234.ts.net"), ["my-mac.tail1234.ts.net"]);
});
