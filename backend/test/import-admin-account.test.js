import assert from "node:assert/strict";
import dns from "node:dns";
import { test } from "node:test";
import {
  configureDnsServer,
  parseArguments,
} from "../import-admin-account.js";

test("admin import defaults to the system DNS resolver", () => {
  const systemServers = dns.getServers();
  const options = parseArguments(["--auth-file", "backup.json"]);

  assert.equal(options.dnsServer, "");
  configureDnsServer(options.dnsServer);
  assert.deepEqual(dns.getServers(), systemServers);
});

test("admin import accepts and applies an explicit DNS server IP", () => {
  const systemServers = dns.getServers();
  try {
    const options = parseArguments([
      "--auth-file",
      "backup.json",
      "--dns-server",
      "8.8.8.8",
    ]);

    assert.equal(options.dnsServer, "8.8.8.8");
    configureDnsServer(options.dnsServer);
    assert.deepEqual(dns.getServers(), ["8.8.8.8"]);
  } finally {
    dns.setServers(systemServers);
  }
});

test("admin import rejects invalid DNS server values", () => {
  assert.throws(
    () => parseArguments(["--auth-file", "backup.json", "--dns-server", "dns.example"]),
    /IPv4 or IPv6 address literal/,
  );
  assert.throws(
    () => configureDnsServer("dns.example"),
    /IPv4 or IPv6 address literal/,
  );
});
