/* Slows down password guessing. Only failed logins count.

   Each address gets a few tries per window. The total for all addresses is
   limited too, for someone who guesses from many of them. Google and Apple
   logins are not affected. Kept in memory: a restart starts over. */
export function createLoginLimit({ windowMs = 15 * 60 * 1000, perAddress = 10, total = 100, now = Date.now } = {}) {
  let failures = []; // {address, at}, oldest first; never more than `total`

  function recent() {
    const since = now() - windowMs;
    failures = failures.filter((f) => f.at > since);
    return failures;
  }

  return {
    blocked(address) {
      const list = recent();
      return list.length >= total || list.filter((f) => f.address === address).length >= perAddress;
    },
    failed(address) {
      failures.push({ address, at: now() });
    },
    succeeded(address) {
      failures = failures.filter((f) => f.address !== address);
    },
  };
}
