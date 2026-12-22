// @vitest-environment node
import { describe, expect, it } from "vitest";
import { BASEMAP } from "../lib/basemap";
import { contrast, RIDE, rule, TOKENS } from "../test/colours";

// jsdom has no layout, so axe cannot check contrast (see a11y.test.tsx). These pairs carry
// the brand and the selected state, so they are computed from the tokens instead.
describe("design tokens", () => {
  it("gives the system's dark theme and the chosen dark theme the same colours", () => {
    expect(rule(':root:where(:not([data-theme="light"]))')).toEqual(rule(':root[data-theme="dark"]'));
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
    for (const theme of [TOKENS.light, TOKENS.dark]) {
      expect(contrast(theme[text]!, theme[background]!)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(["light", "dark"] as const)("keeps the Ride view's text and marks readable in the %s theme", (theme) => {
    const ride = RIDE[theme];
    expect(ride["--ride-land"]).toBe(BASEMAP[theme].land);
    for (const [text, block] of [
      ["--ride-ink", "--ride-field"],
      ["--ride-ink-2", "--ride-field"],
      ["--ride-late", "--ride-field"],
      ["--ride-early", "--ride-field"],
      ["--ride-on-ink", "--ride-ink"],
      ["--ride-on-ink-2", "--ride-ink"],
      ["--ride-on-band", "--ride-band"],
    ] as const) {
      expect(contrast(ride[text]!, ride[block]!), `${text} on ${block}`).toBeGreaterThanOrEqual(4.5);
    }
    for (const band of ["--ride-band", "--ride-band-estimated", "--ride-band-stale"]) {
      expect(contrast(ride[band]!, ride["--ride-groove"]!), band).toBeGreaterThanOrEqual(3);
    }
  });
});
