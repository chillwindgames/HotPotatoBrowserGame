import { describe, expect, it } from "vitest";
import {
  allowedTypos,
  answerKey,
  AnswerClashError,
  compileCategory,
  editDistance,
  matchAnswer,
  romanToInt,
  singular,
  tokens,
} from "../../src/server/match.ts";

describe("normalisation", () => {
  it("strips accents, case, punctuation and spacing", () => {
    expect(answerKey("  Crème   Brûlée! ")).toBe(answerKey("creme brulee"));
    expect(answerKey("Ölbrück")).toBe(answerKey("olbruck"));
    expect(answerKey("São Paulo")).toBe(answerKey("sao paulo"));
  });

  it("folds letters NFKD does not split", () => {
    expect(answerKey("Straße")).toBe(answerKey("strasse"));
    expect(answerKey("Æsir")).toBe(answerKey("aesir"));
    expect(answerKey("Øresund")).toBe(answerKey("oresund"));
    expect(answerKey("Łódź")).toBe(answerKey("lodz"));
  });

  it("drops leading articles but never the whole answer", () => {
    expect(answerKey("The Beatles")).toBe(answerKey("Beatles"));
    expect(answerKey("an apple")).toBe(answerKey("apple"));
    expect(answerKey("The")).toBe("the");
  });

  it("treats & as and", () => {
    expect(answerKey("Snorkel & Sons")).toBe(answerKey("Snorkel and Sons"));
  });

  it("joins words across apostrophes and ignores spaces", () => {
    expect(answerKey("O'Neill")).toBe(answerKey("ONeill"));
    expect(answerKey("Gerald’s Big Day")).toBe(answerKey("geralds big day"));
    expect(answerKey("ice cream")).toBe(answerKey("icecream"));
  });

  it("matches plurals", () => {
    expect(answerKey("cherries")).toBe(answerKey("cherry"));
    expect(answerKey("boxes")).toBe(answerKey("box"));
    expect(answerKey("tomatoes")).toBe(answerKey("tomato"));
    expect(answerKey("apples")).toBe(answerKey("apple"));
    expect(singular("glass")).toBe("glass");
    expect(singular("bus")).toBe("bus");
    expect(singular("paris")).toBe("paris");
  });

  it("matches British and American spellings", () => {
    expect(answerKey("colour")).toBe(answerKey("color"));
    expect(answerKey("centre")).toBe(answerKey("center"));
  });

  it("expands common short forms", () => {
    expect(answerKey("St Lucia")).toBe(answerKey("Saint Lucia"));
    expect(answerKey("Mt. Everest")).toBe(answerKey("Mount Everest"));
  });

  it("reads regnal numbers in every common style", () => {
    const target = answerKey("George III");
    for (const form of ["George 3", "george iii", "George the Third", "George 3rd", "George the 3rd", "GEORGE III."]) {
      expect(answerKey(form), form).toBe(target);
    }
    expect(answerKey("Elizabeth I")).toBe(answerKey("Elizabeth 1"));
    expect(answerKey("Louis XIV")).toBe(answerKey("Louis the fourteenth"));
  });

  it("does not turn a leading word into a number", () => {
    expect(tokens("I Robot")[0]).toBe("i");
    expect(tokens("Mix Tape")[0]).toBe("mix");
  });

  it("returns nothing for empty or symbol-only input", () => {
    expect(answerKey("")).toBe("");
    expect(answerKey("   ")).toBe("");
    expect(answerKey("?!.,")).toBe("");
  });
});

describe("roman numerals", () => {
  it("parses valid numerals and rejects invalid ones", () => {
    expect(romanToInt("iii")).toBe(3);
    expect(romanToInt("iv")).toBe(4);
    expect(romanToInt("xiv")).toBe(14);
    expect(romanToInt("mcmxc")).toBe(1990);
    expect(romanToInt("iiii")).toBeNull();
    expect(romanToInt("civil")).toBeNull();
    expect(romanToInt("")).toBeNull();
  });
});

describe("edit distance", () => {
  it("counts insertions, deletions, substitutions and transpositions", () => {
    expect(editDistance("kitten", "sitting")).toBe(3);
    expect(editDistance("abc", "abc")).toBe(0);
    expect(editDistance("abc", "acb")).toBe(1);
    expect(editDistance("", "abc")).toBe(3);
    expect(editDistance("abc", "")).toBe(3);
  });

  it("stops early past the limit", () => {
    expect(editDistance("aaaaaaaa", "bbbbbbbb", 2)).toBe(3);
    expect(editDistance("a", "abcdef", 1)).toBe(2);
  });

  it("scales typo allowance with length", () => {
    expect(allowedTypos(3)).toBe(0);
    expect(allowedTypos(4)).toBe(1);
    expect(allowedTypos(7)).toBe(1);
    expect(allowedTypos(8)).toBe(2);
  });
});

