# Planted errors: how many does the number check catch?

From `node evals/numbers/seed.mjs`. One mistake at a time, in a copy of each published issue: one digit
of a number changed ($837,000 to $857,000). See the script's header for what counts as caught.

| Mistake | Planted | Caught | Recall |
|---|---|---|---|
| traced number changed | 82 | 68 | 83% |
| declared total changed | 3 | 3 | 100% |
| input changed | 9 | 6 | 67% |
| summary number changed | 32 | 31 | 97% |

## Missed

**traced number changed**

- 2026-09-28 cpa: $12 million -> $14 million
- 2026-09-28 cpa: 100 -> 120
- 2026-09-28 cpa: $1 million -> $2 million
- 2026-10-26 deficit: $2 million -> $3 million
- 2026-10-26 deficit: $1 -> $2
- 2026-11-23 deficit: $1.56 million -> $1.76 million
- 2026-11-23 deficit: 26 -> 28
- 2026-11-23 deficit: $1,750,711 -> $1,950,711
- 2026-11-23 deficit: $1,480,060 -> $1,680,060
- 2026-11-23 deficit: $1.25 million -> $1.45 million
- 2026-11-23 standley: $3 million -> $4 million
- 2026-11-23 standley: $3 million -> $4 million
- 2026-11-23 standley: $3 million -> $4 million
- 2026-11-23 schools: $4.6 million -> $4.8 million

**input changed**

- 2026-11-23 deficit: $1,480,060 -> $1,680,060
- 2026-11-23 deficit: $1,750,711 -> $1,950,711
- 2026-11-23 deficit: $1,480,060 -> $1,680,060

**summary number changed**

- 2026-11-02 lynch: $107,614 -> $127,614

