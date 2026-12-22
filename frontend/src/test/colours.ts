// For tests: the design tokens as written in tokens.css, and the WCAG contrast of two colours.
import { readFileSync } from "node:fs";

const read = (file: string) => new TextDecoder().decode(readFileSync(new URL(`../styles/${file}`, import.meta.url)));
const tokensCss = read("tokens.css");
const appCss = read("app.css");

/** The custom properties of the first rule in the file that starts with `selector`. */
export function rule(selector: string, css = tokensCss): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no rule for ${selector}`);
  const block = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!]));
}

const light = rule(":root");
export const TOKENS = { light, dark: { ...light, ...rule(':root[data-theme="dark"]') } };

/** The Ride view's own colours; one that points to another is looked up. */
function rideColours(theme: "light" | "dark"): Record<string, string> {
  const at = appCss.slice(appCss.indexOf("--ride-land:") - 40);
  const all = { ...rule(".ride-layout", at), ...(theme === "dark" ? rule(':root[data-theme="dark"] .ride-layout', at) : {}) };
  return Object.fromEntries(Object.entries(all).map(([k, v]) => [k, all[/^var\((.+)\)$/.exec(v)?.[1] ?? k]!]));
}
export const RIDE = { light: rideColours("light"), dark: rideColours("dark") };

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
