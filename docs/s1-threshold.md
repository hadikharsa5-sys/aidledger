# S1: duplicate detection threshold

First S1 run and threshold tuning (MH-12, with Ahmad). S1 asks for recall of at least 90% on the 50 labelled
duplicate pairs from MH-08 (`prisma/seed-data/duplicate-labels.json`).

**Threshold: `0.24`** (`THRESHOLD` in `lib/duplicates.ts`, was 0.29).

## Result at 0.24

Run on 2026-12-06 against the default seed (550 households: 500 + 50 duplicates).

| Measure | Value |
| --- | --- |
| Recall | **50 / 50 = 100%** (target 90%: met) |
| False flags | **0** |
| Detection time | about 6 s for 550 households |

| Duplicate type | Found |
| --- | --- |
| spelling | 10 / 10 |
| script (Arabic vs Latin) | 10 / 10 |
| swapped first and family name | 10 / 10 |
| changed phone | 10 / 10 |
| different head (spouse) | 10 / 10 |

## Why 0.24

Every pair that detection compares (2,441 pairs) was scored without a threshold:

- the **weakest real duplicates score 0.29**: D25 (swapped) and D37 (phone), which match only on name, area and
  household size
- the **highest non-duplicate scores 0.19**

| Threshold | Recall | False flags |
| --- | --- | --- |
| 0.15 | 100% | 7 |
| 0.20 | 100% | 0 |
| **0.24** | **100%** | **0** |
| 0.29 (before) | 100% | 0 |
| 0.30 | 96% | 0 |
| 0.40 | 94% | 0 |
| 0.45 | 90% | 0 |
| 0.50 | 88% | 0 |

At 0.29 the threshold sat exactly on the two weakest real pairs, so any small change to the weights or the rounding
would have dropped recall to 96%. 0.24 is the middle of the gap between 0.19 and 0.29, with the same result and
room on both sides.

## After AH-17 (Arabic spellings in the dictionary)

Run on 2026-12-15 after adding the Arabic spelling of every seed name to `lib/normalize/name-variants.json`, so
"محمد حداد" and "Mohamad Haddad" now normalise to the same text (`mohammad haddad`).

| Measure | Before (0.24) | After AH-17 (0.24) |
| --- | --- | --- |
| Recall | 50 / 50 | **50 / 50** |
| False flags | 0 | **0** |
| Recall when the phone is not used | 49 / 50 (script pairs 9 / 10) | **50 / 50** (script pairs 10 / 10) |
| Pairs compared | 2,441 | 2,601 |
| Weakest real duplicate | 0.29 | 0.29 |
| Highest non-duplicate | 0.19 | 0.20 |

The threshold stays at **0.24**, still inside the gap (0.20 to 0.29).

"When the phone is not used" matters because a pair written in Arabic and in Latin letters was mostly found through
the shared phone. Without the phone (a household registered without one, a changed number, or a check that may not
use the phone, such as the volunteer's warning) only the name, area and members are left, and before AH-17 the two
spellings of a name had almost nothing in common for the trigram match. The highest non-duplicate went from 0.19
to 0.20 because different families with the same name in the same area, one in Arabic and one in Latin letters, are
now compared too; they stay below the threshold.

## Reproduce

```bash
npm run db:seed     # 500 households + the 50 labelled duplicates
npm run db:renormalize  # only on an existing database, after changing the dictionary
npm run db:detect   # duplicate detection over the seeded households
npm run s1          # recall and false flags, saved in reports/s1/
```

## Limits

- The data is synthetic and the 50 pairs follow the five variation types of MH-08; real registrations will vary
  more. Re-run S1 after any change to the scoring or the dictionary, and for the final report (MH-17).
- False flags only count pairs that detection compares at all (same phone, or same area with a similar name or the
  same household size).
