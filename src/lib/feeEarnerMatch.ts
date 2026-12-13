/**
 * Works out which staff member an InTouch matter belongs to.
 *
 * The fee earner's email is checked first, against the staff member's login
 * email: a person's email stays the same even when the name InTouch shows
 * changes (e.g. Sam on Team Bond appears as both "Sam Rodgers" and
 * "Sam Crawford"). If the email doesn't match anyone, it falls back to the
 * locked fee-earner name, exactly as before.
 */
export interface FeeEarnerUser {
  id: string;
  email: string;
  intouchFeeEarnerName: string | null;
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

export function makeFeeEarnerResolver(users: FeeEarnerUser[]) {
  // Only staff tracked for commission (with a fee-earner name) are matched,
  // by email or by name, so nobody new starts picking up completions.
  const tracked = users.filter((u) => norm(u.intouchFeeEarnerName));
  const byEmail = new Map(tracked.map((u) => [norm(u.email), u.id]));
  const byName = new Map(tracked.map((u) => [norm(u.intouchFeeEarnerName), u.id]));

  return (name: string | null | undefined, email: string | null | undefined): string | null => {
    const e = norm(email);
    if (e && byEmail.has(e)) return byEmail.get(e)!;
    const n = norm(name);
    if (n && byName.has(n)) return byName.get(n)!;
    return null;
  };
}
