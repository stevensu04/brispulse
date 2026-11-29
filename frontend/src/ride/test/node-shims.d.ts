// The two Node functions the ride tests use to read recordings from disk. Declared here
// rather than adding @types/node, which would put Node's globals (and its setTimeout
// types) into the browser code too. Vitest runs the tests in Node, where these exist.
declare module "node:fs" {
  export function readFileSync(path: URL | string): Uint8Array;
  export function readdirSync(path: URL | string): string[];
}

declare module "node:zlib" {
  export function gunzipSync(data: Uint8Array): Uint8Array;
}
