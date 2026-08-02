import { createRateLimiter } from "@/lib/rate-limit";

describe("createRateLimiter", () => {
  it("allows requests up to the limit and rejects the next one", () => {
    const limiter = createRateLimiter({ limit: 3, windowMs: 60_000 });
    const now = 1_000_000;

    expect(limiter.check("ip-1", now).allowed).toBe(true);
    expect(limiter.check("ip-1", now + 1).allowed).toBe(true);
    expect(limiter.check("ip-1", now + 2).allowed).toBe(true);

    const rejected = limiter.check("ip-1", now + 3);
    expect(rejected.allowed).toBe(false);
    expect(rejected.retryAfterSeconds).toBe(60);
  });

  it("counts each key separately", () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
    const now = 1_000_000;

    expect(limiter.check("ip-1", now).allowed).toBe(true);
    expect(limiter.check("ip-2", now).allowed).toBe(true);
    expect(limiter.check("ip-1", now).allowed).toBe(false);
  });

  it("lets the window slide instead of resetting in fixed blocks", () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 1_000 });
    const now = 1_000_000;

    limiter.check("ip-1", now);
    limiter.check("ip-1", now + 500);
    expect(limiter.check("ip-1", now + 600).allowed).toBe(false);

    // Pierwsze trafienie wypadło z okna, drugie jeszcze nie.
    expect(limiter.check("ip-1", now + 1_100).allowed).toBe(true);
    expect(limiter.check("ip-1", now + 1_200).allowed).toBe(false);
  });

  it("bounds memory by dropping the least recently used keys", () => {
    const limiter = createRateLimiter({
      limit: 1,
      windowMs: 60_000,
      maxKeys: 2,
    });
    const now = 1_000_000;

    limiter.check("ip-1", now);
    limiter.check("ip-2", now);
    limiter.check("ip-3", now);

    // ip-1 został wyeksmitowany, więc jego licznik zaczyna od zera.
    expect(limiter.check("ip-1", now).allowed).toBe(true);
    expect(limiter.check("ip-3", now).allowed).toBe(false);
  });
});
