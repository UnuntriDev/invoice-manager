export interface RateLimitDecision {
  allowed: boolean;
  /** Ile sekund do zwolnienia miejsca w oknie. Zawsze co najmniej 1. */
  retryAfterSeconds: number;
}

export interface RateLimiterOptions {
  limit: number;
  windowMs: number;
  /** Zabezpieczenie pamięci: klucze ponad limit są usuwane od najstarszego. */
  maxKeys?: number;
}

/**
 * Licznik w pamięci procesu. Wystarcza przy jednej instancji aplikacji;
 * przy skalowaniu poziomym każdy proces liczyłby własne okno, więc wtedy
 * potrzebny byłby wspólny magazyn.
 */
export function createRateLimiter({
  limit,
  windowMs,
  maxKeys = 1_000,
}: RateLimiterOptions) {
  const hits = new Map<string, number[]>();

  return {
    check(key: string, now: number = Date.now()): RateLimitDecision {
      const windowStart = now - windowMs;
      const recent = (hits.get(key) ?? []).filter(
        (timestamp) => timestamp > windowStart,
      );

      if (recent.length >= limit) {
        hits.set(key, recent);
        const oldest = recent[0]!;
        return {
          allowed: false,
          retryAfterSeconds: Math.max(
            1,
            Math.ceil((oldest + windowMs - now) / 1000),
          ),
        };
      }

      recent.push(now);
      // Ponowny set przesuwa klucz na koniec kolejności wstawiania, dzięki
      // czemu eksmisja poniżej trafia w klucze faktycznie nieużywane.
      hits.delete(key);
      hits.set(key, recent);

      while (hits.size > maxKeys) {
        const oldestKey = hits.keys().next().value;
        if (oldestKey === undefined) break;
        hits.delete(oldestKey);
      }

      return { allowed: true, retryAfterSeconds: 0 };
    },
  };
}
