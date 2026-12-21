import { describe, expect, it } from "vitest";
import type { LeaderboardEntry } from "../../src/shared/api-types.ts";
import { boardRows } from "../../src/client/board.ts";

const e = (rank: number, name: string, score: number): LeaderboardEntry => ({ rank, name, score, round: 5, perfect: false });
const top = [e(1, "A", 900), e(2, "B", 700), e(2, "C", 700), e(4, "D", 100)];
const show = (r: LeaderboardEntry[]) => r.map((x) => `${x.rank} ${x.name}`);

describe("leaderboard rows", () => {
  it("shows the top rows when there is no player", () => {
    expect(show(boardRows(top, null, 2).rows)).toEqual(["1 A", "2 B"]);
    expect(boardRows(top, null, 2).below).toBeNull();
  });

  it("leaves a board that already lists the player alone", () => {
    const { rows, below } = boardRows(top, e(2, "C", 700), 10);
    expect(rows).toEqual(top);
    expect(below).toBeNull();
  });

  it("slots in a player the cached board does not have yet and renumbers the rest", () => {
    const { rows, below } = boardRows(top, e(2, "Me", 800), 10);
    expect(show(rows)).toEqual(["1 A", "2 Me", "3 B", "3 C", "5 D"]);
    expect(below).toBeNull();
  });

  it("puts a tied newcomer after the players who finished first, with the same rank", () => {
    expect(show(boardRows(top, e(2, "Me", 700), 10).rows)).toEqual(["1 A", "2 B", "2 C", "2 Me", "5 D"]);
  });

  it("adds a last-place player at the end of a short board, and to an empty one", () => {
    expect(show(boardRows(top, e(5, "Me", 50), 10).rows).at(-1)).toBe("5 Me");
    expect(show(boardRows([], e(1, "Me", 50), 10).rows)).toEqual(["1 Me"]);
  });

  it("returns a player outside the visible rows separately, with their real rank", () => {
    const far = boardRows(top, e(134, "Me", 50), 10);
    expect(show(far.rows)).toEqual(["1 A", "2 B", "2 C", "4 D"]);
    expect(far.below?.rank).toBe(134);
    expect(boardRows(top, e(4, "D", 100), 2).below?.rank).toBe(4);
  });

  it("does not change its input", () => {
    const copy = structuredClone(top);
    boardRows(top, e(2, "Me", 800), 10);
    expect(top).toEqual(copy);
  });
});
