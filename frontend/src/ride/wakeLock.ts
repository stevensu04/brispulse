// Keeping the screen on during a ride (design plan §4.6). Safari releases a screen wake
// lock whenever the page is hidden (screen locked, app switched), so it is requested
// again every time the page becomes visible. Spike S4 measured this in a Safari tab on
// both phones: re-acquired 3 times out of 3 within 20-70 ms of returning, and over a
// 30-minute hold 6 times out of 6.
//
// The returned function stops it: the lock is released and no longer requested again.
// Where the API is missing or refuses (Low Power Mode, an old browser), the ride goes on
// with the screen's normal auto-lock; nothing else depends on it.
//
// Safari on the iPhone refused the request made when the Replay page opened (2026-12-20),
// while spike S4, which asked from a button, was granted: Safari wants the page to have
// been tapped first. So after a refusal the next tap anywhere asks again, from inside
// that tap.

/** The parts of the browser this needs, injectable for tests. */
export interface WakeLockEnv {
  wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void>; addEventListener?(type: "release", fn: () => void): void }> };
  isVisible(): boolean;
  onVisibilityChange(fn: () => void): () => void;
  /** Calls `fn` inside the next tap, click or key press, once. */
  onNextGesture(fn: () => void): () => void;
}

export type WakeLockState = "unsupported" | "held" | "released" | "refused";

export function browserWakeLockEnv(): WakeLockEnv {
  const nav = typeof navigator === "undefined" ? undefined : (navigator as Navigator & { wakeLock?: WakeLockEnv["wakeLock"] });
  return {
    wakeLock: nav?.wakeLock,
    isVisible: () => document.visibilityState === "visible",
    onVisibilityChange: (fn) => {
      document.addEventListener("visibilitychange", fn);
      return () => document.removeEventListener("visibilitychange", fn);
    },
    onNextGesture: (fn) => {
      const events = ["touchend", "click", "keydown"] as const;
      const once = () => {
        stop();
        fn();
      };
      const stop = () => events.forEach((type) => document.removeEventListener(type, once, true));
      events.forEach((type) => document.addEventListener(type, once, true));
      return stop;
    },
  };
}

/**
 * Holds a screen wake lock while the page is visible, and calls `onChange` with its
 * state. Also calls `onReturn` each time the page becomes visible again, so the ride
 * can re-synchronise (Safari runs nothing while the page is hidden, S4).
 */
export function keepScreenOn(
  options: { onChange?: (state: WakeLockState) => void; onReturn?: () => void; env?: WakeLockEnv } = {},
): () => void {
  const env = options.env ?? browserWakeLockEnv();
  const report = (state: WakeLockState) => options.onChange?.(state);
  let sentinel: { release(): Promise<void> } | null = null;
  let stopped = false;
  let pending = false;
  let warned = false;
  let unlistenGesture: (() => void) | null = null;

  const acquire = async () => {
    if (stopped || pending || sentinel || !env.wakeLock || !env.isVisible()) return;
    pending = true;
    try {
      // Called before the first await, so a request from a tap is made inside the tap.
      const lock = await env.wakeLock.request("screen");
      if (stopped) {
        void lock.release().catch(() => {});
        return;
      }
      sentinel = lock;
      lock.addEventListener?.("release", () => {
        if (sentinel === lock) sentinel = null;
        if (!stopped) report("released");
      });
      report("held");
    } catch (error) {
      if (!warned) console.warn("The screen may turn off during the ride: wake lock refused.", error);
      warned = true;
      report("refused");
      // Ask again from inside the next tap (Safari).
      if (!stopped && !unlistenGesture) {
        unlistenGesture = env.onNextGesture(() => {
          unlistenGesture = null;
          void acquire();
        });
      }
    } finally {
      pending = false;
    }
  };

  if (!env.wakeLock) report("unsupported");
  const unlisten = env.onVisibilityChange(() => {
    if (!env.isVisible()) return;
    options.onReturn?.();
    void acquire();
  });
  void acquire();

  return () => {
    stopped = true;
    unlisten();
    unlistenGesture?.();
    unlistenGesture = null;
    const lock = sentinel;
    sentinel = null;
    void lock?.release().catch(() => {});
  };
}
