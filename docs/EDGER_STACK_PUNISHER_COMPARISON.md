# Eleventh comparison: opponents that punish stacking — approved design (December 8, 2026), redesigned opponent check passed and pre-training checks done (December 9, 2026), run and not carried (December 12, 2026), closed by the owner (December 14, 2026)

**Status: complete on December 12, 2026; (b) is not carried, and the owner
closed it on December 14, 2026** ([result](#result-december-12-2026),
[decision](#owner-decision-on-december-14-2026)). The punishers reduced
stacking, but the match cost against the −0.05 margin is unresolved. The
owner chose no larger follow-up; the value-based card-use proposal is the
next design. The
stacking reduction did not come from fewer troop deployments or spell spam;
it is consistent with better spacing. No child is a promotion candidate, and
c3 stays live. The owner approved the comparison as redesigned, with two
fixes before the freeze ([decision](#owner-decision-on-december-12-2026));
both were done and checked before it. The redesigned opponent check passed at m* = 1 on December 9
([result](#redesigned-opponent-check-result-december-9-2026)), and the
pre-training checks passed the same day
([checks](#pre-training-checks-december-9-2026)). The
first punisher's check stopped the comparison earlier that day
([result](#opponent-check-result-december-9-2026)); the owner then approved one
redesigned check ([decision](#owner-decision-on-december-9-2026)). Nothing in
the population (BC seeds 20260760–20260783, plans r42–r65) was trained before the freeze. This is approach (b) of
`progress.md` Next Task 2 (improve c3 from the owner's November 28
play-test), which the owner chose on December 8 after closing the
[card-entropy comparison](EDGER_CARD_ENTROPY_COMPARISON.md#owner-decision-december-8-2026)
at its dose screen. The owner set two requirements:

1. Before any training, verify that the scripted opponent gets materially
   better spell trades against live c3 than the existing opponents do.
2. Then a paired comparison tests whether the trained policy gives up fewer
   profitable spell targets in held-out matches while keeping its match
   strength.

Every figure below is read from saved outputs (`PB`, `CP` and `CE`'s unused
plans) by `~/edge_royale-runs/20261208-stack-punisher-design.noindex/figures.py`.

## Summary

- **Today's opponents spell c3's stacks at a loss.** Against live c3 the
  retired v1's Arrows take 3.08 elixir of troop value per cast and the
  heuristic's 2.90 (cost 3); their Fireballs take 3.01 and 2.57 (cost 4). Per
  game, their spells take back 0.51 and 4.03 elixir less troop value than they
  cost. c3's training saw only these two opponents, so stacking cost it little.
- **Training opponent: a stack punisher.** It wraps each training opponent:
  whenever Arrows or Fireball is in its hand and affordable, and the best cast
  on the other side's troops is worth at least the spell's cost plus a margin m,
  it casts there. Otherwise the base bot plays unchanged. It lives only in the
  training harness (`scripts/`), never in the shipped game.
- **Opponent check first (requirement 1).** Live c3 plays the wrapped retired v1
  and heuristic on the baseline's seeds at m = 1 and m = 2. The smallest m at
  which both opponents beat their base by a set bar continues; if neither m
  does, the comparison stops and returns to the owner.
- **Comparison (requirement 2).** 24 parent pairs (`CE`'s unused population).
  Arm A is the measured recipe, and arm B is the same with every training
  opponent wrapped. The endpoints are the match score with the −0.05 margin
  and the profitable spell-target share of the child's troops in held-out
  matches.
- **A warning from the record:** across the 12 runs of c3's recipe, runs that
  stacked less tended to play weaker (correlation +0.86 between the stacking
  share and the match score). The three least-stacked runs were the three
  weakest, and two of them spent their elixir spamming Arrows rather than on
  troops. Less stacking can come from fewer troops rather than better
  spacing, so the match margin carries much of the weight here.
- **No child is a candidate.** If (b) carries, the next step is a candidate
  campaign design with the punisher mix.
- **Cost:** about 7 hours local, including the opponent check (about 5
  minutes), which runs first and can stop everything.

## What the record shows

### Today's opponents trade at about cost or below

c3 on the baseline's development seeds (`PB`, 200 pairs per opponent). Troop
value is the playstyle diagnostics' measure: each troop hit is worth its
card's elixir per unit times the share of its max HP the spell removed. The
net trade is casts per game × (value per cast − cost), summed over both
spells; tower damage is left out.

| Opponent | Arrows a game | Value per Arrows cast | Fireballs a game | Value per Fireball | Net troop trade a game | c3's score |
| --- | --- | --- | --- | --- | --- | --- |
| Retired v1 | 3.38 | 3.08 | 0.80 | 3.01 | −0.51 | 0.917 |
| Heuristic | 3.89 | 2.90 | 2.54 | 2.57 | −4.03 | 0.960 |
| Aggressive | 1.09 | 0.15 | 0 | — | −3.10 | 0.895 |

The heuristic aims only at enemy positions and midpoints of nearby pairs,
casts when its own score (damage, kills, tower chip, minus cost) passes a
threshold, and spends Fireball on towers as well (48 tower damage per cast).
The retired v1 chooses among every tile with its learned v1 policy (its troop
placements use the legacy shortlist).

### c3's training saw only these opponents

c3's plan gave 624 of 768 pairs to the retired v1 and 144 to the heuristic.
The unused plans r42–r65 have the same mix: 14,726 retired-v1 and 3,706
heuristic pairs (133–183 heuristic pairs per plan). So the recipe already
trains against both opponents' spells, which trade at about cost against c3.

### Stacking went with strength in c3's recipe

The stacking share below is the mean of the Arrows and Fireball
profitable-target shares of the candidate's troops: the share of
once-a-second samples at which the best cast of that spell on its living
troops, over every tile, is worth at least its cost. It is averaged over the
retired v1, the heuristic and aggressive. c3's is 0.196.

- Over the 12 `CC` runs (`CP`, 1,200 games each): mean 0.164, SD 0.026,
  range 0.109–0.196. c3 is the most stacked.
- Its correlation with the primary score is +0.86. The three least-stacked
  runs (c1 0.109, c12 0.124, c4 0.149) are the three weakest (0.779, 0.834,
  0.818). c4 and c12 cast Arrows at almost nothing and deploy 34.5–35.3 cards
  a game against 24.2–30.3 for the rest; across the 12 runs the share's
  correlation with deployments per game is −0.63.

So in this recipe, less stacking came with weaker play, probably partly
because elixir went to Arrows rather than troops (troops on the board are not
measured directly). The comparison can only show whether a punishing
opponent lowers stacking **while** keeping strength; the share alone does not
mean better play.

## The opponent: stack punisher

`punish:<base>`, for base `edger` (the retired v1, as the harness plays it)
or `edger_heuristic`, with a margin m. It is a training and evaluation
opponent only, in `scripts/`. No file under `src/` imports it. It is not a
bot level, benchmark baseline or player-facing option, and the shipped game,
`selectBotDecision` and the benchmark gate do not change.

- **When it decides:** at each of the base bot's decision ticks (both bases
  decide every tick, with the one-tick delay).
- **Rule:** for each of Arrows and Fireball that is in its hand with enough
  elixir, find the best cast on the other side's living troops over every tile
  centre of the arena, at their current positions. This is the playstyle
  diagnostics' `bestSpellCast`, extended to return the tile; towers are left
  out. If the best value is at least the spell's cost + m, cast that spell at
  that tile. If both qualify, take the larger value − cost (Arrows on a tie).
  Among equal tiles, take the first in the arena's tile order.
- **Otherwise the base bot decides, unchanged**, its own spells included. The
  delay roll and the bot's random stream are used exactly as before, so with m
  = ∞ the wrapped bot plays the base bot's games exactly.
- **Aim is at current positions.** Arrows lands 0.8 s after the cast and
  Fireball travels at 10 tiles a second after 0.3 s, so moving troops may
  leave the radius. The check measures value **at impact**, so poor aim fails
  the check rather than reaching training.

The rule reads only engine state (troop positions and HP, its own hand and
elixir), like the scripted bots.

## Opponent check (before any training)

- **Games:** the promoted c3 artifact (`26a56150…`), deterministic, learned
  cadence, on `PB`'s seed plan, development set, 200 pairs, against
  `punish:edger` and `punish:edger_heuristic` at m = 1 and m = 2 (four
  evaluations). First, the unwrapped retired v1 and heuristic are replayed and
  must equal `PB`'s games exactly (action-stream and final-state hashes);
  otherwise stop and report.
- **Bar ("materially better"), per wrapped opponent
  against its own base in `PB`:**
  - its Arrows troop value per landed cast, pooled over all its Arrows casts,
    at least 1.0 elixir above its base's (retired v1: at least 4.08;
    heuristic: at least 3.90); and
  - its net troop trade per game at least 2.0 elixir above its base's (retired
    v1: at least +1.49; heuristic: at least −2.03). This second part stops a
    rule that casts the same spells less often from passing on per-cast value
    alone.
- **Rule:** take m = 1 if both wrapped opponents pass; otherwise m = 2 if both
  pass; otherwise stop and return to the owner. The smaller m comes first
  because it casts more often, so it punishes more stacks.
- **Reported, choosing nothing:** the override's own casts per game and value
  per cast, Fireball's per-cast value, tower damage per cast, c3's score
  against each wrapped opponent, and c3's stacking share. Every evaluation
  must pass its repeat and legality checks, with 0 illegal attempts by
  either side.
- The check plays only live c3, which is outside the comparison's
  population.

## Question

Does training against opponents that punish stacking make the trained policy
give up fewer profitable spell targets in held-out matches, at a match cost
below 0.05?

## Design

### Treatment

`train-arm --opponent-mix stack-punish --punish-margin m*` (new; the default
mix stays `plan`): every training pair plays its plan opponent wrapped, so
`punish:edger` for the plan's retired-v1 pairs and `punish:edger_heuristic`
for its heuristic pairs. The plan, its seeds and its allocation draws are
unchanged. m* comes from the opponent check. The mix and m are recorded per
arm, in checkpoints and in each collected pair's opponent label. Neither can
change within an arm or across a resume.

**Why wrap both opponents** rather than put the
punisher only in the heuristic's slot (about 20% of pairs): wrapping keeps
each opponent's troop play and changes only its spell punishment, in every
training game. With one slot, about four in five games would be unchanged,
and those games already contain spells at about cost.

### Population

- **24 pairs (see Size), on `CE`'s unused population:** BC seeds
  20260760–20260783 with `FR`'s BC command (`bc --seed <s> --epochs 6` on the
  v4 subset cache), each through `initialize-full-grid`, and plans r42–r65.
  Nothing in it was trained. `CE` read only its seed values (the seed ledger),
  and no document or run reports any output from it. On December 8 the owner
  asked to keep its artifacts and seeds in `CE`.
- **Arm A (control):** the measured recipe, as in `CC` and `CE`: learned
  cadence, `full` loss, reward v1, plan mix, 24 iterations × 32 pairs (1,536
  updates), torch seed 20260926, full grid.
- **Arm B:** the same, with `--opponent-mix stack-punish --punish-margin m*`.
- **Built-in checks:**
  - A and B start from the same parent (checksums).
  - Before the freeze, on an out-of-population parent (`FR`'s r6 parent through
    `initialize-full-grid`, plan r6), arm B with m = ∞ must reproduce arm A's
    iteration-0 games exactly (64 of 64 action-stream and final-state hashes).
    This shows that the wrapper changes nothing but its spells.
  - Before the freeze, arm A on c3's parent and plan (`CC`'s `b0-s20260750`,
    r32) must again end on c3's final weights exactly, from the new source.
  - Every training and evaluation game has 0 illegal attempts by either side.

B's iteration-0 games differ from A's by design (different opponents), so the
tenth comparison's "iteration 0 equal" check does not apply.

### Evaluation

Held-out matches: each final child, deterministic, learned cadence, on the
development seeds of the baseline's plan (disjoint from every training plan),
200 pairs (400 games) against each of the **unwrapped** retired v1, heuristic
and aggressive, 1,200 games a child, as in the tenth comparison. c3, the `CC`
runs and the card-entropy screen children are directly comparable on these
seeds.

Also, descriptive only: 200 pairs against
`punish:edger_heuristic` at m*, on the same seeds as the check, so c3's check
games are the reference. It is arm B's training opponent, not a held-out one.

Every evaluation must pass its repeat and legality checks.

### Endpoints

n pairs, two-sided 95% t intervals with n − 1 df.

- **Match (primary):** d = B − A in the primary score, the equal-weight mean of
  the three held-out opponents' scores. Against the −0.05 margin: "within
  margin" if the lower bound is above −0.05, "beyond margin" if the upper
  bound is below −0.05, otherwise "cost unresolved". The eighth comparison's
  direction and size labels are reported too.
- **Stacking (required to carry):** v = A − B in the
  stacking share (the mean of the Arrows and Fireball profitable-target shares
  of the child's troops, equal-weighted over the three held-out opponents;
  c3 0.196). v is "punishers reduce it" if its lower bound is above 0, "control
  lower" if its upper bound is below 0, and otherwise "unresolved".
- **Descriptive, no labels** (per child, per arm, and paired):
  - each spell's profitable-target share, mean best value and the most troops
    one Arrows reaches;
  - deployments per game, by card, troops and spells apart (to see whether a
    lower share comes from fewer troops);
  - the troop value the opponents' spells take per cast and per game;
  - card use: hand shares, the clog share, spell casts and their value per
    cast;
  - sameness: first-play and first-three distinct counts and modal shares,
    tile entropy per card, the west-lane share;
  - each opponent's score, and the score and stacking share against the
    punisher;
  - policy diagnostics, and per iteration the training games' results by
    opponent;
  - **where a change in stacking comes from** (added December 12, 2026, before
    the freeze, at the owner's request): paired B − A intervals of troop
    deployments per game (fewer troops); spell casts per game and troop value
    per Arrows cast (spell spam); the most troops one Arrows reaches, and the
    stacking change that troop deployments do not explain at arm A's
    least-squares slope of the stacking share on troop deployments across its
    children (spacing). The diagnostics do not count troops on the field, so
    spacing is inferred, not measured.

### Decision (fixed before output)

- **Carry (b)** if d is "within margin" and v is "punishers reduce it", after
  the validity checks. Carrying means the next step is the design of a
  candidate campaign with the punisher mix. That needs the campaign tooling to
  accept it (`CANDIDATE_RECIPE` refuses any other mix today), fresh
  provenance, a selection rule, the full evaluation and the owner's promotion
  decision.
- v "punishers reduce it" with d "cost unresolved": do not carry. Report it;
  a larger follow-up needs its own design.
- d "beyond margin": do not carry, and report the trade-off.
- v "unresolved" or "control lower": training against the punisher at m* does
  not reduce stacking. Report it; the owner chooses what comes next (for
  example the value-based card-use proposal, or the sameness comparison).
  The report words the two apart (December 12): "unresolved" means this
  sample does not show a reduction, which is not evidence of no effect;
  "control lower" means the control stacked less.
- **Every outcome:** no child is a promotion candidate, and every export stays
  `diagnostic_only_not_promotable`. c3 stays live.

### Failures

As in the eighth to tenth comparisons:
- an infrastructure failure gets one retry with identical settings;
- a collapse or non-finite stop is a recipe outcome, scored with the last good
  actor;
- an engineering-invalid child (parity, illegal action, nondeterminism) blocks
  the carry decision and the favourable labels;
- a missing primary score or stacking share makes the result incomplete, with
  no labels;
- no run is removed or replaced for its score.

Added December 12, 2026, before the freeze ([owner
decision](#owner-decision-on-december-12-2026)):
- every child needs an explicit parity result for its own model: none after
  the infrastructure retry makes the result incomplete, and a failed parity
  makes the child engineering-invalid even if its list omits it;
- a legality or repeatability refusal is an engineering finding, not an
  infrastructure failure: the evaluation is not retried, and a refusal in
  any attempt stays recorded.

### Size

Planning figures (noncentral t, two-sided α = 0.05; `figures.py`).

**Match.** Same recipe, margin and size as the tenth comparison's design, so
its figures hold. At 24 pairs, d's half-width is 0.024 with the eighth
comparison's paired SD (0.058), and a treatment that costs nothing is "within
margin" with probability 0.98 (0.82 at the sixth's SD of 0.082).

**Stacking.** The share's SD between independent runs is 0.026 (`CP`), so v's
SD lies between about 0.026 (strong pairing) and 0.037 (none). Chance that v
is "punishers reduce it":

| True v | 12 pairs, SD 0.026 | 12 pairs, SD 0.037 | 24 pairs, SD 0.026 | 24 pairs, SD 0.037 |
| --- | --- | --- | --- | --- |
| 0.01 | 0.23 | 0.14 | 0.44 | 0.25 |
| 0.02 | 0.68 | 0.41 | 0.95 | 0.72 |
| 0.03 | 0.95 | 0.73 | 1.00 | 0.97 |
| 0.04 | 1.00 | 0.93 | 1.00 | 1.00 |

A v of 0.02 is about a tenth of c3's share. Like the clog share, this
measure's spread comes mostly from a few runs (c1, c12, c4), so it is far from
normal.

**Selected size: 24 pairs**, the population `CE` prepared: a
reduction of a tenth (v = 0.02) resolves with probability 0.72–0.95 at 24
pairs and 0.41–0.68 at 12. 12 pairs (BC seeds 20260760–20260771, plans
r42–r53) cost about 2.5 hours less.

### Cost

| Stage | 24 pairs | 12 pairs |
| --- | --- | --- |
| Opponent check (2 replays of `PB`, 4 evaluations) | about 5 min | about 5 min |
| Wrapper equivalence (m = ∞) and reproduction of c3 | about 15 min | about 15 min |
| BC parents (about 3 min each) | about 72 min | about 36 min |
| Arms (about 7 min each, two at a time; the wrapper's cost is measured in the preflight and assumed at most 20%) | about 200 min | about 100 min |
| Held-out evaluations (1,200 games, about 1.5 min each) | about 72 min | about 36 min |
| Punisher evaluations (400 games, about 0.5 min each) | about 24 min | about 12 min |
| `npm test`, preflight and analysis dry run | about 15 min | about 15 min |
| **Total, local only** | **about 7 hours** | **about 4.5 hours** |

The `train-arm` and BC times are from `CC` and `CE`, the evaluation time from
the pilot.

## Before freezing

- **Code, with tests:**
  - the punisher in a `scripts/` module (no import from `src/`), with
    `bestSpellCast` extended to return the tile. Tests show that it picks
    the best tile by hand computation on constructed boards, breaks ties as
    stated, casts only affordable spells in hand, and that its casts are
    always accepted by the engine;
  - with m = ∞ the wrapped bot plays the base bot's games exactly, including
    its random stream;
  - `evaluate --opponent punish:<base> --punish-margin m`;
  - `train-arm --opponent-mix stack-punish --punish-margin m`, recorded and
    fixed per arm and across a resume, and refused by the candidate recipe;
  - the shipped bots, `selectBotDecision` and the benchmark gate unchanged.
- `PYTHON=/usr/local/bin/python3 npm test` on this host.
- **The opponent check**, which sets m* or stops the comparison.
- The wrapper equivalence and the reproduction of c3, both outside the
  population, and a fresh run of `CE`'s seed ledger, since plans r42–r65
  must still miss every seed used since December 3.
- A dry run of the analysis on synthetic results covering every label and
  decision path.
- One `FROZEN.txt` binding the plan, runner, analysis, source, parents' BC
  command, m* and inputs, before any comparison output.

## What it does not test

- When Giant and the spells are worth playing: the value-based card-use
  proposal, which the owner kept separate on December 8. Card use is reported
  here.
- Opening and lane sameness (a later comparison, after (b)), play-time
  sampling, or the reward.
- Better-aimed punishers (leading moving troops), other margins, or a
  punisher with its own troop play.
- Play against humans, more than 1,536 updates, or the production learner.

## Decision on December 8, 2026

1. Wrap both the retired v1 and the heuristic in arm B, preserving the plan's opponent allocation.
2. Require each wrapper to improve on its own base by at least 1.0 elixir of troop value per landed Arrows cast and 2.0 elixir of combined net spell trade per game. Choose the smallest common passing margin from 1 and 2. Stop before training if neither qualifies.
3. Use all 24 pairs from the unused entropy-comparison population. Keep the −0.05 match-score margin.
4. Give Arrows and Fireball equal weight in the held-out stacking endpoint. Apply the paired interval rules for both match strength and stacking before carrying the treatment forward.
5. Evaluate every child against the wrapped heuristic at the selected margin and report those results descriptively.

## Opponent check result (December 9, 2026)

**Stop: no margin passes for both opponents.** By the rule above the
comparison returns to the owner before any training. Run `PU` =
`~/edge_royale-runs/20261208-stack-punisher.noindex/` (`check/check.json`,
`check/breakdown.json`).

- **Valid.** The unwrapped retired v1 and heuristic replayed `PB`'s 400 games
  each exactly (action-stream and final-state hashes and points). Every
  evaluation passed its repeat and legality checks, with 0 illegal attempts by
  either side and no cast the engine refused.
- **Bar** (all of the opponent's landed spells, against its own base in
  `PB`):

| Opponent | Arrows value per landed cast (bar) | Net troop trade a game (bar) | Passes |
| --- | --- | --- | --- |
| Retired v1 (base) | 3.08 | −0.51 | — |
| `punish:edger`, m = 1 | 2.87 (4.08) | −1.31 (+1.49) | no |
| `punish:edger`, m = 2 | 2.99 (4.08) | −0.98 (+1.49) | no |
| Heuristic (base) | 2.90 | −4.03 | — |
| `punish:edger_heuristic`, m = 1 | 2.72 (3.90) | −4.57 (−2.03) | no |
| `punish:edger_heuristic`, m = 2 | 2.77 (3.90) | −4.35 (−2.03) | no |

Wrapping made both opponents' spell trades slightly worse, not better.

**Why (descriptive, chooses nothing; `check/breakdown.py`).** The
punisher's own casts are the ones it chose; the base's are the rest of the
opponent's landed casts.

- **The punisher's own casts gain, but less than they aimed for.** Its Arrows
  land 3.64–4.34 elixir of troop value (0.57–1.19 a game), its Fireballs
  3.88–4.81 (0.23–0.59 a game), so its own casts net about +0.9 elixir a
  game (0.86–0.90). At the decision the same casts were worth 4.94–5.57 (Arrows) and
  6.35–7.24 (Fireball). Aiming at current positions loses 1.1–1.5 elixir an
  Arrows cast and 2.3–3.1 a Fireball by impact (Fireball travels).
- **The base bot's own spells got worse and stayed about as frequent.** The
  opponent's Arrows casts a game barely changed (3.37–3.41 against 3.38 for
  the retired v1; 3.79–3.80 against 3.89 for the heuristic). The base's
  remaining Arrows land 2.34–2.66 a cast against 2.90–3.08 unwrapped, and its
  Fireballs 2.00–2.45 against 2.57–3.01. Most likely the punisher takes the
  best stacks and the base then spends its spells on weaker targets, so the
  punisher's casts displace the base's rather than adding to them.
- **c3's score and stacking did not change.** Its score against the wrapped opponents is
  0.915–0.920 (retired v1 unwrapped 0.917) and 0.965 (heuristic 0.960). Its
  stacking share (mean of the Arrows and Fireball profitable-target shares) is
  0.178–0.189, against 0.179 and 0.185 unwrapped.

**What the owner can choose** (each needs its own design or decision):

- **A redesigned punisher, checked the same way before any training.** It
  would aim at each troop's position at impact rather than at the decision,
  and be the opponent's only spell caster, so its casts add to the base's play
  rather than displace its spells. An upper bound, not evidence: if every
  punisher cast landed its decision-time value and the base cast no spells,
  the retired v1 wrapper at m = 1 would net about +3.5 elixir a game and land
  about 4.9 a cast. But removing the base's spells also removes their tower
  damage and changes the opponent beyond punishment. c3's unchanged score
  suggests stacking may cost it little even against a better punisher.
- **Leave (b)** and design the value-based card-use proposal, or the
  sameness comparison.

The comparison's population (BC seeds 20260760–20260783, plans r42–r65) is
still unused. The wrapper equivalence on `FR`'s r6 parent, the reproduction
of c3, the seed ledger, the analysis dry run and the freeze were not run,
because the check comes first and stopped the comparison.

## Owner decision on December 9, 2026

1. Commit the wrapper, its tests and the stopped-check write-up locally on
   `edger-v2-accumulated` (done: `5601ad3`). The run outputs stay in `PU`.
2. Approve one redesigned opponent check, and keep training gated. The
   unwrapped replays matched `PB` exactly, so the baseline is trustworthy. The
   first wrapper's own casts earned about 0.9 elixir a game, but troops moved
   before impact and the base bots kept spending spells on weaker targets.
   That justifies aiming at impact time and giving the wrapper sole control of
   the spells. The first wrapper never made stacking more costly, so c3's
   steady score says little about a wrapper that does.
3. Use the same 200 development pairs and the existing pass rule: both
   opponents must clear both bars at the same margin, the smallest passing
   margin from 1 and 2.
4. Report spell frequency and tower damage beside the gate metrics, because
   suppressing the base bots' spells can improve the troop trade while
   weakening tower pressure.
5. If the redesign passes, run the outstanding pre-training checks before
   using any of the 24 pairs. If it fails, close the stack-punisher approach
   and design the value-based card-use comparison next; the near-absence of
   Giant, Arrows and Fireball from c3's play is its concrete target.

## Redesigned opponent check (fixed December 9, 2026, before any of its games)

### The redesigned punisher

`evaluate --opponent punish:<base> --punish-margin m --punish-variant
impact-sole`. The decision ticks, the margin rule, the troop-only value and
the tie-breaks (the larger gain, Arrows on a tie, the first tile in arena
order) are the December 8 punisher's. Two things change:

- **Aim at impact.** Each tile's value is computed on the other side's
  troops, with their positions and HP at the moment that cast would land:
  Arrows 16 ticks after the cast tick, Fireball 6 ticks plus its travel from
  the caster's nearest living tower (10 tiles a second, rounded to ticks), as
  the engine schedules them. The troops come from a copy of the engine
  stepped forward with no further action, so the forecast is exact unless
  someone plays before impact (mostly c3), a troop deploys on the impact tick
  itself, or another spell lands on the same tick. The match stops if a
  cast's impact tick differs from the engine's schedule, or if the live
  troops ever differ from the forecast while nobody has played.
- **Sole spell caster.** The base bot chooses from its legal plays with
  Arrows and Fireball removed, so every spell the opponent casts is a
  punisher cast. When the punisher does not cast, the spells stay in the
  base's hand. At m = ∞ the opponent casts no spells, so "m = ∞ plays the
  base bot's games" holds only for the December 8 punisher, which stays the
  default and unchanged.

`train-arm` refuses `--punish-variant`: this variant is an evaluation
opponent until its check passes.

### Games

Live c3 (`26a56150…`), deterministic, learned cadence, on `PB`'s seed plan,
development set, 200 pairs (400 games), as on December 9:

- **Validity replays first.** The unwrapped retired v1 and heuristic must
  equal `PB`'s games exactly, and the December 8 punisher at m = 1 against
  both bases must equal `PU`'s games exactly (action-stream and final-state
  hashes and points). This shows the new code leaves the base bots and the
  first punisher unchanged. Otherwise stop and report.
- **Check:** `punish:edger` and `punish:edger_heuristic`, variant
  `impact-sole`, at m = 1 and m = 2 (four evaluations).
- Every evaluation must pass its repeat and legality checks, with 0 illegal
  attempts by either side.

### Bar and rule (unchanged)

Per wrapped opponent, against its own base in `PB`: Arrows troop value per
landed cast at least 1.0 above the base's (retired v1: 4.08; heuristic: 3.90),
and net troop trade per game at least 2.0 above the base's (retired v1:
+1.49; heuristic: −2.03). Under sole control both are the punisher's own
casts. An opponent with no landed Arrows fails. Take m* = 1 if both opponents
pass at m = 1, otherwise m* = 2 if both pass at m = 2. If neither margin
passes, stop: (b) closes and the value-based card-use comparison is designed
next (decision 5).

### Reported (chooses nothing)

- **Spell frequency:** casts per game by spell, against the base's in `PB`.
- **Tower damage:** the spells' tower damage per game, and the opponent's
  total tower damage and crowns per game against c3 (from the final tower HP),
  against the base's in `PB`.
- **Forecast:** value per cast as forecast and at impact; the share of landed
  casts whose impact value equals the forecast.
- c3's score and stacking share; the opponent's deployments per game and the
  share of time its hand holds each spell; the number of games the two wrapped
  opponents play identically (the retired v1 scores actions with the
  heuristic's prior, so without spells they often play the same game).

### After the check

- **Pass:** the outstanding pre-training checks run before any of the 24
  pairs. Arm B would then play this variant, which needs `train-arm` support,
  and the design's m = ∞ wrapper-equivalence check cannot hold for it (at
  m = ∞ it removes the base's spells), so a replacement check is needed.
- **Fail:** (b) closes (decision 5).

## Redesigned opponent check result (December 9, 2026)

**Pass: m* = 1.** Both wrapped opponents cleared both bars at m = 1 (and at
m = 2). Under decision 5 the outstanding pre-training checks come next,
before any of the 24 pairs. Run `PR` =
`~/edge_royale-runs/20261209-stack-punisher-redesign.noindex/`
(`check/check.json`; source `21547ba`).

- **Valid.** The unwrapped retired v1 and heuristic replayed `PB`'s games
  exactly (400/400 each), and the December 8 punisher at m = 1 replayed
  `PU`'s (400/400 against each base). So the new code leaves the base bots
  and the first punisher unchanged. Every evaluation passed its repeat and
  legality checks with 0 illegal attempts by either side. No forecast
  diverged from the live engine, and every cast landed on the tick the
  punisher forecast.
- **Bar** (every landed opponent spell is the punisher's):

| Opponent | Arrows value per landed cast (bar) | Net troop trade a game (bar) | Passes |
| --- | --- | --- | --- |
| Retired v1 (base, `PB`) | 3.08 | −0.51 | — |
| `punish:edger` impact-sole, m = 1 | 4.98 (4.08) | +4.93 (+1.49) | yes |
| `punish:edger` impact-sole, m = 2 | 5.59 (4.08) | +3.61 (+1.49) | yes |
| Heuristic (base, `PB`) | 2.90 | −4.03 | — |
| `punish:edger_heuristic` impact-sole, m = 1 | 4.92 (3.90) | +4.40 (−2.03) | yes |
| `punish:edger_heuristic` impact-sole, m = 2 | 5.57 (3.90) | +3.21 (−2.03) | yes |

**Spell frequency and tower damage** (decision 4; per game against c3;
reported, chooses nothing). Troop plays are card plays minus spell casts
(for the bases, minus landed casts, so they may be a few hundredths high).

| Opponent | Arrows | Fireball | Spell tower damage | Total tower damage | Crowns | Troop plays | c3's score (95% paired bootstrap) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Retired v1 (base) | 3.38 | 0.80 | 84 | 2,451 | 0.46 | 23.4 | 0.917 [0.890, 0.943] |
| `punish:edger`, m = 1 | 1.97 | 0.51 | 21 | 2,961 | 0.61 | 27.4 | 0.802 [0.763, 0.843] |
| `punish:edger`, m = 2 | 1.18 | 0.20 | 11 | 2,796 | 0.56 | 25.9 | 0.855 [0.820, 0.888] |
| Heuristic (base) | 3.89 | 2.54 | 193 | 2,351 | 0.36 | 20.3 | 0.960 [0.940, 0.978] |
| `punish:edger_heuristic`, m = 1 | 1.81 | 0.45 | 19 | 3,049 | 0.55 | 27.1 | 0.858 [0.825, 0.890] |
| `punish:edger_heuristic`, m = 2 | 1.09 | 0.15 | 11 | 2,974 | 0.54 | 26.4 | 0.878 [0.845, 0.910] |

- **Tower pressure rose rather than fell.** At m = 1 the spells' tower
  damage fell by 63 and 174 a game, but the opponents' total tower damage on
  c3 rose by 510 and 698 a game, and their crowns from 0.46 and 0.36 to 0.61
  and 0.55. The elixir no longer
  spent on low-value spells goes to troops: about 4 (retired v1) and 7
  (heuristic) more troop plays a game at m = 1.
- **The redesigned opponents are clearly stronger against c3.** c3 lost 79
  and 57 of 400 games at m = 1, against 33 and 16 unwrapped; its score fell
  by 0.115 and 0.10. Some of that is punished stacking and some is the extra
  troops; this check does not separate them.
- **The forecast is accurate.** All 1,511 landed Arrows casts at m = 1 took
  exactly their forecast value, as did 381 of 386 landed Fireballs (forecast
  6.03 a cast, landed 6.03). The rare misses are c3 playing, or a deploy or
  spell resolving, before a Fireball lands.
- **The two wrapped opponents often play the same game:** 176 of 400 at
  m = 1 and 177 at m = 2 (unwrapped, 1 of 30 in a smoke run). Without spells
  the retired v1, which scores plays with the heuristic's prior, often
  chooses the heuristic's troop plays. A stack-punish arm B would therefore
  train against less varied opponents than arm A.
- c3's stacking share against the wrapped opponents is 0.165–0.184 (0.179 and
  0.185 unwrapped). c3 does not learn here; the share only describes the
  games. The opponents now hold Arrows 78–85% and Fireball 93–96% of the time
  (unwrapped 48–56% and 70–90%), since only a punisher cast spends them.
- Each evaluation took about 20 seconds (7 workers); the forecast adds little
  to the cost of a game.

**Before any of the 24 pairs** (the design's "Before freezing", adjusted for
this variant):

- `train-arm` must play the variant (it refuses it today), recorded and fixed
  per arm like the margin, and refused by the candidate recipe.
- The design's wrapper-equivalence check (arm B at m = ∞ reproduces arm A's
  iteration-0 games) cannot hold for this variant, because at m = ∞ it still
  removes the base's spells. It needs a replacement that shows the arm plays
  the intended opponent.
- The reproduction of c3 from the new source, a fresh run of `CE`'s seed
  ledger, the comparison's analysis with its dry run on synthetic results,
  and one `FROZEN.txt`.

## Pre-training checks (December 9, 2026)

**Passed; only the freeze is left.** Run `PS` =
`~/edge_royale-runs/20261209-stack-punisher-comparison.noindex/` (`plan.md`
restates the rules with this run's settings; `README.md`; source `ddb223a`).
Everything ran outside the population, and nothing in it has been trained.

- **`train-arm` plays the variant** (`abda3f2`): `--opponent-mix
  stack-punish --punish-margin m --punish-variant impact-sole`, recorded
  beside the margin, fixed across a resume and refused without the mix. The
  candidate recipe refuses the mix, so it refuses the variant too.
- **A defect, found and fixed** (`ddb223a`). The first attempt, from
  `abda3f2`, stopped at its first wrapped arm. A collection's summary refused
  to pool the punisher's casts over the plan's two opponent bases, and every
  real iteration mixes them; the tests had run one pair per iteration. The
  December 8 punisher's training path had the same defect. The summary now
  pools bases (`bases`, `by_base`; an evaluation's single base is reported as
  before), and the integration test adds a two-base iteration. The first
  attempt is kept as it ran (`PS/attempt-1-abda3f2/`), and every check below
  was rerun from `ddb223a`.
- **Replacement for the wrapper-equivalence check** (`preflight/wrapper/`;
  `FR`'s r6 BC parent through `initialize-full-grid` and plan r6, outside the
  population; one 32-pair iteration per arm):
  - the December 8 punisher at m = ∞ played arm A's 64 games exactly, with
    the same episode bodies and the same update, so the stack-punish training
    path changes nothing by itself;
  - arm B as the comparison runs it (impact-sole, m = 1) recorded the mix,
    margin and variant in the arm status, collection, every episode and
    header, and the learner metrics. It played every pair's plan opponent
    wrapped on arm A's seeds and sides (60 of 64 games differ from A's), with
    the base as critic stratum and 0 illegal casts. Its 40 Arrows and 3
    Fireballs were the opponents' only spells, and each landed its forecast
    value;
  - a second run reproduced it exactly (64/64 games, bodies and update).
- **The runner checks every pair the same way** (in place of the design's
  iteration-0 identity, since arm B's games differ by design): both arms
  start from the same actor (`initial.json` and `initial.pt` checksums) and
  play the same iteration-0 seeds and sides, with B playing each of A's
  opponents wrapped. In every iteration, A plays the plan's opponents and B
  each of them wrapped at m* with the variant and 0 illegal casts. A failure
  is an instrument failure.
- **Cost.** Arm B's collection took 0.58 of arm A's rollout time: without
  spells to score, the base bots consider fewer plays, and the forecast adds
  little. Game length and training rows were about the same (3,178 against
  3,243 ticks a game, 2,175 against 2,220 rows), so B's updates see about as
  much data as A's.
- **Reproduction of c3** (`repro/`, from `ddb223a`): exact, 1,536/1,536
  games and 24/24 iterations' weights, ending on c3.
- **Seed ledger** (a fresh run of `CE`'s, `ledger.log`): passed. The
  regenerated r42–r65 equal `CE`'s byte for byte; their 18,432 training
  seeds appear nowhere among 297,036 recorded seeds; no BC parent or `bc_seed`
  uses 20260760–20260783 (two corpus match records hold 20260765 and
  20260773 as match seeds, as in `CE`).
- **Analysis and dry run** (`analyze.py`, `dryrun/`): 25 synthetic cases
  drive every label and decision path of this design (decision order:
  blocked, no reduction, beyond margin, cost unresolved, carry), including a
  child trained at another margin or against the December 8 punisher, which
  is an instrument failure. Passed.
- **Runner smoke** (`smoke/`, not evidence; `CE`'s runner was never run,
  and this one adds new checks and the punisher evaluation): `run.py` end to
  end on two parents outside the population (`FR`'s r6 parent and a fresh BC
  parent of seed 20260797), 2 iterations × 2 pairs, 2 evaluation pairs. Both
  pairs passed the same-start and plan checks; arm B of the first was killed
  in its second iteration and resumed; every child recorded its arm's
  opponent settings, passed parity, and completed its four evaluations
  (including impact-sole `punish:edger_heuristic` at m = 1) with 0 illegal
  attempts; and the analysis ran. Passed.
- `config.json` (`make-config.py`) takes m* = 1 from `PR/check/check.json`,
  checked against `PR/SHA256SUMS`.

**For the owner before the freeze.** These follow from the redesign and
differ from the December 8 design, so they are listed rather than taken as
approved:

1. **Arm B's opponents are the redesigned punisher at m* = 1**, which is
   clearly stronger than the training opponents: c3 scored 0.10–0.12 lower
   against it. Arm B therefore trains against both a stacking punisher and
   stronger opponents, and the comparison cannot separate the two. The
   stacking endpoint v measures the result either way.
2. **Less varied opponents:** the two wrapped opponents played the same game
   against c3 in 176 of 400 pairs, so arm B effectively meets fewer distinct
   opponents than arm A.
3. **Checks replaced:** the m = ∞ equivalence by the wrapper check above, and
   the runner's iteration-0 identity by the same-start check.
4. **Descriptive addition:** each child is also evaluated against
   `punish:edger_heuristic` at m* (chooses nothing; the design's descriptive
   evaluation, with the variant).
5. **Estimated time: about 7 hours local, as designed** ([Cost](#cost)).
   The design allowed arm B up to 20% more than arm A; the measured
   collection cost is lower. The c3 reproduction (24 iterations) took
   4.5 minutes on this host.

On the owner's go-ahead: one `FROZEN.txt` (plan, runner, analysis, config,
`make-config.py`, ledger, parity script, dry run, source and inputs), then
`run.py`.

## Owner decision on December 12, 2026

1. Approve the redesigned comparison at m* = 1, all 24 pairs, the replacement
   checks (the wrapper check and the same-start check) and the descriptive
   evaluation against `punish:edger_heuristic`.
2. Accept the stronger and less varied opponents as part of arm B's combined
   training treatment. The comparison can establish whether the recipe
   improves Edger's behaviour while keeping its strength; which part of it
   causes that can wait.
3. Before freezing, require explicit parity passes for all 48 children, and
   make sure a retry cannot clear a legality or determinism failure. Add
   regression tests for both and rerun the affected pre-training checks.
4. Then freeze and run the full comparison locally, with the endpoints and the
   −0.05 margin unchanged. Report whether reduced stacking comes from better
   spacing, fewer troop deployments or spell spam.
5. No promotion, and no change to live c3.

### Fixes before the freeze (December 12, 2026)

A decision review earlier that day showed both defects on synthetic data:
`analyze.py` carried with 0 of 48 parity reports, and `run.py`'s `evaluate`
returned a clean evaluation when a refusal was followed by a successful
retry. In `PS` (`plan.md` and `README.md` record them):

- **`run.py`:** `evaluate` does not retry an evaluation refused by its
  repeatability or legality check, and a refusal in any attempt stays
  recorded. The new `parity_check` accepts only an explicit report for the
  child's own model, never retries a failed one, and records none after the
  infrastructure retry as missing.
- **`analyze.py`:** a missing parity report makes the result incomplete (no
  labels); a failed parity makes the child engineering-invalid even if its
  list omits it; the report words v "unresolved" (this sample does not show a
  reduction, which is not evidence of no effect) apart from "control lower";
  and a descriptive section shows where a change in stacking comes from
  ([Endpoints](#endpoints)). Endpoints, margin and decision order are
  unchanged.
- **Tests:** the dry run grew from 25 to 32 cases (missing and unflagged
  parity, a refused primary evaluation, both no-reduction wordings, the
  mechanism section), and new runner checks (`dryrun/runner_checks.py`, 16)
  drive `run.py`'s `evaluate`, `parity_check` and `final_child` with a
  scripted step, then whole synthetic comparisons through `analyze.py`,
  including a refusal that a retry would clear and no parity report for any
  of the 48 children. Both pass. With the December 9 logic restored in a
  copy, 5 runner checks and 3 dry-run cases fail, each a wrong carry.
- **Runner smoke rerun** (`smoke-2/`, outside the population; `smoke/` keeps
  December 9's): passed. Both pairs passed the same-start and plan checks,
  the killed arm resumed, and every child passed explicit parity and
  completed its four evaluations on the first attempt. It reproduced
  December 9's smoke: the same BC parent, scores and analysis, and final
  models equal apart from `training.dataset_checksum`, which covers the
  episode headers' paths.
- `config.json` is unchanged byte for byte; `SHA256SUMS` was refreshed
  (4,319 files).

### Freeze

`FROZEN.txt` (220 files: `plan.md`, `run.py`, `analyze.py`,
`make-config.py`, `config.json`, `ledger.mjs`, `parity.mjs`, both dry runs,
`inputs/`, `seeds/`, `repo-commit.txt`, `source-base.txt` and `source/` at
`ddb223a`) was written and verified before any population output. `run.py`
started at 01:29 local on December 12, 2026, detached (`PS/runner.pid`,
`PS/runner.log`), and passed its own freeze check. The result is
[below](#result-december-12-2026).

## Result (December 12, 2026)

**(b) is not carried: the punishers reduce stacking, but the match cost is
unresolved against the −0.05 margin** (the [decision](#decision-fixed-before-output)'s
"cost unresolved" rule). A larger follow-up needs its own design, and the
owner chooses what comes next. No child is a promotion candidate, every
export stays `diagnostic_only_not_promotable`, and c3 stays live.
`PS/analysis.md` has every table.

**Run.** `run.py` ran from 01:29 to 05:32 local on December 12 (about 4
hours, against the 7 planned and the 12-hour cap), and `shasum -a 256 -c
FROZEN.txt` passed after it. All 48 children trained 1,536 updates on their
first attempt (none collapsed, stopped early or resumed) and passed explicit
parity for their own models on the first attempt. All 192 evaluations (144
held-out, 48 against the punisher) completed on the first attempt, with no
refusal and no illegal action. The result is complete, with no
engineering-invalid child.

**Endpoints** (n = 24, two-sided 95% t):

| Endpoint | A | B | Mean [95% t] | Label |
| --- | --- | --- | --- | --- |
| d = B − A, primary score | 0.8437 | 0.7779 | −0.0658 [−0.1097, −0.0220], SD 0.1039; median −0.0604; B above A in 6 of 24 | A better; size unresolved; **cost unresolved** |
| v = A − B, stacking share | 0.1528 | 0.1240 | +0.0287 [+0.0126, +0.0448], SD 0.0381; B lower in 17 of 24 | **punishers reduce it** |

- B scored lower against the retired v1 (−0.084 [−0.134, −0.034]) and the
  heuristic (−0.096 [−0.148, −0.044]); against aggressive the change is
  unresolved (−0.017 [−0.060, +0.025]). Against `punish:edger_heuristic`
  B also scored lower (−0.061 [−0.104, −0.018]) and stacked less (−0.026
  [−0.040, −0.013]).
- d's SD (0.104) is wider than the [design](#size) planned for
  (0.058–0.082). One pair weighs most: B-r59 scored 0.283 against A-r59's
  0.745 (d −0.463). It trained and evaluated normally, so it counts. Without
  it (descriptive, not the rule) d is −0.0486 [−0.0753, −0.0219], which still
  crosses −0.05, so the outcome does not depend on it.
- At this run's mean and SD, an interval wholly beyond −0.05 would need about
  170 pairs, about 7 times this run.

**Where the stacking reduction comes from** (descriptive, no labels; the
owner's question). Not from fewer troop deployments or spell spam; it is
consistent with better spacing.

- **Fewer troop deployments: no.** A deployed 25.69 troops a game and B
  25.67 (−0.02 [−1.91, +1.87]). At arm A's slope (−0.0138 of stacking share
  per troop deployment a game), troop deployments explain +0.0003 [−0.026,
  +0.026] of the change.
- **Spell spam: no.** B cast fewer Arrows a game, not more (1.14 in A, 0.96
  in B; −0.17 [−1.45, +1.10]), and neither arm cast Fireball in evaluation.
  The heaviest Arrows users look alike in both arms (three children at
  6.8–7.0 casts a game in A, three at 6.4–6.6 in B). Troop value per Arrows cast did not change (−0.01 [−1.37, +1.35],
  over the 10 pairs in which both children cast Arrows).
- **Spacing: consistent.** The most troops one Arrows reaches fell from 1.78
  to 1.62 (−0.156 [−0.236, −0.077]). The stacking change that troop
  deployments do not explain is −0.029 [−0.055, −0.003], about all of it
  (−0.0287). The diagnostics do not count troops on the field, so this is
  inferred: B's troops were less often within one spell's reach of each
  other. That could be spacing in position or in time (troops deployed apart
  rather than together); the data cannot separate the two. Placement did not
  become more varied: tile entropy was flat or slightly lower for every troop
  (mini P.E.K.K.A −0.091 [−0.181, −0.0001]), and the west-lane share did not
  change (+0.039 [−0.101, +0.179]).
- The opponents' spells took less troop value from B: 9.25 to 8.26 elixir a
  game (−1.00 [−1.97, −0.02]); the opponents cast 0.17 fewer Fireballs a game
  ([−0.27, −0.07]).
- The [Summary](#summary)'s warning (less stacking from fewer troops, as in
  c3's weakest runs) does not describe this result: B deployed as many troops
  and did not spam more Arrows, yet played weaker.

**Training (descriptive).** B's training-game points, against the wrapped
opponents, trailed A's at every iteration (at the last, 0.51 against 0.63
versus the v1 and 0.58 against 0.78 versus the heuristic). The punishers'
Arrows casts per training game rose from 0.41 at the first iteration to 1.10
at the last.

## Owner decision on December 14, 2026

- **Closed; no larger follow-up of (b).** Stacking fell by 0.029, but the
  match score fell by 0.066, and the interval crosses the −0.05 margin with
  or without B-r59. Resolving it would take about 170 pairs, about 7 times
  this run, with the mean already past the margin.
- **Next: design the value-based card-use comparison** (`progress.md` Next
  Task 2). A treatment that rewards the value of a spell or Giant play
  addresses whether Edger recognizes when those cards are worth playing,
  which (b) leaves open. It needs its own written design, a pre-set
  endpoint, the match gates and the owner's approval before any training,
  on fresh BC seeds and plans: this comparison's population (BC seeds
  20260760–20260783, plans r42–r65) is spent.
- c3 stays live. Nothing is promoted, and every export stays
  `diagnostic_only_not_promotable`. The punisher
  (`scripts/edger-stack-punisher.mjs`) and its `evaluate` and `train-arm`
  options stay unchanged as diagnostic tooling; `PS` stays in the local run
  directory.

## Validation

- December 12, 2026 (the comparison, run `PS`, Node v26.13.1): from `PS`,
  `EDGER_FROZEN_NODE="$HOME/.local/bin/node" caffeinate -is
  /usr/local/bin/python3 -I -u run.py` (complete, `DONE`, about 4 hours);
  then `shasum -a 256 -c FROZEN.txt` (220 files, passed) and, after
  refreshing it, `shasum -a 256 -c SHA256SUMS` (83,599 files, passed). No
  repo code changed, so `npm test`, the benchmark and the browser smoke were
  not run.
- December 12, 2026 (fixes and freeze, run `PS`, Node v26.13.1):
  `/usr/local/bin/python3 -I -B dryrun/dryrun.py` (32 cases, passed);
  `/usr/local/bin/python3 -I -B dryrun/runner_checks.py` (16 checks,
  passed); `/usr/local/bin/python3 -I make-config.py`;
  `EDGER_FROZEN_NODE="$HOME/.local/bin/node" caffeinate -is
  /usr/local/bin/python3 -I -u run.py smoke-2` (passed); `shasum -a 256 -c
  FROZEN.txt` and `shasum -a 256 -c SHA256SUMS` (passed). Then `run.py`,
  detached. No repo code changed, so `npm test`, the benchmark and the
  browser smoke were not run.
- December 9, 2026 (pre-training checks, run `PS` =
  `~/edge_royale-runs/20261209-stack-punisher-comparison.noindex/`, source
  `ddb223a`, Node v26.13.1): `PYTHON=/usr/local/bin/python3 npm test`:
  323/323, including the two-base `train-arm` iteration in
  `tests/edger-stack-punisher.test.js` (committed as `ddb223a`). Then
  `repro/run.sh` and `/usr/local/bin/python3 -I check.py` in `repro/`
  (passed); `preflight/wrapper/run.sh` and `/usr/local/bin/python3 -I
  check.py` in `preflight/wrapper/` (passed); `node ledger.mjs` (passed);
  `/usr/local/bin/python3 -I dryrun/dryrun.py` (25 cases, passed);
  `/usr/local/bin/python3 -I make-config.py`; and the smoke,
  `EDGER_FROZEN_NODE="$HOME/.local/bin/node" caffeinate -is
  /usr/local/bin/python3 -I -u run.py smoke` (passed). `PS/SHA256SUMS`
  covers the run's files.
- December 9, 2026 (redesign): `PYTHON=/usr/local/bin/python3 npm test`:
  323/323 pass, including the impact-sole tests in
  `tests/edger-stack-punisher.test.js`.
- December 9, 2026 (redesign): redesigned opponent check,
  `~/edge_royale-runs/20261209-stack-punisher-redesign.noindex/check/run.sh`
  (from `source/`, a `git archive` of `21547ba`; Node v26.13.1; about 3
  minutes), then `/usr/local/bin/python3 -I check.py` in `check/`.
- December 9, 2026: `PYTHON=/usr/local/bin/python3 npm test`: 318/318 pass,
  including the new punisher tests (`tests/edger-stack-punisher.test.js`,
  `tests/test_edger_v2_cadence.py`, the candidate recipe's refusal in
  `tests/edger-candidate-campaign.test.js`).
- December 9, 2026: opponent check, `~/edge_royale-runs/20261208-stack-punisher.noindex/check/run.sh` (from
  the source snapshot `source/`: base `4698442` plus `source.patch`; Node
  v26.13.1; about 3 minutes), then `/usr/local/bin/python3 -I check.py` and
  `/usr/local/bin/python3 -I breakdown.py` in `check/`.

Design (December 8), docs only. Figures:
`/usr/local/bin/python3 -I figures.py` in
`~/edge_royale-runs/20261208-stack-punisher-design.noindex/` (reads `PB`'s
and `CP`'s evaluation files and the `training_opponents` lists of `CE`'s plans
r42–r65; writes `figures.json`; `SHA256SUMS` covers 4 files).
