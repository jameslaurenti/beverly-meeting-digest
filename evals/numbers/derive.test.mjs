// Tests for declared math, triage and the planted-error mutation. Synthetic text only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate, formulaInputs, claimedPrecision, mathHolds, checkNote } from "./derive.mjs";
import { triage, quotedSpans, WEEKLY_BUDGET } from "./triage.mjs";

test("formulas evaluate without eval(): money, scales, percents, parentheses", () => {
  assert.equal(evaluate("$2,407,096 + $1,750,711"), 4157807);
  assert.equal(evaluate("$1,628,672 - ($7,107,323 - $2,407,096 - $1,750,711 - $1,480,060 - $700,000)"), 859216);
  assert.equal(evaluate("4.5% * $15.5 million"), 697500);
  assert.throws(() => evaluate("$5 + process.exit()"), /can't read/);
  assert.deepEqual(formulaInputs("4.5% * $15.5 million - $1,000"), ["4.5%", "$15.5 million", "$1,000"]);
});

test("the precision a number claims comes from its wording", () => {
  assert.equal(claimedPrecision("came in at $1,628,672.", "$1,628,672").mode, "as written");
  assert.equal(claimedPrecision("(about $4.16 million)", "$4.16 million").mode, "about");
  assert.equal(claimedPrecision("well under $3 million", "$3 million").mode, "at most");
  assert.equal(claimedPrecision("more than $50,000", "$50,000").mode, "at least");
  // "about $4.16 million" allows 4.15 to 4.17 million; as written, 4.155 to 4.165
  assert.equal(mathHolds(4.16e6, 4157807, { mode: "about" }, 3), true);
  assert.equal(mathHolds(4.36e6, 4157807, { mode: "about" }, 3), false, "a changed digit fails");
  assert.equal(mathHolds(7e5, 697500, { mode: "about" }, 1), true);
  assert.equal(mathHolds(1.63e6, 1628672, { mode: "as written" }, 3), true);
  assert.equal(mathHolds(3e6, 2.8e6, { mode: "at most" }, 1), true);
});

const story = (blocks, extra = {}) => ({ id: "deficit", headline: "The gap", dek: null, blocks: blocks.map((text) => ({ text, moments: [], documents: 0 })), ...extra });

test("declared math: obvious, disclosed, undisclosed, wrong, not recorded, stale", () => {
  const s = story([
    "Decisions in the FY2027 budget (about $4.16 million): the trash fee ($2,407,096) and department cuts ($1,750,711).",
    "Higher costs, adding back about $860,000. The net is the digest's arithmetic from Perry's totals.",
    "The pension payment had been set to rise about $700,000 more next year.",
  ]);
  assert.deepEqual(
    (({ status, obvious }) => ({ status, obvious }))(checkNote({ number: "$4.16 million", formula: "$2,407,096 + $1,750,711" }, s)),
    { status: "math checks", obvious: true },
  );
  const net = checkNote({ number: "$860,000", formula: "$1,628,672 - ($7,107,323 - $2,407,096 - $1,750,711 - $1,480,060 - $700,000)" }, s);
  assert.equal(net.status, "math checks");
  assert.equal(net.obvious, false);
  assert.equal(net.disclosed, true);
  const pension = checkNote({ number: "$700,000", formula: "4.5% * $15.5 million" }, s);
  assert.equal(pension.status, "math checks, undisclosed", "a percentage of an input the story doesn't show is not obvious");
  assert.equal(checkNote({ number: "$4.16 million", formula: "$2,407,096 + $1,950,711" }, s).status, "math wrong");
  assert.equal(checkNote({ number: "$700,000", formula: null, method: "James's estimate" }, s).status, "math not recorded, undisclosed");
  assert.equal(checkNote({ number: "$9.99 million", formula: "$1 + $2" }, s).status, "stale note");
});

test("quoted spans", () => {
  const t = 'He said “it is $62,000” and then "more".';
  assert.equal(quotedSpans(t).length, 2);
});

test("triage sorts by who has to act, and restatements need no new source", () => {
  const snap = {
    lede: "The gap is $1.63 million.",
    stories: [
      {
        id: "deficit",
        headline: "The gap: about $1.6 million",
        dek: "Waring's engineer put it at about $3.5 million.",
        blocks: [
          { text: "The gap is now $1,628,672. The engineer said about $3.5 million.", moments: [{ src: "X", s: 1 }], documents: 0 },
          { text: "Perry said “we cut $2 million” last year.", moments: [{ src: "X", s: 2 }], documents: 0 },
          { text: "In short, $1,628,672 is the number to watch.", moments: [], documents: 0 },
          { text: "A new $9 million line appeared.", moments: [], documents: 0 },
        ],
      },
    ],
  };
  const traced = [
    { story: "deficit", paragraph: 0, raw: "$1,628,672", status: "found", how: "exact" },
    { story: "deficit", paragraph: 1, raw: "$2 million", status: "not found" },
    { story: "deficit", paragraph: 2, raw: "$1,628,672", status: "unlinked, no document" },
    { story: "deficit", paragraph: 3, raw: "$9 million", status: "unlinked, no document" },
  ];
  const t = triage(snap, traced, { deficit: [{ number: "$700,000", formula: null }] });
  const why = (list) => list.map((x) => `${x.number}: ${x.why}`);
  assert.deepEqual(why(t.needsJames), [
    "$1.6 million: hedged number in the headline",
    "$2 million: inside a quotation, but not in the recording near its link",
  ]);
  assert.deepEqual(t.claudeToFix.map((x) => x.number), ["$700,000", "$9 million"], "the restated $1,628,672 is not listed");
  assert.ok(t.fyi.some((x) => x.why === "hedged number in the summary line"), "a summary line's attributed estimate is FYI");
  assert.equal(t.overBudget, false);
  assert.equal(WEEKLY_BUDGET, 5);
});

test("checkNote: a number in words takes its value from the note", () => {
  const s = { headline: "", dek: "", blocks: [{ text: "It keeps about a third of the floor space. The share is the digest's arithmetic." }] };
  const third = checkNote({ number: "about a third", value: 1 / 3, sig: 1, formula: "(600 + 480 + 133) / (600 + 480 + 880 + 1,391 + 133)" }, s);
  assert.equal(third.status, "math checks");
  assert.equal(checkNote({ number: "about a third", formula: "1 / 3" }, s).status, "math not recorded");
  assert.equal(checkNote({ number: "about a third", value: 1 / 2, sig: 1, formula: "1,213 / 3,484" }, s).status, "math wrong");
});
