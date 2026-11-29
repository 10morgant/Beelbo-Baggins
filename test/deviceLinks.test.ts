import { describe, expect, test } from "bun:test";
import { ALL_DEVICES_URL, cardLinks, DEVICE_IDS, DEVICE_URL_TEMPLATE, deviceUrl, isWebUrl } from "../src/deviceLinks";
import { BUILTIN_DEVICES } from "../src/core";
import { renderCard } from "../src/deviceCard";

describe("deviceUrl", () => {
  test("maps a device name to its id in the template", () =>
    expect(deviceUrl("sensor-board", { "sensor-board": "12345" }, "https://a.com/{id}")).toBe("https://a.com/12345"));
  test("unmapped, unset and inherited names have no link", () => {
    expect(deviceUrl("nope", { a: "1" })).toBeUndefined();
    expect(deviceUrl(undefined)).toBeUndefined();
    expect(deviceUrl("constructor", {})).toBeUndefined();
  });
  test("ids are URL-encoded", () => expect(deviceUrl("d", { d: "a/b c" }, "https://a.com/{id}")).toBe("https://a.com/a%2Fb%20c"));
});

describe("the shipped config", () => {
  test("every built-in device has an id", () => {
    for (const d of BUILTIN_DEVICES) expect(deviceUrl(d)).toBeDefined();
  });
  test("template has a placeholder and every url is a web link", () => {
    expect(DEVICE_URL_TEMPLATE).toContain("{id}");
    expect(isWebUrl(ALL_DEVICES_URL)).toBe(true);
    for (const id of Object.keys(DEVICE_IDS)) expect(isWebUrl(deviceUrl(id)!)).toBe(true);
  });
  test("cardLinks follows the current device", () => {
    expect(cardLinks("sensor-board").device).toContain("/12345");
    expect(cardLinks(undefined)).toEqual({ all: ALL_DEVICES_URL, device: undefined });
  });
});

test("isWebUrl only allows http(s)", () => {
  expect(isWebUrl("https://a.com/x")).toBe(true);
  for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "vscode://x", "not a url", ""]) expect(isWebUrl(bad)).toBe(false);
});

describe("card links", () => {
  const render = (s: Parameters<typeof renderCard>[0]) => renderCard(s, "N", "c:");
  const base = { folderSet: true, device: "sensor-board", firmware: "GREAT_ESCAPE" };

  test("both links shown, with the target as tooltip", () => {
    const html = render({ ...base, links: { all: "https://a.com/all", device: "https://a.com/12345" } });
    expect(html).toContain('id="all"');
    expect(html).toContain('id="this"');
    expect(html).toContain('title="https://a.com/12345"');
  });
  test("unmapped device: 'This device' is disabled with a hint", () => {
    const html = render({ ...base, links: { all: "https://a.com/all" } });
    expect(html).toContain('id="all"');
    expect(html).not.toContain('id="this"');
    expect(html).toContain("No id mapped");
  });
  test("no device: hint to choose one", () =>
    expect(render({ folderSet: true, links: { all: "https://a.com/all" } })).toContain("Choose a device first"));
  test("no folder: no links", () => expect(render({ folderSet: false })).not.toContain('class="links"'));
  test("the page only sends command names, never URLs", () => {
    const html = render({ ...base, links: { all: "https://a.com/all", device: "https://a.com/1" } });
    expect(html).toContain('["all", "openAllDevices"]');
    expect(html).toContain("postMessage({ command })");
  });
});

describe("card refresh button", () => {
  const html = renderCard({ folderSet: true, device: "d" }, "N", "c:");
  test("is in the card header and asks the extension to refresh", () => {
    expect(html).toContain('id="refresh"');
    expect(html).toContain('["refresh", "refresh"]');
  });
  test("is shown even with no folder set", () => expect(renderCard({ folderSet: false }, "N", "c:")).toContain('id="refresh"'));
});
