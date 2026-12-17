import { describe, expect, it } from "vitest";
import { isLocalWebAddress } from "./local-web-address";

describe("isLocalWebAddress", () => {
  it.each([
    "http://localhost:3000/report",
    "http://localhost./x",
    "https://app.localhost/x",
    "http://LOCALHOST/x",
    "http://evil.com@localhost/",
    "http://127.0.0.1:8080/x",
    "http://127.0.0.5/x",
    "http://0x7f.1/x",
    "http://2130706433/x",
    "http://0.0.0.0:8000/x",
    "http://10.1.2.3/x",
    "http://172.16.0.1/x",
    "http://172.31.255.255/x",
    "http://192.168.1.10:8080/x",
    "http://169.254.10.1/x",
    "http://100.64.0.0/x",
    "http://100.101.102.103:3000/",
    "http://100.127.255.255/x",
    "http://[::1]:8080/x",
    "http://[::]/x",
    "http://[fd7a:115c:a1e0::1]/x",
    "http://[fc00::1]/x",
    "http://[fe80::1]/x",
    "http://[febf::1]/x",
    "http://[::ffff:127.0.0.1]/x",
    "http://[::ffff:192.168.0.1]/x",
    "http://nas.local/x",
    "https://box.tail1234.ts.net:8443/x",
    "https://box.tail1234.ts.net./x",
    "http://devbox:8080/x",
  ])("treats %s as local", (url) => {
    expect(isLocalWebAddress(url)).toBe(true);
  });

  it.each([
    "https://example.com/x",
    "https://localhost.evil.com/x",
    "https://evil.com/?x=.ts.net",
    "https://evil.com/#.local",
    "https://evil.com/localhost",
    "http://localhost@evil.com/",
    "https://ts.net/x",
    "https://xts.net/x",
    "https://evil-ts.net/x",
    "https://local.evil.com/x",
    "http://100.63.255.255/x",
    "http://100.128.0.0/x",
    "http://172.15.255.255/x",
    "http://172.32.0.1/x",
    "http://11.0.0.1/x",
    "http://192.169.0.1/x",
    "http://[fe00::1]/x",
    "http://[fec0::1]/x",
    "http://[2001:db8::1]/x",
    "http://[::ffff:8.8.8.8]/x",
  ])("treats %s as public", (url) => {
    expect(isLocalWebAddress(url)).toBe(false);
  });

  it.each([
    "ftp://localhost/x",
    "file:///x",
    "javascript:alert(1)",
    "paseo://h/srv-1/agent/agent-2",
    "ws://localhost:3000",
    "localhost:3000/x",
    "not a url",
    "",
  ])("rejects %j, which is not an http(s) URL", (url) => {
    expect(isLocalWebAddress(url)).toBe(false);
  });
});
