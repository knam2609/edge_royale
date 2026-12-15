# Live c3 Playstyle Baseline (November 28, 2026)

This record measures the three weaknesses the owner saw when play-testing live
c3 on November 28, 2026 ("okay, not perfect but can be improved"). It is the
"measure first" step of `progress.md` Next Task 2. Every figure is
descriptive: none is a gate, and measuring changed no game.

## What was measured

- Diagnostics: playstyle diagnostics v2 (`edger_v2_playstyle_diagnostics_v2`;
  [definitions](EDGER_TRAINING.md#decision-cadence-diagnostic-local-only-never-promotable)).
  The opponent side is measured the same way in the same games, as a
  reference.
- Model: the promoted c3 artifact
  `artifacts/edger-training/promoted/edger_policy_current.json`, SHA-256
  `26a5615041d8af9381687fe901183f0cdbf8872d4f57d9cccda7f91860f9eb9f`. The
  cadence harness's learned deterministic path reproduces
  `selectEdgerV2PolicyDecision` exactly (`tests/edger-v2-cadence.test.js`),
  and full-grid enumeration on the production arena is the browser's path,
  so these games are c3 as it plays live.
- Games: the standard cadence seed plan's development set, 200 side-swapped
  pairs (400 games) against each of the heuristic, aggressive, defender,
  random and the retired v1 (`edger`). The seed plan's SHA-256 is
  `a5d7cadc6d505f77cdff4788a951f62db67bc005870b809ffeb96592e650e6c8`.
- Command, once per opponent (run directory
  `~/edge_royale-runs/20261128-c3-playstyle-baseline.noindex`, about 2
  minutes in all):

  ```bash
  node scripts/edger-v2-cadence-experiment.mjs evaluate --seeds seed-plan.json \
    --seed-set development --pairs 200 --cadence learned \
    --model artifacts/edger-training/promoted/edger_policy_current.json \
    --opponent <opponent> --label c3-playstyle-baseline --out eval-<opponent>.json
  ```

- Scores (wins-draws-losses): heuristic 0.960 (384-0-16), aggressive 0.895
  (358-0-42), defender 1.000, random 1.000, retired v1 0.917 (367-0-33).
  Every evaluation passed its repeat and legality checks.

## Results

### 1. c3 never plays Giant or spells, so they clog its hand

Over 2,000 games c3 played Giant 5 times (once against each opponent, every
time on the same development seed and side, 203475277 as red; corrected
December 15, 2026, from "once"), Arrows 7 times and Fireball never.
It played each of its five cheap troops 2.0–5.4 times per game, depending on
the opponent.

| Share of seconds in c3's hand | Giant | Arrows | Fireball | Cheap troops |
| --- | --- | --- | --- | --- |
| Every opponent | 0.96–0.98 | 0.95–0.97 | 0.96–0.98 | 0.13–0.35 |

A card in an evenly played eight-card cycle would be in hand about half the
time. With three of its four slots held by cards it does not play, c3 in
effect cycles one slot: the next troop it plays is the one the deck draws.

Spell opportunities, as defined (affordable, in hand, and a profitable or
lethal target): against the heuristic, aggressive and retired v1, c3 took 1,
1 and 3 of its 1,101–1,178 Arrows opportunity-seconds, and 1 of their 192–328
lethal ones. Against defender and random it took none of 329 and 423. It took
none of its 48–129 Fireball opportunity-seconds against any opponent. The
heuristic took 31% of its Arrows opportunities and all 85 of its Fireball
ones; the retired v1 took 39% and 57%.

The Giant opportunity rule (Giant affordable while the other side cannot
afford a strong answer) found no opportunity for c3 against any opponent, and
none for the heuristic or retired v1 either. It is strict: one of Goblins,
Mini PEKKA or Musketeer is usually affordable. It did fire for aggressive (638
seconds, 98% taken) and defender (14,005, 20%).

### 2. c3 stacks its troops

| Profitable target share of seconds | Arrows (c3) | Arrows (opponent) | Fireball (c3) | Fireball (opponent) |
| --- | --- | --- | --- | --- |
| Heuristic | 0.230 | 0.067 | 0.140 | 0.011 |
| Aggressive | 0.270 | 0.092 | 0.175 | 0.027 |
| Defender | 0.402 | 0.031 | 0.292 | 0.006 |
| Random | 0.388 | 0.051 | 0.256 | 0.005 |
| Retired v1 | 0.219 | 0.073 | 0.138 | 0.020 |

The most c3 troops one Arrows reaches averages 1.85–2.55 (opponents
0.60–1.19). Spell value conceded per landed cast: the heuristic's Arrows (3.89
per game) hit 3.40 c3 troops, killed 2.69 and took 2.90 elixir of value; its
Fireball (2.54 per game) took 2.57. The retired v1's Arrows (3.38 per game)
took 3.08. Aggressive and random rarely hit anything with their spells (at
most 0.18 troops per cast).

### 3. c3 opens the same way and favours one lane

- First play: 6 distinct plays over 400 games against every opponent, the
  modal one (Mini PEKKA on canonical tile 0.5, 0.5, a back corner) in 53% of
  games. The first decision comes before the opponent acts, so the opening
  depends only on the seed's starting hand.
- The first three cards take 50 distinct orders (modal Mini PEKKA, Goblins,
  Knight, 20%). With tiles, 82–270 distinct three-play openings, the modal one
  in 5–20% of games.
- Every game's first troop play is in the west lane (canonical x < 9). Of all
  troop plays, 82–92% go west against the heuristic, defender, random and
  retired v1, and 55% against aggressive.
- Placement is not a single tile: per troop card, 72–116 distinct tiles and
  4.0–5.4 bits of tile entropy, with the modal tile taking 11–45% of plays.

## What this means for the planned approaches

- The three findings share one cause: c3's policy has collapsed onto its five
  cheap troops. Sampling at play time (approach c) would vary tiles and
  timing but, unless it also reaches Giant and the spells, would still cycle
  one hand slot.
- These diagnostics are the measures to compare against for approaches (a)
  and (b) and any later change: the hand shares, the opportunity taken
  shares, the profitable-target shares, the conceded spell value per cast,
  the opening and lane figures. Each comparison still needs its own written
  design and pre-set endpoint (`progress.md` Next Task 2).
- Approach (b) (opponents that punish stacking): the heuristic already lands
  3.89 Arrows and 2.54 Fireballs a game on c3, worth 2.90 and 2.57 elixir per
  cast. Its Arrows trade about even (cost 3) and its Fireballs below cost
  (4), so stacking costs c3 little against it. A stronger stacking signal
  needs an opponent or reward that punishes it harder.
- The first comparison's design (November 29; approved by the owner
  December 3) is the [card-choice entropy bonus](EDGER_CARD_ENTROPY_COMPARISON.md). Its
  training record shows that c3's BC parent played Giant and the spells, and
  RL removed them. Its dose screen (December 3) found no β that kept Giant,
  and in deterministic play the bonus became Arrows spam, so it stopped
  before the freeze. On December 8 the owner closed it there and chose
  approach (b) next: its design must first show that its scripted opponent
  gets materially better spell trades against live c3 than the existing
  opponents (above), and then test in a paired comparison whether the trained
  policy gives up fewer profitable spell targets in held-out matches while
  keeping its match strength. A card-use treatment that rewards the value of
  a spell or Giant play stays a separate proposal.
- The second comparison's design (approved December 8) is
  the [stack punisher](EDGER_STACK_PUNISHER_COMPARISON.md): a training-only
  wrapper that spells the policy's troops whenever the best cast is worth at
  least its cost plus a margin, checked against live c3 before any training.
  It reduced stacking at an unresolved match cost, and the owner closed it on
  December 14.
- The third design (proposed December 15, approved with the owner's changes
  the same day) is
  [value-based card use](EDGER_CARD_VALUE_COMPARISON.md): a training-only
  reward that pays each spell cast's troop value minus its cost, so a good
  cast earns reward and a spammed one loses it. It stopped at its dose screen on
  December 15
  ([result](EDGER_CARD_VALUE_COMPARISON.md#dose-screen-result-december-15-2026)):
  no weight in {1, 3, 10} brought good casts into deterministic play. At
  w = 1 the rollouts kept Arrows and cast them better, but the deterministic
  children almost never cast. It returns to the owner.
