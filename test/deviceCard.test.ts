import { describe, expect, test } from "bun:test";
import { cardTone, escapeHtml, renderCard } from "../src/deviceCard";

const render = (s: Parameters<typeof renderCard>[0]) => renderCard(s, "NONCE", "vscode-resource:");

describe("cardTone", () => {
  test("no folder", () => expect(cardTone({ folderSet: false, device: "x", firmware: "FW" })).toBe("none"));
  test("folder but no device", () => expect(cardTone({ folderSet: true })).toBe("idle"));
  test("device with unknown firmware", () => {
    expect(cardTone({ folderSet: true, device: "x" })).toBe("warn");
    expect(cardTone({ folderSet: true, device: "x", firmware: "unknown" })).toBe("warn");
  });
  test("device and firmware", () => expect(cardTone({ folderSet: true, device: "x", firmware: "GREAT_ESCAPE" })).toBe("ok"));
});

describe("renderCard", () => {
  const ready = { folderSet: true, device: "system-rev-a", firmware: "FOXES_LORD_OF_WAR_REBOOT_2026" };

  test("shows device, long firmware, tone class and a change button", () => {
    const html = render(ready);
    expect(html).toContain("system-rev-a");
    expect(html).toContain("FOXES_LORD_OF_WAR_REBOOT_2026");
    expect(html).toContain('class="card ok"');
    expect(html).toContain('id="change"');
    expect(html).toContain("Change device");
  });
  test("only the device can be changed: there is a single action button", () =>
    expect(render(ready).match(/<button(?![^>]*iconbtn)/g)).toHaveLength(1));
  test("uses theme colours, not hard-coded ones only", () => expect(render(ready)).toContain("var(--vscode-testing-iconPassed"));
  test("no device yet", () => {
    const html = render({ folderSet: true });
    expect(html).toContain("Choose device");
    expect(html).toContain("No device selected");
  });
  test("unknown firmware is flagged", () => {
    const html = render({ folderSet: true, device: "my-board", firmware: "unknown" });
    expect(html).toContain('class="card warn"');
    expect(html).toContain("Firmware unknown");
  });
  test("no folder offers to set it instead", () => {
    const html = render({ folderSet: false });
    expect(html).toContain('id="folder"');
    expect(html).not.toContain('id="change"');
  });
  test("values are HTML-escaped", () => {
    const html = render({ folderSet: true, device: "<img src=x onerror=alert(1)>", firmware: "A&B" });
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
    expect(html).toContain("A&amp;B");
  });
  test("CSP only allows nonce'd script and style", () => {
    const html = render(ready);
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("script-src 'nonce-NONCE'");
    expect(html).toContain('<script nonce="NONCE">');
  });
  test("escapeHtml", () => expect(escapeHtml(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;"));
});

describe("loading state", () => {
  const html = renderCard({ folderSet: true, device: "sensor-board", loading: "Setting sensor-board…", links: { all: "https://a" } }, "N", "c:");
  test("shows the message, a spinner and a firmware placeholder, and disables the buttons", () => {
    expect(cardTone({ folderSet: true, device: "d", loading: "x" })).toBe("loading");
    expect(html).toContain('class="card loading"');
    expect(html).toContain("Setting sensor-board…");
    expect(html).toContain("icon spin");
    expect(html).toContain('class="skeleton"');
    expect(html).toContain('<button id="change" disabled>');
    expect(html).toContain('id="refresh" class="iconbtn" disabled');
  });
  test("respects reduced motion", () => expect(html).toContain("prefers-reduced-motion"));
  test("not loading means no spinner or placeholder", () => {
    const idle = renderCard({ folderSet: true, device: "d", firmware: "F" }, "N", "c:");
    expect(idle).not.toContain('class="skeleton"');
    expect(idle).not.toContain("icon spin");
  });
});
