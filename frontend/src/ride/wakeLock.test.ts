// @vitest-environment node
// The screen wake lock (design plan §4.6, spike S4): held while visible, requested again
// on every return to the page, released when the ride ends.
import { describe, expect, it, vi } from "vitest";
import { keepScreenOn, type WakeLockEnv, type WakeLockState } from "./wakeLock";

function fakeEnv(options: { supported?: boolean; refuse?: boolean | (() => boolean) } = {}) {
  let visible = true;
  const gestures = new Set<() => void>();
  const listeners = new Set<() => void>();
  const sentinels: { released: boolean; fire(): void }[] = [];
  const request = vi.fn(async () => {
    const refuse = typeof options.refuse === "function" ? options.refuse() : options.refuse;
    if (refuse) throw new Error("NotAllowedError");
    let onRelease: (() => void) | null = null;
    const sentinel = {
      released: false,
      release: async () => {
        sentinel.released = true;
      },
      addEventListener: (_type: "release", fn: () => void) => {
        onRelease = fn;
      },
      /** The browser releasing it (the page was hidden). */
      fire: () => {
        sentinel.released = true;
        onRelease?.();
      },
    };
    sentinels.push(sentinel);
    return sentinel;
  });
  const env: WakeLockEnv = {
    wakeLock: options.supported === false ? undefined : { request },
    isVisible: () => visible,
    onVisibilityChange: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    onNextGesture: (fn) => {
      const once = () => {
        gestures.delete(once);
        fn();
      };
      gestures.add(once);
      return () => gestures.delete(once);
    },
  };
  /** The rider taps the page. */
  const tap = () => {
    for (const fn of [...gestures]) fn();
  };
  const setVisible = (value: boolean) => {
    visible = value;
    for (const fn of [...listeners]) fn();
  };
  return { env, request, sentinels, setVisible, listeners, gestures, tap };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("keepScreenOn", () => {
  it("holds the lock, and requests it again each time the page comes back (S4: hide, return)", async () => {
    const fake = fakeEnv();
    const states: WakeLockState[] = [];
    const onReturn = vi.fn();
    const stop = keepScreenOn({ env: fake.env, onChange: (s) => states.push(s), onReturn });
    await flush();
    expect(fake.request).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 3; i++) {
      // Safari releases the lock when the page is hidden.
      fake.setVisible(false);
      fake.sentinels.at(-1)!.fire();
      await flush();
      fake.setVisible(true);
      await flush();
    }
    expect(fake.request).toHaveBeenCalledTimes(4);
    expect(onReturn).toHaveBeenCalledTimes(3);
    expect(states).toEqual(["held", "released", "held", "released", "held", "released", "held"]);
    stop();
    expect(fake.sentinels.at(-1)!.released).toBe(true);
    expect(fake.listeners.size).toBe(0);
  });

  it("does not ask twice while it already holds the lock", async () => {
    const fake = fakeEnv();
    keepScreenOn({ env: fake.env });
    await flush();
    fake.setVisible(true); // a visibilitychange with the lock still held
    await flush();
    expect(fake.request).toHaveBeenCalledTimes(1);
  });

  it("does not ask while the page is hidden", async () => {
    const fake = fakeEnv();
    fake.setVisible(false);
    keepScreenOn({ env: fake.env });
    await flush();
    expect(fake.request).not.toHaveBeenCalled();
  });

  it("says so when the browser has no wake lock or refuses it, and the ride goes on", async () => {
    const none: WakeLockState[] = [];
    keepScreenOn({ env: fakeEnv({ supported: false }).env, onChange: (s) => none.push(s) });
    expect(none).toEqual(["unsupported"]);

    const refused: WakeLockState[] = [];
    vi.spyOn(console, "warn").mockImplementation(() => {});
    keepScreenOn({ env: fakeEnv({ refuse: true }).env, onChange: (s) => refused.push(s) });
    await flush();
    expect(refused).toEqual(["refused"]);
  });

  it("asks again inside the next tap after a refusal, as Safari wants (2026-12-20)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let refuse = true;
    const fake = fakeEnv({ refuse: () => refuse });
    const states: WakeLockState[] = [];
    const stop = keepScreenOn({ env: fake.env, onChange: (s) => states.push(s) });
    await flush();
    expect(states).toEqual(["refused"]);
    expect(fake.gestures.size).toBe(1);

    fake.tap(); // still refused: listens for the next tap again
    await flush();
    expect(fake.request).toHaveBeenCalledTimes(2);
    expect(fake.gestures.size).toBe(1);

    refuse = false;
    fake.tap();
    // The request is made inside the tap, before anything is awaited.
    expect(fake.request).toHaveBeenCalledTimes(3);
    await flush();
    expect(states).toEqual(["refused", "refused", "held"]);
    expect(fake.gestures.size).toBe(0);
    fake.tap(); // a tap while it is held asks nothing
    expect(fake.request).toHaveBeenCalledTimes(3);

    stop();
    expect(fake.listeners.size).toBe(0);
  });

  it("stops listening for taps when the ride ends", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fake = fakeEnv({ refuse: true });
    const stop = keepScreenOn({ env: fake.env });
    await flush();
    expect(fake.gestures.size).toBe(1);
    stop();
    expect(fake.gestures.size).toBe(0);
  });

  it("releases a lock granted after the ride ended", async () => {
    const fake = fakeEnv();
    const stop = keepScreenOn({ env: fake.env });
    stop(); // before the request resolves
    await flush();
    expect(fake.sentinels[0]!.released).toBe(true);
  });
});
