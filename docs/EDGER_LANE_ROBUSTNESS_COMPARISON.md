# Sixteenth comparison: training against opposite-lane pressure — closed at Stage 1 (December 25, 2026)

**Status: closed by the owner on December 25, 2026 at its predefined Stage 1
stopping rule ([decision](#owner-decision-after-stage-1-december-25-2026)).**
- Stage 1 ran on December 23 and failed three of its five gates
  ([result](#stage-1-result-december-23-2026)). The pilot was not built or run,
  and nothing was trained.
- c3 stays live. Its lane weakness is known and unresolved.
- **The design's original exposure diagnosis is superseded** by Stage 1. It is
  kept below and [marked](#superseded-training-never-lines-the-opponent-up-against-the-learners-lane).
- The 36 preserved pairs (BC seeds 20260830–20260865, plans r66–r101) stay
  untrained. Only their training-seed values were read, only to avoid them.

The design was approved with revisions on December 23
([decision](#owner-decision-on-december-23-2026)).

Run `LR` = `<runs>/20261223-lane-robustness.noindex/`. The design as frozen
before any code is `LR/design/design-frozen.md`; later edits to this file add
results and decisions, mark what is superseded, and do not change a rule. The
background figures come from
`<runs>/20261223-lane-robustness-design.noindex/figures.py`, and the power
figures from `LR/design/power.py`. Neither ran a game.

## Owner decision after Stage 1 (December 25, 2026)

1. **The sixteenth comparison is closed at its predefined Stage 1 stopping
   rule.** The pilot and Stage 3 are not built or run, and no second setting is
   tried. Their sections below stay as a record only.
2. **c3 stays live, and its lane weakness is recorded as known and unresolved.**
   In shipped play on the live side it scores 0.146 [0.128, 0.164] lower when a
   scripted bot's habit points at the lane c3 does not open in
   ([evaluation](EDGER_EXPLOITABILITY_EVALUATION.md#lane)). The cause is not
   established, and no treatment is chosen.
3. **Further lane-training work is paused.** Training closer to deterministic
   gameplay is kept as a future research direction. It needs its own design and
   approval, and that design is not started.
4. **Preserved:** all 36 fresh pairs stay untrained, and the pilot's 200 fresh
   deals (`LR/seeds/stage2-deals.json`) stay unplayed. Every exclusion and
   promotion gate stays.
5. **The human play-test stays deferred** until there is a promising candidate
   to compare with c3.
6. **The Stage 1 tooling, tests, design, result and this record are committed
   locally** on `edger-v2-accumulated` and not pushed.
7. **The original exposure diagnosis is marked as superseded** by the Stage 1
   findings ([below](#superseded-training-never-lines-the-opponent-up-against-the-learners-lane)).

## Owner decision on December 23, 2026

1. **Treatment approved:** the 50% lane-pressure mix with the fixed 30-second
   re-aiming rule. No parameter search.
2. **Stage 1 keeps all its gates** and adds two directional checks:
   neglected-lane pressure must arrive in the neglected lane more than the
   ordinary bot's attack does, and the sampled learner must score lower
   against it than against the ordinary bot.
3. **Endpoints stay pooled over the two sides,** and red and blue are reported
   separately. The live red side must show a positive weaker-matchup
   improvement against the trained bots, in the pilot and in Stage 3.
4. **Missing troop openers and openers that differ across matched games** are
   defined before the freeze ([rules](#which-matchup-is-weaker)). Every game is
   kept, and these cases are reported.
5. **Stage 3 keeps** the resolved improvement against aggressive and the guard
   against the lane-switching strategy.
6. **Stage 3, if approved separately, uses 36 newly generated pairs.** The
   preserved plans' seed values may be read only to exclude overlaps.
7. **The limits of the power figures are stated,** and power is recomputed from
   the pilot's own spread before Stage 3 is requested
   ([below](#what-the-power-figures-can-and-cannot-say)).

The pilot returns to the owner whatever it shows. A failed Stage 1 returns at
once. Local only, no push, no engine or runtime change, and every exclusion and
promotion gate stays.

## Stage 1 result (December 23, 2026)

**Stop: the pressure never took hold.** The aimed bots barely changed where
their attack arrived, and the sampled learner scored the same against them.
14,400 sampled games on 100 fresh deals, 12 models, plus 1,200 check games.

| Gate | Required | Result (mean of 12 models, 95% interval) | |
| --- | --- | --- | --- |
| 1. Instrument | no illegal play; switched off, identical games | none; 1,200 of 1,200 identical | met |
| 2. Alignment, neglected − busy | at least +0.20 | +0.020 [+0.013, +0.028] | **not met** |
| 3. Score, busy − neglected | at least +0.03, interval above 0 | +0.003 [−0.024, +0.031] | **not met** |
| 4. Alignment, neglected − ordinary | above 0 | +0.017 [+0.011, +0.023] | met |
| 5. Score, ordinary − neglected | above 0 | −0.005 [−0.023, +0.013] | **not met** |

| Mean of both bots and sides | Neglected-lane aim | Busy-lane aim | Ordinary bot |
| --- | --- | --- | --- |
| Learner's score | 0.730 | 0.734 | 0.726 |
| Attack arriving in the neglected lane | 0.387 | 0.367 | 0.370 |

Neither bot and neither side passes gate 2 or 3 alone. Every game had a troop by
the learner. There was no retry, and an independent recomputation agrees.

### Why it failed (post hoc, decides nothing)

- **Against a sampling learner, these bots hardly have a lane habit.** They
  attack where the learner is active. The v1 sends 70% of its attack left when
  the learner invests mostly left, and 40% when it invests mostly right.
  - Averaged over the two sides, the v1 attacks left 54% of the time and the
    heuristic 60%. Against c3 as shipped it was 71% and 79%.
  - So mirroring the whole bot could move at most 0.07 (v1) or 0.21
    (heuristic) of its attack, against 0.44 and 0.58 before. The aim switched
    as designed, but it was steering something that was mostly gone.
- **Most of the attack lands in the learner's busy lane anyway,** about 63% of
  it. It then has troops there, whichever way the bot leans.

### What it does and does not show

- **This treatment would have been close to a placebo.** Its games would have
  looked almost like today's, so the pilot could not have tested the idea.
- **It does not show that a sampling learner is safe from opposite-lane
  pressure.** The pressure was not delivered.
- **It corrects the draft's diagnosis.** The draft said training never lines
  the opponent up against the learner's lane. It does, by chance, in about half
  of the games. Against the ordinary bots, the learner scores 0.089 lower
  [0.060, 0.117] when its first troop is on the lane the bot does not favour
  (12 of 12 models). The recorded games had hidden this.
  - That is a comparison between games, not between matched versions, so the
    hand and the situation may explain part of it.
  - If it holds, **training already contains games where this weakness costs
    points,** and the learner still keeps it. More exposure alone is then an
    unlikely cure.
- **c3's weakness itself is unchanged:** +0.146 on the live side, in shipped
  play.

## Questions for the owner after Stage 1

Answered December 25, 2026
([decision](#owner-decision-after-stage-1-december-25-2026)): 1 yes; 2 as
recommended, with lane training paused and no design started; 3 yes.

1. **Close the sixteenth comparison here?** Recommended: yes. The fixed rule is
   to stop, with no second setting.
2. **What next for the lane weakness?** Recommended: leave c3 as it is and
   record the weakness as known. The
   [listed alternative](#alternatives-considered) is to train closer to
   deterministic play. The result fits it: the bots' lane habit appears in
   shipped play and mostly vanishes in sampled play. But it changes how every
   training game is collected, and no treatment since the eighth comparison has
   been carried. If you want to continue, I would start with a document-only
   design whose first stage again needs no training.
3. **Commit the Stage 1 tooling, tests and this record locally?** Recommended:
   yes, not pushed.

## Summary

This and the sections below are the approved design, kept as it was frozen. The
only later change is that the exposure diagnosis is marked as superseded.

- **The problem.** c3 opens in one lane and mostly stays there. Bots whose
  habit points at its other lane take 0.13 more match points from it than the
  same bots mirrored (0.976 → 0.844, both sides).
- **Training against "bots that attack both lanes equally" would probably do
  nothing.** The Stage 1 write-up suggested it, but the records speak against
  it:
  - Training already plays both sides of every deal, so it already shows both
    lane habits equally.
  - **Superseded by Stage 1
    ([why](#superseded-training-never-lines-the-opponent-up-against-the-learners-lane)):**
    ~~In training the learner samples its moves, and it opens in either lane
    about half the time. A bot with a fixed habit cannot line up against it.~~
- **The treatment: opponents that aim at the lane the learner is neglecting.**
  In half of the training pairs, the usual bot re-aims every 30 seconds at the
  lane where the learner has just invested less. The other half stay as they
  are, to protect the stronger matchup.
- **Success means the weaker matchup improves.** The lane gap itself is
  reported and never counts, because it can shrink by getting worse.
- **Three stages, each able to stop the line:**

  | Stage | Question | Time, local |
  | --- | --- | --- |
  | 1. Exposure check, no training | Does the learner lose to this pressure while it is sampling? If not, training cannot teach it. | about 1 hour |
  | 2. Pilot, 12 pairs | Does the weaker matchup improve in deterministic play? | about 3 hours |
  | 3. Comparison, 36 new pairs | Is the gain real, general and free of a strength cost? | about 10 hours |

- **The main risk:** the learner improves while sampling, but the shipped
  deterministic policy does not. That happened with the entropy bonus and the
  trade reward. No training treatment tested from the eighth comparison on has
  been carried forward.

## What the records show

### The weakness is in the matchup c3 already trained on

"Weaker matchup" means the bot's lane habit points at the lane the model does
**not** open in. "Stronger" means it points at the opening lane.

| c3's score (1,000 deals a cell) | Weaker | Stronger |
| --- | --- | --- |
| Retired v1: other side / live side | **0.853** / 0.753 | 0.979 / 0.950 |
| Heuristic: other side / live side | **0.909** / 0.903 | 0.997 / 0.966 |
| Aggressive (never trained on): other side / live side | 0.849 / 0.796 | 0.986 / 0.975 |

- **The bold cells are matchups that training contained.** They are the
  ordinary v1 and heuristic on the other side of the board, which is half of
  all training games. c3 still scores 0.09–0.13 lower there.
- **How it loses:** both sides win their own race. c3 takes the tower in its
  opening lane in 93–97% of weaker games, but its other tower falls in
  61–89%, against 0–5% in stronger games.
- **The recipe shares it.** In the 32 control children that open in one lane,
  the gap is +0.134 ± 0.020. In the 12 campaign runs that produced c3 it is
  +0.118 ± 0.046.

### Superseded: "Training never lines the opponent up against the learner's lane"

> **Superseded on December 25, 2026 by the
> [Stage 1 findings](#stage-1-result-december-23-2026). Do not cite this
> section as the cause of the lane weakness.** This was the draft's exposure
> diagnosis: because the learner samples in training, no bot is ever set against
> the lane it is neglecting, so it never learns to defend that lane.
>
> | The draft assumed | Stage 1 found |
> | --- | --- |
> | Training never lines the bots up against the learner's lane. | It does, by chance. The learner opens on the lane the bot does not favour in about half of the games, and 37% of the ordinary bots' attack arrives in the lane it is neglecting. |
> | The bots keep a fixed lane habit in training. | Against a sampling learner the habit mostly vanishes: 54% (v1) and 60% (heuristic) of the attack goes left, against 71% and 79% in shipped play. |
> | So adding that exposure should teach the learner to defend. | Not supported. The learner already scores 0.089 [0.060, 0.117] lower in the games where it opens on the lane the bot does not favour, and still keeps the weakness. More exposure alone is an unlikely cure. |
>
> - **How firm this is:** the opening share and the 37% are from the frozen
>   analysis. The rest is post hoc, and the 0.089 compares different games, not
>   matched ones.
> - **What still stands:** the measurements in the table below. Only the
>   explanation is withdrawn. The real cause is not established.

The draft's text, unchanged:

| | Deterministic play (shipped) | Sampled play (training) |
| --- | --- | --- |
| Share of openings in the model's usual lane | at least 95% (32 one-lane children) | **52%** (22 children, range 41–60%) |
| Weaker-to-stronger gap | +0.134 ± 0.020 | +0.015 ± 0.034 |

- **The sampled gap is not proof that the learner is safe when sampling.** The
  recorded training games are sorted by the child's final opening lane. The
  sampled opener is close to a coin toss, so that sorting would hide a real
  gap. No record shows the learner's own lane in each training game.
- **That is what Stage 1 measures,** and why it comes first.

### Earlier opponent mixes give two warnings

- **Replacing every opponent cost strength.** In the eleventh comparison all
  training bots became punishers. In 21 pairs where both children open in one
  lane, the weaker matchup changed by −0.086 ± 0.062 and the stronger by
  −0.086 ± 0.052. So half of the pairs stay unchanged here.
- **A smaller gap can be a loss.** Over all three bots, that arm's gap moved by
  −0.026 ± 0.040 while both matchups got worse. A gap target could have
  rewarded that, so this design has none.

The snapshot league (eighth comparison) replaced about 38% of pairs with the
learner's own earlier versions. It did not visibly change the gap
(−0.005 ± 0.060) and showed no resolved loss of strength.

## Treatment

**`press:<base>`, a training opponent,** for the two bots that training
already uses (the retired v1 and the heuristic):

- **Aim:** the lane where the learner has deployed less troop elixir over the
  last 30 seconds (600 ticks). It is set at the learner's first troop and read
  again every 30 seconds. A tie changes nothing.
  - Exactly: the reads are at t0, t0 + 600, t0 + 1,200 and so on, where t0 is
    the tick of the learner's first troop. Each counts the full cost of every
    troop card played in the 600 ticks up to and including the read, in the
    real lane of its tile. Spells do not count.
  - Before t0 the bot plays as usual. If the learner never plays a troop, it
    plays as usual all game.
- **How it aims:** when the bot's natural habit points the wrong way, it is
  shown the mirrored board and its chosen tile is mirrored back. This is the
  Stage 1 wrapper (`mirror:<bot>`), switched on and off during the game.
- **Pressure lands on both lanes.** Aiming is a lean, not an order. With its
  habit on c3's other lane, the v1 still sent about half its attack down c3's
  own lane.
- **It uses only visible information:** troops already on the board.

**`train-arm --opponent-mix lane-pressure`:** half of the training pairs play
the wrapped bot, and half play the plan's bot unchanged.
- In each round of 32 pairs, exactly 16 are wrapped: those with the 16
  smallest draws. A pair's draw is a hash of the plan's own schedule seed and
  the pair number, separate from every other random stream. Both sides of a
  pair match.
- Seeds, bot shares, rewards, learner and number of updates stay the same.
- **One setting.** There is no search over the share, the 30 seconds or
  anything else. A failed stage is not followed by another setting.

**What it is not:**
- **Not mirror augmentation.** The learner trains only on games it really
  played, on the real board. Only the opponent's view is mirrored.
- **Not a change to the game.** Everything is in `scripts/`. Nothing under
  `src/` changes: not the engine, the client, the shipped policy or the
  benchmark gate.
- **Not random at runtime.** The opponent's aim follows from the board.
- **No excluded term:** no reward, entropy or value term, and no handcrafted
  override of Edger.

### Alternatives considered

| Alternative | Why not |
| --- | --- |
| Half ordinary bots, half mirrored bots | The records say it changes almost nothing (above; that reasoning is [superseded](#superseded-training-never-lines-the-opponent-up-against-the-learners-lane)). |
| Wrap every opponent | Wrapping every bot cost 0.066 in the eleventh comparison, and it would stop practising the stronger matchup. |
| Add aggressive, which rushes one lane | It is the best held-out test. Training on it would use that up. |
| Train closer to deterministic play (lower sampling temperature, or a deterministic first phase) | It targets the mismatch directly, but it changes how every game is collected. It is the natural next idea if Stage 1 fails, with its own design. |
| Pick a sibling model with a smaller gap | The recipe shares the gap, and c3's weaker matchup is already the best of its 12 runs. |

## Stage 1: exposure check (no training)

**Question:** when the learner samples, as in training, does it lose more to a
bot aimed at its neglected lane than to the same bot aimed at its busy lane?

- **Models:** the 12 campaign runs (c1–c12), already set aside as pilot data.
- **Games:** 100 new deals, both sides, against the retired v1 and the
  heuristic, in three versions: aimed at the neglected lane, aimed at the busy
  lane, and unwrapped. That is 14,400 sampled games.
- **Alignment:** the share of the bot's attack that arrives in the lane where
  the learner has invested less over the last 30 seconds.
  - Attack is the elixir of the bot's troops, each counted once, when it is
    first alive past the river. The learner's investment is read at that tick,
    not at the last aim.
  - Arrivals while the two lanes are level are left out of the share and
    reported.
- **The unit is the model.** Each of the 12 gives one value per version: the
  mean over the two bots, each over 200 games.

**Pass (all five, fixed now):**
1. No illegal play, and the wrapper switched off reproduces the ordinary bot's
   games exactly (all 12 models, both bots, the first 25 deals).
2. Alignment is at least 0.20 higher when aimed at the neglected lane than at
   the busy lane. The recorded habit shift of the v1 was 0.44 and of the
   heuristic 0.58, so this asks for about half.
3. The learner scores at least 0.03 lower against the neglected-lane version
   than against the busy-lane version, with the 95% interval above 0.
4. **Direction only:** mean alignment is higher for the neglected-lane version
   than for the ordinary bot.
5. **Direction only:** the learner's mean score is lower against the
   neglected-lane version than against the ordinary bot.

**Otherwise stop** and return to the owner. If the learner does not lose to
this pressure while sampling, its games carry no signal to learn from. Checks
4 and 5 compare with what training contains today, because pressure that is no
harder than the ordinary bot would add nothing. They read the sign of the
mean; their intervals are reported and decide nothing.

## Stage 2: pilot (12 pairs)

- **Arm A:** the 12 campaign runs as they are. No control is retrained. First,
  c3's run is repeated from the new code and must end on c3's exact weights.
- **Arm B:** the same 12 parents, plans and settings, plus the new mix. In the
  first round, B's unwrapped pairs must replay A's games exactly.
- **All 12 are used, c3 included.** c3 was picked as the best of these runs, so
  leaving it out would flatter arm B.

**Go gate (all must hold; B − A, mean of 12 pairs):**

| Check | Threshold |
| --- | --- |
| Weaker matchup, trained bots | at least +0.03 |
| **Weaker matchup, trained bots, live red side alone** | **above 0** |
| Weaker matchup, held-out bot | at least 0 |
| Stronger matchup | at least −0.03 |
| Overall match score | at least −0.03 |
| Every B child against random, aggressive and defender | at least 0.6 |
| Validity | every child valid, no illegal play |

The three weaker-matchup checks must also hold on
[clear pairs alone](#which-matchup-is-weaker).

**A failed gate stops the comparison.** A pass also returns to the owner. It is
permission to ask for Stage 3, not evidence that the treatment works. The
result against the lane-switching strategy is reported and is not a pilot gate.

## Stage 3: comparison (36 new pairs, separate approval)

- **Population:** 36 newly generated pairs, proposed as BC seeds
  20260866–20260901 and plans r102–r137. They are neither the preserved 36 nor
  the r6–r65 controls. Those controls are cheaper, but the owner called r42–r65
  spent on December 14, and their gap helped motivate this design.
- **Arms:** A is the measured recipe. B adds the new mix. Both arms are
  trained.

### Evaluation (Stages 2 and 3)

Deterministic play, as shipped, on 200 new deals per stage, both sides:

| Opponent | Role |
| --- | --- |
| Retired v1 and heuristic, ordinary and mirrored | The trained bots. They hold one habit all game, unlike the training version, which re-aims. |
| **Aggressive, ordinary and mirrored** | **Held-out opponent.** Neither arm trains on it, and it always rushes one lane. |
| **Aggressive switching lanes every 45 seconds** | **Held-out strategy.** No model has ever played it. |
| Defender and random, 100 deals each | Safety floor |

- **Aggressive is held out from training, not from this design:** its result
  against c3 is known. The lane-switching strategy is new to everyone.
- **The lane-switching strategy** plays its usual lane for the first 45 seconds
  (900 ticks), the other lane for the next 45, and so on by the match clock. It
  does not look at the model.
- **Every endpoint pools the two sides equally.** Red (live) and blue are
  reported beside it, for each arm and for the change.

#### Which matchup is weaker

The label comes from the lane of the model's **first troop**, never from the
score. The bot's habit is its recorded lane, or the other lane when mirrored.
Habit on the opening lane is "stronger"; habit on the other lane is "weaker".

The unit is a **matched pair**: one model, deal and side against the ordinary
bot and against its mirror image. The two habits cover both lanes. So a pair
that opens in one lane gives exactly one weaker and one stronger game.

| The two openers | Rule |
| --- | --- |
| Same lane (a **clear** pair) | One game is weaker and one is stronger. |
| One game has no troop by the model | The other game's lane labels both. |
| Neither game has a troop | No lane exists. Each game counts half in each matchup. |
| Different lanes | No single lane exists. Each game counts half in each matchup. |

- **No game is dropped,** and each counts exactly once in total. Weaker and
  stronger always hold the same deals, sides and bots, so no cell can be empty.
- **Half-counting could flatter a child.** A child that only became less
  consistent would move its weaker score towards its stronger one with no real
  gain. So every requirement on the weaker matchup must hold twice: on all
  games, and on clear pairs alone. If a child has no clear pair for some bot
  and side, the second reading cannot be made and the requirement fails.
- **The two arms are labelled separately.** On one deal, A may open left and B
  right. Each is then scored in its own weaker matchup.
- **Reported for each arm, bot and side:** games without a troop, pairs of each
  kind, how often the arms open in different lanes, and first-troop lanes.

### Endpoints

B − A per pair, two-sided 95% t intervals over the 36 pairs. **All four must
hold to carry the treatment forward,** so no multiplicity correction is needed.
Bots count equally within each endpoint. The overall match score is the usual
one: the ordinary v1, heuristic and aggressive.

| Endpoint | Requirement |
| --- | --- |
| **1. Weaker matchup, trained bots** (primary) | Lower bound above 0, and mean at least +0.03. **On the live red side alone, mean above 0.** |
| **2. Weaker matchup, held-out aggressive** | Lower bound above 0 |
| **3. Stronger matchup, all three bots** | Lower bound above −0.05, and not a resolved loss (upper bound not below 0) |
| **4. Overall match score,** the existing gate | Lower bound above −0.05 |

Endpoints 1 and 2 must also hold on clear pairs alone.

**Any of these also blocks it:**
- a resolved loss to any single ordinary bot;
- a resolved loss to the lane-switching strategy;
- a B child below 0.6 against random, aggressive or defender.

**Reported, deciding nothing:** the lane gap, tower losses by lane, openings
and lane shares, card and spell use, stacking, c3 on the same deals, and
training scores by aligned lane.

### Why a smaller gap cannot qualify by itself

| Weaker matchup | Stronger matchup | Gap | Carried? |
| --- | --- | --- | --- |
| +0.06 | 0 | shrinks | Yes, if the other endpoints hold |
| +0.06 | +0.06 | unchanged | Yes, if the other endpoints hold |
| 0 | −0.06 | shrinks | **No:** endpoints 1 and 3 fail |
| +0.05 | −0.05 | shrinks a lot | **No:** endpoint 3 fails |
| +0.06, trained bots only | 0 | shrinks | **No:** endpoint 2 fails |
| +0.06 pooled, but none of it on the live red side | 0 | shrinks | **No:** endpoint 1 fails |
| +0.06 only because openers became inconsistent | −0.06 | shrinks | **No:** endpoints 1 and 3 fail |

### If it carries

Nothing is promoted. The next step would be a candidate campaign with its own
design and approval, under every existing promotion gate, unchanged: 800
champion games, the heuristic floor, 0.65 against each weak bot, the frozen
league, 10,000 safety games, replay checks and `npm run bot:bench`.

**A better recipe does not guarantee a better c3.** c3 scores 0.873 in the
weaker matchup on the development deals, and the average campaign run 0.812.
A candidate would have to beat c3's own weaker matchup.

## Stopping rules

- **Each stage stops on its own rule,** and returns to the owner.
- **No interim looks, added deals, added pairs or second setting.**
- **An instrument failure stops the stage with no result read:** an illegal
  play, a game that does not reproduce, or a failed reproduction of c3.
- **Failures are handled as in earlier comparisons.** An infrastructure failure
  gets one identical retry. A collapsed child is kept and scored. A missing
  result makes the comparison incomplete. No run is replaced for its score.

## Statistical power

The pair-to-pair spread is the main uncertainty. The high case is the eleventh
comparison's (0.105 overall, 0.136 in the weaker matchup). The low case scales
it to the eighth's (0.058 and 0.076).

**Stage 3, 36 pairs:** the smallest true change found with an 80% chance is
0.036 (low) to 0.066 (high) in the weaker matchup.

| True effect | Pilot says go (low / high) | Stage 3 carries (low / high) |
| --- | --- | --- |
| None | 0.06 / 0.15 | under 0.01 |
| Weaker matchup +0.03 | 0.47 / 0.41 | 0.37 / 0.10 |
| Weaker matchup +0.05 | 0.80 / 0.60 | 0.91 / 0.36 |
| Half the gap closed (+0.065) | 0.91 / 0.71 | 0.97 / 0.57 |
| +0.05 against trained bots only | 0.44 / 0.38 | 0.03 / 0.02 |
| Weaker +0.05, stronger −0.05 | 0.14 / 0.25 | under 0.01 / 0.02 |

- **It rarely carries a bad treatment, but it can miss a good one.** If the
  spread is high, even closing half the gap carries only 57% of the time.
- **The live-red-side requirement costs little:** at most 0.04 in the pilot and
  under 0.01 in Stage 3, even if red and blue changes are unrelated.
- **Stage 1** passes with a chance of 0.63–0.91 at a true sampled gap of 0.05,
  0.95 or more at 0.08, and at most 0.02 at no gap. The two directional checks
  do not change these figures if the ordinary bot sits halfway between the two
  aimed versions.

#### What the power figures can and cannot say

They are planning figures, not predictions:
- **The spread is borrowed.** It comes from 21 pairs of a different treatment
  (punishers against every opponent), and only pairs that open in one lane.
  This treatment may vary more or less.
- **It was measured on other games.** Those records hold only ordinary bots, so
  each model's weaker matchup came from one side of the board per bot. No
  record holds the red and blue changes of one pair, so their link is assumed.
- **21 pairs measure a spread loosely:** the true value could be 0.77 to 1.44
  times the observed one. The link between endpoints is as loose.
- **Every pair is assumed to gain the same average amount,** with bell-shaped
  noise. A treatment that helps some runs a lot and collapses others has less
  power than shown.
- **Clear pairs, collapsed children, parity failures and the safety floor are
  not modelled.** Each can only lower the chance of carrying.

**After the pilot, and before Stage 3 is requested, power is recomputed:**
- It uses the pilot's own spreads and links between endpoints, for the same
  fixed true effects as the table.
- It is given at the observed spread and at both ends of its 95% range (0.71 to
  1.70 times, because 12 pairs measure a spread even more loosely).
- **The pilot's own gain is not used as the true effect.** A pilot that passes
  a gate overstates its effect on average.
- It is reported whatever the pilot shows.

## Expected cost

Local only. No AWS and no money.

| Step | Time |
| --- | --- |
| **Stage 1:** wrapper, sampled evaluation, tests and checks | 30–45 min of my time |
| 14,400 sampled games | about 20 min |
| **Stage 2:** training option, tests, repeating c3 | about 40 min |
| 12 arms, two at a time | about 1 h |
| Evaluation of 24 models, 3,200 games each | about 1 h 15 min |
| **Stage 3:** 36 BC parents | about 40 min |
| 72 arms, two at a time | about 5.5 h |
| Evaluation of 72 models | about 3.5 h |
| **Total** | **about 4 h to the pilot result, then about 10 h** |

Times come from the eleventh comparison and the exploitability run. The
wrapped v1 took about 20% longer per game there, and half the games use it.

## Before each stage is frozen

- **Code only when its stage is approved and reached.** The training option is
  not written unless Stage 1 passes.
- **Tests:** the aim rule on hand-made boards; no illegal plays; switched off,
  identical games; existing options unchanged byte for byte; a resumed run
  keeps the mix; and the candidate recipe refuses it.
- **A rehearsal of the analysis** on made-up results covering every row of the
  decision tables.
- **New deals and plans** that miss every recorded seed. The preserved plans'
  training-seed values are read for this and are not written anywhere.
- **One `FROZEN.txt` per stage,** written before any result of that stage.

## What it does not test

- **People.** The play-test waits for a promising candidate.
- **Whether c3 becomes less predictable.** It could defend both lanes and still
  open the same way every time.
- **Spells, stacking or card use.** These are reported only.
- **Longer training** than the recipe's 1,536 updates.

## Questions for the owner

Answered December 23, 2026 ([decision](#owner-decision-on-december-23-2026)):
Stage 1 and the conditional pilot approved, the treatment approved, the
resolved held-out gain kept, 36 new pairs if Stage 3 is approved, and seed-only
access to the preserved plans for overlap exclusion.

## Validation of the draft

Docs only, December 23, 2026. No code changed, no games were run and nothing
was trained.
- `/usr/local/bin/python3 -I figures.py` produced every figure above that is
  not cited from another document, from saved outputs of `EX`, `AB`, `PS`, `SL`
  and the November 29 recipe-spread pilot. Nothing in `CV/seeds` was opened.
- "±" is a 95% t half-width over models or pairs. The chances are simulations
  (40,000 draws a cell) with the eleventh comparison's correlations.
