// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// jsdom has no layout, so axe cannot check contrast (see a11y.test.tsx). These pairs carry
// the brand and the selected state, so they are computed from the tokens instead.

const css = new TextDecoder().decode(readFileSync(new URL("./tokens.css", import.meta.url)));

function tokensIn(block: string): Record<string, string> {
  return Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!]));
}
/** The declarations of the rule that starts with `selector`. */
function rule(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no rule for ${selector}`);
  return tokensIn(css.slice(start, css.indexOf("}", start)));
}
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const light = rule(":root");
const dark = rule(':root[data-theme="dark"]');

describe("design tokens", () => {
  it("gives the system's dark theme and the chosen dark theme the same colours", () => {
    expect(rule(':root:where(:not([data-theme="light"]))')).toEqual(dark);
  });

  it.each([
    ["--accent-contrast", "--accent"], // the selected block
    ["--text-secondary", "--track"], // the other choices beside it, in a bar or panel
    ["--text-secondary", "--track-on-page"], // and on a page
    ["--text-secondary", "--bar"], // the phone's bottom bar has no track
    ["--brand-ink", "--bar"],
    ["--accent", "--page"], // links
    ["--accent", "--surface"],
  ])("%s on %s has at least 4.5:1 in both themes", (text, background) => {
    for (const theme of [light, { ...light, ...dark }]) {
      expect(contrast(theme[text]!, theme[background]!)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
