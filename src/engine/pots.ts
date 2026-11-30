export interface PotContributor {
  seat: number;
  committed: number;
  folded: boolean;
}

export interface PotSlice {
  amount: number;
  /** Players still in the hand who can win this pot. */
  eligible: number[];
  /** Everyone who put chips into this slice (folded players included). */
  contributors: number[];
}

/**
 * Split total contributions into a main pot and side pots.
 * Each distinct contribution level creates a slice; adjacent slices with the
 * same eligible players are merged (so folded players' partial contributions
 * don't create pointless extra pots).
 */
export function computePots(players: readonly PotContributor[]): PotSlice[] {
  const levels = [...new Set(players.filter((p) => p.committed > 0).map((p) => p.committed))].sort((a, b) => a - b);
  const pots: PotSlice[] = [];
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    const contributors: number[] = [];
    for (const p of players) {
      const c = Math.min(p.committed, level) - Math.min(p.committed, prev);
      if (c > 0) {
        amount += c;
        contributors.push(p.seat);
      }
    }
    const eligible = players.filter((p) => !p.folded && p.committed >= level).map((p) => p.seat);
    const last = pots[pots.length - 1];
    // A slice only one player paid into is an uncalled bet; keep it separate so it can be refunded.
    const mergeable = last && contributors.length > 1 && last.contributors.length > 1;
    if (last && mergeable && sameMembers(last.eligible, eligible)) {
      last.amount += amount;
      for (const s of contributors) if (!last.contributors.includes(s)) last.contributors.push(s);
    } else {
      pots.push({ amount, eligible, contributors });
    }
    prev = level;
  }
  return pots;
}

function sameMembers(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}
