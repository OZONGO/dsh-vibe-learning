// Helpers for the home page's example-question pool.

export const STARTER_COUNT = 100
export const STARTER_PICK = 3

// Pick `pick` distinct indexes from [0, count) without replacement
// (partial Fisher–Yates). `random` is injectable for tests.
export function pickStarters(count = STARTER_COUNT, pick = STARTER_PICK, random = Math.random) {
  const pool = Array.from({ length: count }, (_, i) => i)
  const take = Math.min(pick, count)
  for (let i = 0; i < take; i++) {
    const j = i + Math.floor(random() * (count - i))
    const tmp = pool[i]
    pool[i] = pool[j]
    pool[j] = tmp
  }
  return pool.slice(0, take)
}