describe("matching", () => {
  const cat = compileCategory([
    { canonical: "Zorbleberry", aliases: ["Zorble berry"] },
    { canonical: "Plimmet", aliases: [] },
    { canonical: "Fig", aliases: [] },
    { canonical: "Henry VI", aliases: [] },
    { canonical: "Bartholomew III", aliases: ["Barty III"] },
  ]);

  it("accepts exact answers and aliases", () => {
    expect(matchAnswer(cat, "zorbleberry")).toEqual({ kind: "correct", canonical: "Zorbleberry" });
    expect(matchAnswer(cat, "Zorble Berries")).toEqual({ kind: "correct", canonical: "Zorbleberry" });
    expect(matchAnswer(cat, "barty the third")).toEqual({ kind: "correct", canonical: "Bartholomew III" });
  });

  it("offers a near miss for a small typo", () => {
    expect(matchAnswer(cat, "zorbelberry")).toEqual({ kind: "near_miss", canonical: "Zorbleberry" });
    expect(matchAnswer(cat, "plimet")).toEqual({ kind: "near_miss", canonical: "Plimmet" });
    expect(matchAnswer(cat, "Bartholmew 3")).toEqual({ kind: "near_miss", canonical: "Bartholomew III" });
  });

  it("never fuzzes very short answers", () => {
    expect(matchAnswer(cat, "fog")).toEqual({ kind: "wrong" });
    expect(matchAnswer(cat, "fig")).toEqual({ kind: "correct", canonical: "Fig" });
  });

  it("never treats a different number as a typo", () => {
    expect(matchAnswer(cat, "Henry 7")).toEqual({ kind: "wrong" });
    expect(matchAnswer(cat, "Henry 6")).toEqual({ kind: "correct", canonical: "Henry VI" });
    expect(matchAnswer(cat, "Bartholomew IV")).toEqual({ kind: "wrong" });
  });

  it("rejects answers too far away", () => {
    expect(matchAnswer(cat, "banana")).toEqual({ kind: "wrong" });
    expect(matchAnswer(cat, "")).toEqual({ kind: "wrong" });
  });

  it("gives no suggestion when two answers are equally close", () => {
    const tie = compileCategory([
      { canonical: "Bolt", aliases: [] },
      { canonical: "Bole", aliases: [] },
    ]);
    expect(matchAnswer(tie, "Boli")).toEqual({ kind: "wrong" });
  });

  it("prefers the strictly closest answer", () => {
    const c = compileCategory([
      { canonical: "Marigold", aliases: [] },
      { canonical: "Marigolds Inn", aliases: [] },
    ]);
    expect(matchAnswer(c, "Marigolt")).toEqual({ kind: "near_miss", canonical: "Marigold" });
  });

  it("refuses answer lists where two answers normalise the same", () => {
    expect(() =>
      compileCategory([
        { canonical: "Apple", aliases: [] },
        { canonical: "Apples", aliases: [] },
      ]),
    ).toThrow(AnswerClashError);
    expect(() => compileCategory([{ canonical: "!!!", aliases: [] }])).toThrow(AnswerClashError);
  });

  it("lets an answer repeat itself through aliases", () => {
    expect(() => compileCategory([{ canonical: "Apple", aliases: ["apples", "APPLE"] }])).not.toThrow();
  });
});

describe("rejects (known wrong guesses)", () => {
  // Invented words: "Glimmet" is a different, wrong thing one letter from the answer "Plimmet".
  const cat = compileCategory(
    [
      { canonical: "Plimmet", aliases: [] },
      { canonical: "Vroomster", aliases: [] },
      { canonical: "Quassberry", aliases: [] },
    ],
    ["Glimmet", "Zorbleberry"],
  );

  it("refuses a reject outright instead of offering a near miss", () => {
    // Without the reject list, "Glimmet" would prompt "Did you mean Plimmet?".
    const plain = compileCategory([{ canonical: "Plimmet", aliases: [] }]);
    expect(matchAnswer(plain, "Glimmet")).toEqual({ kind: "near_miss", canonical: "Plimmet" });
    expect(matchAnswer(cat, "Glimmet")).toEqual({ kind: "wrong" });
    expect(matchAnswer(cat, "  GLIMMET ")).toEqual({ kind: "wrong" });
    expect(matchAnswer(cat, "the Glimmet")).toEqual({ kind: "wrong" });
  });

  it("refuses a typo that is as close to a reject as to an answer", () => {
    // One letter from Plimmet and one from Glimmet: too close to a known wrong guess.
    expect(matchAnswer(cat, "Blimmet")).toEqual({ kind: "wrong" });
    expect(matchAnswer(compileCategory([{ canonical: "Plimmet", aliases: [] }]), "Blimmet").kind).toBe("near_miss");
    expect(matchAnswer(cat, "Glimmets")).toEqual({ kind: "wrong" });
  });

  it("still offers near misses that are closer to a real answer", () => {
    expect(matchAnswer(cat, "Plimet")).toEqual({ kind: "near_miss", canonical: "Plimmet" });
    expect(matchAnswer(cat, "Vroomstr")).toEqual({ kind: "near_miss", canonical: "Vroomster" });
  });

  it("never blocks an exact answer", () => {
    expect(matchAnswer(cat, "Plimmet")).toEqual({ kind: "correct", canonical: "Plimmet" });
    expect(matchAnswer(cat, "quassberry")).toEqual({ kind: "correct", canonical: "Quassberry" });
  });

  it("refuses a reject that is also an accepted answer or alias", () => {
    expect(() => compileCategory([{ canonical: "Plimmet", aliases: [] }], ["plimmet"])).toThrow(/also accepted/);
    expect(() => compileCategory([{ canonical: "Vroomster", aliases: ["Vroom car"] }], ["The Vroom Cars"])).toThrow(
      AnswerClashError,
    );
    expect(() => compileCategory([{ canonical: "Plimmet", aliases: [] }], ["!!!"])).toThrow(/normalises to nothing/);
  });
});
