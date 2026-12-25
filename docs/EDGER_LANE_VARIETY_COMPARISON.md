# Fifteenth comparison: opening and lane variety — closed at its fidelity stop (December 23, 2026)

**Status: closed by the owner on December 23, 2026**
([decision](#owner-decision-on-december-23-2026)), at Stage 1's predefined
fidelity stop.
- **December 21, 2026:** the owner approved Stage 1 only, with revisions
  ([decision](#owner-decision-on-december-21-2026)).
- **December 22, 2026:** the revised Stage 1 was frozen and run on c3 and
  the 36 controls.
  - It stopped at the fidelity check: 2 of 43,200 mirrored replays are
    faithful, because the engine is not exactly mirror-symmetric.
  - F was 0.790 [0.776, 0.805], which leaves room.
  - Δ_stay was +0.009 [+0.005, +0.013], "real-board lane better" but
    small.
  - See the [result](#stage-1-result-december-22-2026) and the
    [questions](#questions-for-the-owner-after-stage-1).
- No training code was written and no pilot was run. Nothing is trained or
  promoted, and c3 stays live.
- The 36 preserved pairs (BC seeds 20260830–20260865, plans r66–r101 in
  `CV`) stay untrained and unread. Spell training stays closed.

The draft below keeps its December 21 text, except where the owner's
revisions and the [corrections](#corrections-to-the-draft) changed it.

On December 21, 2026 the owner closed the spell-training line for now
([decision](EDGER_ARROWS_TRAINING_COMPARISON.md#owner-decision-on-december-21-2026))
and asked for this design, with these requirements:
- The objective is meaningful strategic variety within a single
  deterministic policy, while preserving match strength.
- The design must address superficial diversity, from:
  - mirrored placements;
  - arbitrary lane switching;
  - different fixed preferences across trained models.
- It needs:
  - a preliminary diagnostic;
  - a small pilot with a predefined stopping rule;
  - proposed endpoints;
  - statistical power;
  - match-strength safeguards.
- All 36 fresh pairs are preserved. Nothing is implemented or trained before
  the owner approves the design.
- Every existing exclusion stays, and c3 stays live.

The figures below come from earlier records: the evaluations that the
thirteenth comparison's manifest (`AB/manifest.json`) binds for c3 and its 36
control children. They were read with an inline script. No games were run
for this design.

**Where the runs are.** On December 21 the run folders were found on the
external SSD, at `/Volumes/BIWIN/edge_royale/edge_royale-runs/`, and no longer
at `~/edge_royale-runs/`. `CV`'s seeds and ledger for the 36 pairs are intact
there. The older docs and manifests still give `~/edge_royale-runs/` paths.
This doc keeps the short run names (`AB`, `CV`, `SL`, `PS`, `FR`).

## Summary

- **What counts as meaningful.**
  - A deterministic policy's games can only differ where its states differ.
    Variety is meaningful when a choice changes because the strategic
    situation changed, and the change is worth points.
  - The arena is left-right symmetric. Its lanes are at x = 3.5 and 14.5 on
    a board 18 wide, with mirrored bridges and towers.
  - So **in a symmetric state (the opening), which lane to use is not a
    strategic choice.** Any lane is as good as the other. Any rule for
    picking one is a fixed preference or an arbitrary one.
  - **In an asymmetric state it can be a strategic choice:** defend where the
    threat is, support your own push, or attack the damaged tower.
- **The record (descriptive):**
  - 32 of the 36 control children send at least 95% of their first troop
    plays to one lane. **16 favour west and 20 favour east.** Pooled, the
    arm looks balanced (0.44 west), but every child plays one lane.
  - In 35 of 37 models (c3 included), the opener's lane is a fixed function
    of the opener's card.
  - Five children map some opener cards west and others east. A-r42, for
    example, sends a Mini PEKKA opener east and every other opener west. That
    is lane switching with no strategic content.
  - After its fixed west opener, c3's lanes follow the scripted opponents.
    Their lanes flip with the side c3 plays. So much of the lane variety seen
    against the suite comes from the opponents.
- **The test of "state-driven": the mirror test.** At each decision, mirror
  the board and ask the model again.
  - If the lane comes from the board, the troop moves to the other lane.
  - If it comes from a fixed preference, or from something with no spatial
    meaning (card, hand order, timing), the troop stays in the same lane.
  - F, the **lane-follow share**, is the share of asymmetric troop decisions
    at which the lane follows the mirror.
  - None of the three superficial routes can raise F:
    - mirrored duplicates do not enter it;
    - fixed preferences lower it;
    - arbitrary switching lowers it.
- **Treatment (recommended): mirror augmentation in the learner.**
  - Each training game is also learned in mirrored form: mirrored
    observations and tiles, with the same card, delay and rewards.
  - No reward changes, there is no entropy or value term, and the runtime
    does not sample. The runtime and the client do not change.
  - The policy can then keep a lane preference only where the board
    justifies it.
- **Stage 1, the preliminary diagnostic (evaluation only),** as the owner
  revised it on December 21 ([revised Stage 1](#stage-1-preliminary-diagnostic-evaluation-only-as-revised)).
  It runs the mirror test on c3 and the 36 control children, with these
  parts:
  - F as mirror consistency (same card);
  - a check of how exactly the engine plays mirrored games;
  - a slot-order test for arbitrariness;
  - a **reached-state lane comparison.** At decisions the model actually
    reached, the same card at the same depth and delay is played in the
    other lane.
- **Rule for going on (fixed before the run):** all three must hold:
  - mirrored replays are faithful;
  - the controls' mean F is below 0.9;
  - the real-board lane beats its mirror where the controls are
    mirror-inconsistent (Δ_stay).

  Whatever the result, Stage 1 returns to the owner. No training code or
  pilot is started.
- **Stage 2, the pilot:** three children, outside the population (`FR`'s
  r6–r8 parents). It passes only if:
  - at least 2 of 3 close half the gap to full lane-following, without
    becoming more arbitrary;
  - the three children's mean match score is not more than 0.08 below their
    references;
  - every child clears the benchmark gate's 0.6 bar.

  Either way, it returns to the owner before any of the 36 pairs is used.
- **Stage 3, the 36-pair comparison (only after the owner's review).** The
  co-primary endpoints are:
  - **match strength, non-inferior at −0.05;**
  - **f = B − A in F, positive.**

  The carry is blocked by any of:
  - more arbitrariness;
  - lanes worth less than their mirrors;
  - a loss to any single opponent;
  - a failed benchmark bar.
- **Power with 36 pairs:**
  - Non-inferiority at −0.05 holds with a chance of 0.80–1.00 if B is truly
    as strong, and 0.39–0.85 if it is truly 0.02 weaker.
  - An f of 0.05–0.10 is found with an 80% chance.
- **Cost, local only, no AWS:**
  - Stage 1 takes about 3 hours.
  - The pilot takes about 1 hour.
  - Stage 3 takes about 15 hours.

## What counts as meaningful variety

The owner named three ways to get variety without strategy. The record shows
a fourth. Each one has a guard in this design.

| Route to superficial variety | Seen in the record | Guard |
| --- | --- | --- |
| **Mirrored placements.** The same push in the other lane counts as new. | West- and east-favouring children open with the same card at mirrored corners (`mini_pekka@0.5,0.5` against `@17.5,0.5`). | Placement and opening measures are **folded** through the mirror (x → min(x, 18 − x)), and lanes are recorded relative to the first play. F is per decision, so mirrored games cannot inflate it. |
| **Arbitrary lane switching.** The lane depends on something with no spatial meaning. | Five children send some opener cards west and others east, at a state where both lanes are identical. | **F:** a lane that does not follow the mirrored board is not counted. **u:** a decision that changes when only the hand slot order changes is arbitrary. **Lane value Δ:** a lane that is worth less than its mirror is caught. |
| **Different fixed preferences across trained models.** Each child is one-lane, but the children differ. | 16 children favour west and 20 east. The arm-level west share is 0.44, while each child's folded lane bias is 0.24 on average. | Every endpoint is computed **within a child** and compared **within its pair**. Lane shares pooled across children are never a variety measure. Folding makes "always west" and "always east" the same. |
| **Variety that comes from the opponent.** The policy follows a scripted opponent whose own lane habit flips with side. | c3's first three plays went west in all 200 red games against the retired v1 and the heuristic. In the blue games, 152 and 147 went west, then east twice. Against aggressive the sides are reversed. | The mirror test changes only the board, at a fixed decision. Raw lane counts against the suite are reported, not credited. |

**At symmetric states, no lane variety can be strategic.** The opener is
always at a symmetric state: the board is empty and all towers are full.
There, the mirror leaves the state unchanged, so no lane rule can follow it.
This design therefore:
- leaves symmetric decisions out of F;
- reports the opener's lane rule;
- treats opening variety as variety in **card, depth and timing**, which can
  depend on both hands (Edger sees the opponent's hand and queue).

## What the record shows

These reads come from the 1,200 development-seed games (200 pairs against
each of the retired v1, the heuristic and aggressive) that `AB/manifest.json`
binds:
- c3 in `CV/c3-diagnostics-v3/`;
- A-r6 to A-r8 in `CV/screen/eval/`;
- A-r9 to A-r17 in `AB/evals/`;
- A-r42 to A-r65 in `PS/arms/`.

They use each game's recorded plays (tick, card, canonical tile). Lanes are
those of diagnostics v2: canonical x < 9 is west. They are descriptive and
decide nothing.

| Measure (36 controls) | Mean | SD | Range | c3 |
| --- | --- | --- | --- | --- |
| West share of troop plays | 0.436 | 0.251 | 0.189–0.790 | 0.759 |
| Folded lane bias, \|west share − 0.5\| | 0.243 | 0.078 | 0.001–0.311 | 0.259 |
| First troop play west | 0.411 | 0.468 | 0–1 | 1.000 |
| SD of the west share between a child's own games | 0.280 | 0.014 | 0.248–0.314 | 0.288 |
| Lane switches between consecutive troop plays | 0.180 | 0.036 | 0.133–0.279 | 0.175 |
| The same, first 60 s | 0.268 | 0.043 | 0.205–0.382 | 0.258 |
| Distinct first plays (of 1,200) | 5.4 | 0.7 | 5–8 | 6 |
| Modal first play's share | | | 0.295–0.525 | 0.53 |
| Distinct folded first three plays (of 1,200) | 402 | 32 | 368–547 | 380 |
| Primary score | 0.847 | 0.045 | 0.745–0.926 | 0.924 |

- **Fixed preferences differ between children.**
  - 32 of 36 send at least 95% of first troop plays to one lane, 16 west
    and 20 east. That is as in the November 23 campaign, where 7 runs
    favoured west and 5 east
    ([tenth comparison](EDGER_CARD_ENTROPY_COMPARISON.md)).
  - The SD of the west share is about as large between children (0.251) as
    between a child's own games (0.280). So pooling an arm's children would
    show variety that no child has.
- **The opener is a habit of the model, chosen from its hand.**
  - Every model plays its first card at tick 1, in every game.
  - For c3 and the four most balanced children, the opener for a seed and
    side was the same against every opponent (0 of 400 seed-sides differ).
  - The opener's depth is also a habit of each model. 21 of the 36 children
    open mostly in a back corner, and 15 at the river edge (canonical
    y = 14.5).
  - In 35 of 37 models (c3 included), the opener's lane is a fixed function
    of the opener's card:
    - c3 opens west with every card;
    - **A-r13, A-r14, A-r42, A-r52 and A-r62 use both lanes, chosen by
      card.** For example, A-r13 opens Goblins west and Mini PEKKA or Giant
      east. A-r42 opens Mini PEKKA east and every other card west.
  - Those children account for most of the low lane biases (A-r13 0.064,
    A-r14 0.001, A-r42 0.041, A-r52 0.114). Their balance comes from which
    card is in hand, not from the board.
- **Tile counts overstate variety.** Folded, there are 368–547 distinct
  first-three-play sequences in 1,200 games, with the modal one at 2–10%.
  Small tile differences multiply the count, so distinct tiles and tile
  entropy are reported only.
- **After the opener, lanes are not a card habit.** Each of c3's troop cards
  goes west 0.73–0.78 of the time, its overall share. Its later plays follow
  the game: the W-E-E openings above are the opponent's lane habit, seen from
  the other side.
- **Why the scripted opponents flip with side.** The heuristic breaks ties
  between equal towers by id (`getWeakestEnemyTower` in
  `src/ai/botRuntime.js`). `*_crown_left` sorts first, so at equal HP its
  pressure lane is the real board's left lane, x = 3.5, for either side.
  The canonical frame turns blue's view by 180 degrees, so that real lane is
  canonical west for one side and canonical east for the other. The retired
  v1's games show the same pattern; its cause there is not known.
- **What the record cannot show:** whether a lane choice follows the board,
  or whether following it would pay. That needs the mirror test, below.

## Treatment

### Recommended: mirror augmentation (`train-arm --mirror-augment`)

- **What it does.**
  - The learner uses every collected training game twice: as played, and
    mirrored.
  - The mirrored copy has, at every decision, the observation built from
    the mirrored state (never a flipped tensor:
    [corrected](#the-observation-contract) December 21), the same card and
    delay, and the mirrored tile.
  - Its rewards are the same, and the test suite must show that reward v1
    is unchanged by the mirror.
  - Its behaviour log-probabilities are the original sampled log μ(a|s), not
    the draft's log μ(M(a)|M(s))
    ([corrected](#the-v-trace-behaviour-probabilities) December 21). The
    collector records the mirrored observations.
  - The two copies weigh one half each, so the step size does not change.
- **Why it targets the problem.**
  - The policy sees each situation in both orientations, with the same
    outcome. So it cannot keep a lane preference that does not come from the
    board.
  - It is the standard use of a board symmetry in game learning. It adds no
    games, and it changes no reward.
- **What it leaves alone.**
  - At a symmetric state, the two mirror-image tiles get equal training. The
    deterministic argmax then breaks a near-tie, so the opener's lane may
    become a tie decided by small differences.
  - That is still not strategy. F leaves symmetric decisions out, and the
    opener's lane rule is reported, not credited.
- **Its assumption, and the check on it.**
  - A mirrored row says that the mirrored game would have had the same
    outcome. The engine is only nearly symmetric. Several rules break ties by
    entity id or toward the west:
    - two overlapping troops separate in a direction set by their ids
      (`getStableSeparationNormal` in `src/sim/combat.js`);
    - equal targets go to the lower id;
    - a unit exactly on the centre line takes the west bridge
      (`getNearestBridge` in `src/sim/map.js`);
    - a centre-split formation sends the smaller half west;
    - found in Stage 1: the ground clamp tries west offsets first
      ([below](#the-engine-is-not-exactly-mirror-symmetric)), so troops at
      a bridge corner slide differently from their mirror images.
  - The scripted opponents' lane habits are fixed on the real board.
  - Side-swapped pairs already show each opponent's habit in both canonical
    lanes, so the assumption should mostly hold. Stage 1 measures how
    exactly it holds (fidelity), and a fixed rule stops the treatment if it
    does not.
- **Settings:** one, on or off. There is no weight to tune.
- **Recorded and refused like earlier flags:**
  - it is recorded in the status, collections, headers and checkpoints;
  - it is fixed across a resume;
  - the candidate recipe refuses it;
  - it is off by default.

### Considered and not recommended

- **Two-sided lane counterfactual rows.**
  - At a sampled troop decision, the same card would also be played at the
    mirrored tile on a copy of the game. A card-and-tile row would then push
    toward whichever lane returned more.
  - It teaches lane value directly. But it reuses the counterfactual-row
    approach that the owner reserved on December 21 for future spell
    research, and it costs a branch game per training game.
  - Its single-continuation returns are noisy, so it could itself teach
    arbitrary lanes.
- **Mirrored training opponents** (the opponent decides on the mirrored
  board, and its play is mirrored back). This adds nothing. Side-swapped
  pairs already put each opponent's lane habit in both canonical lanes,
  and the record shows c3 meeting both.

### Excluded (existing exclusions and the runtime rule)

- A lane, opening or variety term in the reward. That is a reward change and
  more reward-weight tuning.
- A placement entropy bonus. That is an entropy term.
- Sampling at play time. That is runtime sampling, and it gives up the
  single deterministic policy.
- An opening book, or a lane rule at runtime. Those are handcrafted
  overrides, and they change the runtime.
- A mirror-symmetric network, which would evaluate both orientations at
  runtime. That changes the runtime.
- The spell exclusions stay unchanged: no trade value in the reward, no
  value term, no combined entropy and value terms, and no handcrafted spell
  override.

## Corrections to the draft

The owner asked for two corrections, explained and validated before any
training. A third finding came up while building Stage 1. Nothing here
writes collector or learner code.

### The observation contract

- **The draft said** that the observation of M(s) equals the mirrored
  observation of s in every feature. Mirroring s would mean reversing the
  board columns, negating the x channels and exchanging the west and east
  tower globals.
- **That is wrong at integer x.** A board cell is floor(canonical x).
  - An entity at a non-integer x lands in column 17 − floor(x) both ways.
  - An entity at an integer x = k sits in column k. Under M it is at
    18 − k, in column 18 − k, but the column reversal puts it in column
    17 − k.
  - Both king towers sit at x = 9. M leaves them in column 9, and a
    reversal moves them to column 8. Troops also stop on integer x: an
    Archer at x = 12 broke the first version of the check.
- **The corrected contract.**
  - The mirrored observation is always **built from the mirrored state**:
    obs(M(s)) = `buildEdgerV2Observation(M(s))`. It is never a flip of the
    tensor.
  - The check is that obs(M(s)) equals the reflected tensor of obs(s), with
    these exceptions only: in the row of each entity or pending effect at an
    integer canonical x = k, columns 17 − k and 18 − k. The reflection
    reverses the columns, negates board channels 10, 12, 14 and 16 (velocity
    and target x), and exchanges globals 44↔45, 46↔47, 48↔49, 51↔52, 96↔97
    and 99↔100 (each crown tower's flags, HP and spell-lethal flags).
  - Any other mismatch is an instrument failure. So is any difference
    between the legal tiles at M(s) and the mirrored legal tiles at s.
- **Validated** in two places:
  - `tests/edger-lane-mirror.test.js`. At the opening, exactly the kings'
    4 cells differ. Played states, a destroyed-tower pocket and the legal
    tiles are covered.
  - At every decision of every Stage 1 game.
- **For training, if it is reopened:** the collector would record
  obs(M(s)) from the mirrored state. A tensor flip in the learner would
  teach the wrong king-tower column.

### The V-trace behaviour probabilities

- **The draft said** that the mirrored copy's behaviour log-probability is
  log μ(M(a)|M(s)). That is the collecting model's probability of the
  mirrored action at the mirrored observation.
- **That is wrong whenever μ has a lane habit.**
  - The mirrored row (M(s), M(a)) came from drawing a ~ μ(·|s) at s and
    reflecting it. So the probability that generated it is μ(a|s).
  - Dividing by μ(M(a)|M(s)) weights it as if it had been drawn at M(s),
    which never happened.
  - Take a west habit with μ = 0.7 west and 0.2 east at both s and M(s). A
    sampled west play becomes an east play at M(s). Its ratio is π/0.2
    instead of π/0.7, so it is over-weighted by 3.5 times, and the
    V-trace targets are biased.
- **The correction.** The mirrored copy keeps **the original sampled log
  μ(a|s)** as its behaviour log-probability. The target log π(M(a)|M(s))
  is computed by the learner on obs(M(s)) as usual.
- **Validated** by `MirroredBehaviourProbabilityTest` in
  `tests/test_edger_v2_cadence.py`:
  - **Exact enumeration.** With the sampled denominator, the expected
    importance-weighted reward at M(s) equals the on-policy expectation.
    With the draft's denominator it is off by more than 0.1. With a
    mirror-symmetric μ, both agree.
  - **The learner's own `vtrace_recursion`.** Take a mirror-equivariant π
    and an invariant critic. With the sampled denominator, the mirrored
    copy gets exactly the original's targets, advantages and ratios. With
    the draft's, its ratios and targets differ.
- **Measured:** Stage 1 records the gap g = log μ(a|s) − log μ(M(a)|M(s))
  at the controls' real decisions. That is how far the draft's denominator
  would have been off.

### The engine is not exactly mirror-symmetric

- **The draft listed** these tie rules:
  - id-ordered separation;
  - lower-id targets;
  - the west bridge on the centre line;
  - the centre-split formation.

  It expected fidelity to hold mostly.
- **Found while building Stage 1:** `clampGroundPosition` in
  `src/sim/nav.js` tries its offset candidates sorted by dx, west first.
  - At a bridge corner, a troop slides in y while its mirror image slides
    in x.
  - In a constructed test, a blue Mini PEKKA at (17.5, 17.5) is set
    against its mirror at (0.5, 17.5), seed 5. One-step commutation fails
    at tick 47: the mirror of the original is at x = 2.5112, and the
    mirrored game's troop is at x = 2.4112. The test pins this.
  - Collision order and separation normals also follow ids.
- **In the smoke** (three models outside the population, 36 games), every
  whole-game mirrored replay diverged, first at ticks 56–223. Strict
  fidelity was 0 of 36. About 58% kept the same result, and about 96% the
  same winner.
- **Kept:**
  - the draft's strict fidelity, with its 0.9 threshold, because the owner
    kept the thresholds;
  - outcome fidelity, reported alongside.

## Stage 1: preliminary diagnostic (evaluation only), as revised

This section is the Stage 1 that the owner approved on December 21, with
its revisions. It was frozen on December 22, 2026 in `LM` =
`<runs>/20261222-lane-mirror.noindex/`, before any mirror decision or branch
game of the population. [What changed from the draft](#changes-from-the-draft)
is listed at its end.

### Questions

1. **Mirror consistency (F).** When the board is mirrored, does the same
   card move to the mirrored lane? Or does it stay, which shows a fixed
   preference?
2. **Lane value at reached states.** At a decision the model actually
   reached, what is its lane worth against the same card, at the same depth
   and with the same delay, in the other lane? The answer is reported:
   - per branch;
   - as opportunity coverage (the share of games with such a decision);
   - as overall match-point impact per game.

   It is reported where the model is mirror-inconsistent (stay) and where it
   is consistent (follow), and when it faces a competing threat and push, a
   threat alone or a push alone.
3. **Responses.** Where a threat and a push compete, does the model defend,
   support or neither? How often does it split a deployment, or change card,
   under the mirror?
4. **Reported only:**
   - the opener;
   - slot-order sensitivity;
   - the V-trace gap;
   - how faithfully the engine plays mirrored games.

### Population and games

- **The models:**
  - the thirteenth comparison's 36 control children: `SL` A-r6 to A-r17,
    and `PS` A-r42 to A-r65;
  - c3, reported separately.
- **The games:** their existing deterministic, learned-cadence evaluations
  on the development seeds. These are 200 pairs against each of the retired
  v1, the heuristic and aggressive, so 1,200 games a model and 44,400 in
  all. The seed file is `a5d7cadc…`. `LM/make-manifest.py` takes models and
  evaluations from `AB/manifest.json`, after checking `AB`'s `FROZEN.txt`
  and `SHA256SUMS`. It remaps the paths to the SSD and recomputes every
  checksum (149 files, `LM/inputs.sha256`).
- **Identity check:** the model's own game is replayed with the probe
  attached, and must reproduce the recorded action-stream hash, final-state
  hash and point. A mismatch is an instrument failure.
- **What stays untouched:**
  - no model is trained;
  - the 36 preserved pairs are not used;
  - no new seed, model or opponent is used.

### Instruments

- **The mirror M** reflects an engine state through the board's vertical
  centre line, x → 18 − x. It is quantized like the engine's coordinates, so
  M(M(s)) = s exactly.
  - Every troop, tower, pending effect and projectile moves to its mirrored
    position. Velocities and forced-motion x components change sign. A
    troop's preferred lane x and its ground blocker are mirrored.
  - Each side's `*_crown_left` and `*_crown_right` exchange their state, so
    each tower id stays at its position. Archer and Goblin formation members
    take the ids of their mirrored slots. Targets follow the relabelling.
  - Hands, deck queues, elixir, tick, phase, crowns and each controller's
    timers are unchanged.
  - An action keeps its card and delay. Its tile (x, y) becomes (18 − x, y).
  - Blue's canonical frame is a 180-degree turn, which commutes with M. So
    in the canonical frame, too, M is x → 18 − x.
- **The observation contract,** [corrected](#the-observation-contract):
  - the mirrored observation is built from the mirrored state;
  - it must equal the reflected tensor except in the integer-column cells;
  - this is checked at every decision.
- **The legal tiles** of M(s) must be the mirrored legal tiles of s, checked
  at every decision.
- **The model's answer at M(s):** the action the deterministic runtime would
  play on obs(M(s)).
- **The slot permutation P** reverses both hands' four slots.
  - Slot order records only arrival order, and changes nothing in the game
    (`cyclePlayedCard` in `src/sim/engine.js`).
  - The observation still carries slot positions (globals 76–83).
- **Fidelity (whole games).**
  - The model's own game is replayed with every play of both sides
    mirrored, starting from the opening, which is symmetric.
  - The replay is **faithful** if all of these hold:
    - every play is accepted at its tick;
    - the result (winner, reason and tick) is the same;
    - the final state is within 0.05 tiles of the mirror of the recorded
      final state;
    - HP, ids, targets, effects, elixir and hands are exact.
  - Also reported:
    - outcome fidelity (the same result);
    - the same winner;
    - the share of decisions at which the replay is still exact, or
      within 0.05;
    - the first tick at which it diverges.

### Measures (per model, over its 1,200 games)

- **Symmetric decision:** one where obs(M(s)) = obs(s). The opener is always
  one. Symmetric decisions are left out of F, C and the branches.
- **The answer's class at M(s),** for each asymmetric decision at which the
  model plays a troop at s:

  | Class | The answer at M(s) |
  | --- | --- |
  | exact | the mirrored action M(a), with the same delay |
  | follow | the same card, in the other canonical lane |
  | stay | the same card, in the same canonical lane |
  | split | the same card, with a split deployment at s or M(s) |
  | card_follow, card_stay, card_split | another troop card |
  | spell | a spell |
  | pass | a pass |

  A split deployment is a multi-unit card played on the centre line
  (x = 8.5 or 9.5), which sends units to both lanes.
- **F, mirror consistency (same card)** = (exact + follow) / (exact + follow
  + stay).
  - Split deployments, card changes, spells and passes are left out, and
    each is reported as a share.
  - **F_any** is the draft's definition. It also counts card_follow as
    following and card_stay as staying. It is reported only.
- **Strata,** in canonical lanes, from living troops:
  - **competing:** an enemy troop on the model's half in one lane, and one
    of the model's troops on the enemy half in the other;
  - **threat:** an enemy troop on the model's half, without a competing
    push;
  - **push:** one of the model's troops on the enemy half, and no threat;
  - **towers:** no threat or push, and either side's crown towers differ in
    HP;
  - **other.**
- **Responses,** by the lane of the model's play:

  | Stratum | Responses |
  | --- | --- |
  | competing | defend (the threat lane), support (the push lane), both |
  | threat | toward the threat, away |
  | push | support, other lane |
  | any | split (a split deployment) |

  F and the class shares are reported by stratum and by response.
- **C, exact consistency:** over all asymmetric decisions, the share at
  which the answer at M(s) is exactly M(a).
- **u, slot-order sensitivity:** over all decisions, the share at which P
  changes the action. A change to exactly the mirrored action at a
  symmetric decision is a mirror tie, counted apart.
- **The V-trace gap,** g = log μ(a|s) − log μ(M(a)|M(s)), where μ is the
  model's sampling policy and a is its action at s. It is taken at
  asymmetric decisions whose legal sets match. It is reported as mean g,
  mean |g|, RMS and the share with |g| above ln 2. It shows how large
  [the draft's error](#the-v-trace-behaviour-probabilities) would have been.
- **Opener reads** (reported):
  - the card, tick and canonical tile;
  - the lane rule (one lane, lane by card, or other);
  - the depth band: back (canonical y < 9), river (y ≥ 14), or between;
  - folded classes (card × band);
  - the first three plays as lanes relative to the first;
  - the change rate under P;
  - the change rate when the opponent's opening hand and queue are swapped
    for those of the next same-side game in the same evaluation.

### Reached-state lane comparison (replaces V and the draft's Δ)

- **The branch.** At a decision s that the model reached in its own game,
  it plays the same card at (18 − x, y), with the same delay. That is the
  same depth in the other lane. After that it plays on as usual, and the
  opponent and both controllers carry over.
- **Δ = point(own) − point(swap).** A positive Δ means the model's own lane
  was worth more than its mirror.
- **Eligible decisions:**
  - asymmetric;
  - a troop play, not a split deployment;
  - the swapped tile is legal at s.
- **Families:** in each game, the first eligible decision of each kind:

  | Family | The decision |
  | --- | --- |
  | any | any eligible decision |
  | stay | the model is mirror-inconsistent there (class stay) |
  | follow | the model is consistent there (exact or follow) |
  | competing | the competing stratum |
  | threat | the threat stratum |
  | push | the push stratum |

  A decision in several families is played once.
- **Reported per family:**
  - **coverage:** the share of games with a branch;
  - **Δ per branch;**
  - **impact per game:** the sum of Δ over the games, divided by the number
    of games;
  - the counts gained and lost.

  These are also reported by stratum, response, class, opponent, and in
  regulation or overtime.
- **Why not the draft's V games from M(s):**
  - M(s) is not a state the model reached.
  - The scripted opponents' lane habits do not mirror. A game from M(s)
    would face an opponent that does not exist.
  - The swap at s holds everything fixed except the lane.
- **How Δ_stay relates to the draft's V.** At a stay decision, the model
  plays lane L both at s and at M(s). By symmetry, following at M(s)
  against staying there is approximately playing its own action at s
  against the same card in the other lane. So "real-board lane better"
  (Δ_stay above 0) is the reached-state counterpart of the draft's
  "following better".

### Decision (fixed before any game, with the revised value gate)

The checks are applied in order, over the 36 controls. c3 is reported only.

1. **Instrument failure:** any of these is a stop, with no labels:
   - a game that does not reproduce;
   - an observation or legal-tile contract failure;
   - an illegal attempt;
   - a refused or diverged swap;
   - a missing model.
2. **Fidelity below 0.9:** fewer than 90% of the controls' 43,200 mirrored
   replays are faithful (pooled). Mirror augmentation does not go on,
   because its mirrored rows would describe games that do not happen.
3. **No room:** the controls' mean F is 0.9 or more.
4. **The value gate (revised).** Δ_stay is computed in three steps:
   - each child's mean over its stay branches;
   - the mean over children that have a stay branch;
   - a two-sided 95% t interval (n − 1 df).

   The labels:
   - "real-board lane better" if the lower bound is above 0;
   - "mirror lane better" if the upper bound is below 0;
   - otherwise "unresolved".

   Any label other than "real-board lane better" means **no content.**
5. **Otherwise, "supports the pilot."**

Every label is reported, whichever path is taken. **Every path returns to
the owner** (December 21 decision), and nothing is trained or promoted.

### Changes from the draft

| Draft | As run | Why |
| --- | --- | --- |
| F counted any troop card at M(s) | F counts the same card; F_any, split deployments and card changes are reported apart | Owner: F measures mirror consistency; distinguish splits and card changes |
| Strata: threat, push, towers, other | Adds competing, with responses | Owner: responses to competing threats and pushes |
| V: follow against stay, from M(s) | Δ_stay: own lane against the same card's mirrored tile, at the reached state s | Owner: a controlled comparison on reached states, with card, depth and delay fixed |
| Δ only at the first asymmetric troop decision | Six families, with coverage, Δ per branch and impact per game | Owner: coverage, per-branch value and match-point impact |
| Fidelity from M(s) at branches | Fidelity of the whole mirrored game | Augmentation mirrors whole games, and M(s) is not reached |
| Observation contract: a reflected tensor | obs(M(s)) is built from the mirrored state, with the integer-column exception | [Correction](#the-observation-contract) |
| Behaviour probability μ(M(a)\|M(s)) | The sampled μ(a\|s); the gap is measured | [Correction](#the-v-trace-behaviour-probabilities) |
| Return to the owner on a stop | Return after Stage 1, whatever the result | Owner |

### Size (Stage 1)

- Δ_stay's spread across children was not known before the run.
- With the fourteenth comparison's T spread (SD 0.071 over 36 children) as
  a guide:

| SD of child means | Half-width | Δ_stay found with 80% chance |
| --- | --- | --- |
| 0.050 | 0.017 | +0.024 |
| 0.071 | 0.024 | +0.034 |
| 0.100 | 0.034 | +0.048 |
| 0.140 | 0.047 | +0.067 |

- **For scale:** one profitable Arrows cast at a first opportunity was worth
  +0.111 a branch in the thirteenth comparison.

### Cost (Stage 1)

- **Smoke:** about 1.8 s per game per worker.
- **Estimate for the full run:** about 3.6 minutes per model with 10
  workers, so about 2.2 hours for the 37 models. Local only.

## Stage 2: pilot (outside the population)

Only after the owner's review of Stage 1 (December 21 decision: Stage 1
returns to the owner whatever its result, and neither the training code nor
the pilot is started before that review).

### Arms

- **Arm B:** the measured recipe plus `--mirror-augment`. The recipe is
  learned cadence, `full` loss, reward v1 and plan mix, with 24 iterations
  × 32 pairs (1,536 updates), torch seed 20260926 and the full grid.
- **The parents:** `FR`'s r6–r8 parents with their plans, the twelfth and
  fourteenth comparisons' screen setup. They are outside the 36 pairs.
- **The references:** `SL` A-r6 to A-r8, the same parents and plans without
  the flag. Stage 1 has measured their F, u and Δ.
- **Evaluation of each B child:**
  - 1,200 deterministic development-seed games against the retired v1, the
    heuristic and aggressive;
  - 200 pairs each against defender and random, for the safety floor;
  - the Stage 1 measures (F, C, u and Δ).

### Built-in checks

- B starts from the same parent as its reference (checksums).
- B's iteration-0 rollout games equal A's: 64 of 64 action-stream and
  final-state hashes. The flag changes only the learner and the collector's
  records.
- Every mirrored observation recorded by the collector equals the
  observation of the mirrored engine state.
- Arm A on c3's parent and plan (`CC`'s `b0-s20260750`, r32) ends on c3's
  final weights exactly, so the default path is unchanged.
- Every training and evaluation game has 0 illegal attempts by either side.

### Gate (fixed before the pilot)

- **A pilot child "follows"** if F_B ≥ F_ref + ½ (1 − F_ref). That means it
  closes at least half of its reference's gap to full lane-following.
- **It is "not more arbitrary"** if u_B ≤ u_ref + 0.02.
- **The pilot passes if all of these hold:**
  1. every child is valid;
  2. at least 2 of the 3 children both follow and are not more arbitrary;
  3. **strength stop:** the mean of the three B − A differences in the
     primary score is −0.08 or above;
  4. **safety floor:** every B child scores at least 0.6 against random,
     aggressive and defender. That is the benchmark gate's bar.
- **If it fails,** the comparison stops and returns to the owner, and the 36
  pairs stay untrained.
- **If it passes,** it still returns to the owner. No BC parent is trained
  from seeds 20260830–20260865, and no arm runs on plans r66–r101, before the
  owner's review. This is as on December 20.
- **Reported, deciding nothing:**
  - each child's primary score, per-opponent scores and Δ;
  - its folded opener classes and opener lane rule;
  - per iteration: the sampled lane shares and the learner's mirrored-row
    counts.
- **One setting, no dose search:** a failed pilot is not followed by another
  setting.

**Error rates of the strength stop.** Each pilot pair gives one difference,
so the stop is coarse. It catches a large loss, and it rarely stops a
treatment that costs nothing:

| SD of one pair's d | P(stop) if truly 0 | if truly −0.05 | if truly −0.10 |
| --- | --- | --- | --- |
| 0.058 | 0.008 | 0.19 | 0.73 |
| 0.082 | 0.046 | 0.26 | 0.66 |
| 0.104 | 0.091 | 0.31 | 0.63 |

Stage 3's non-inferiority endpoint is the real strength test.

## Stage 3: the 36-pair comparison (only after the owner's review)

### Population

- **The 36 preserved pairs:**
  - BC seeds 20260830–20260865 with `FR`'s BC command (`bc --seed <s>
    --epochs 6` on the v4 subset cache), each through
    `initialize-full-grid`;
  - training plans r66–r101. The plans and ledger are in `CV/seeds/` on the
    external SSD.
- **Arm A (control):** the measured recipe.
- **Arm B:** the same, plus `--mirror-augment`.
- **Training data:** plan seeds only. The ledger must show that they miss
  the development seed list (`a5d7cadc…`) that Stage 1 and the evaluations
  read.

### Evaluation

Each final child gets:
- 1,200 deterministic, learned-cadence development-seed games against the
  retired v1, the heuristic and aggressive, with the repeat and legality
  checks;
- 200 pairs each against defender and random;
- diagnostics v3;
- the Stage 1 measures (F, C, u, the opener reads and the "any" lane swap
  Δ). The stay family is not used as an endpoint: a child that follows the
  board has few stay decisions to branch.

### Endpoints

n = 36 pairs, with two-sided 95% t intervals (n − 1 df). **Every measure is
computed within a child, and compared within its pair.**

- **Co-primary, match strength:** d = B − A in the primary score (the
  equal-weight mean of the three opponents' scores).
  - The label is "B not weaker" if the lower bound is above −0.05. That is
    the earlier comparisons' margin.
  - "B stronger" (lower bound above 0) and "B weaker" (upper bound below 0)
    are reported too.
- **Co-primary, lane variety:** f = B − A in F.
  - The label is "B follows more" if the lower bound is above 0.
  - **What f does and does not show:** f measures what the treatment is
    built to change. Its value as evidence of *meaningful* variety comes
    from Stage 1's Δ_stay, which shows whether the real-board lane wins
    points where the controls are mirror-inconsistent. The checks below show that the change is not bought
    with strength or lane value.
- **Secondary checks** (each blocks the carry):
  - **Arbitrariness:** a = B − A in u. The label is "B more arbitrary" if
    the lower bound is above 0.
  - **Lane value:** g = B − A in Δ. The label is "B's lanes worth less" if
    the upper bound is below 0.
  - **By opponent:** B − A in each of the three opponents' scores. The label
    is "B weaker against <opponent>" if its upper bound is below 0.
  - **Safety floor:** any B child below 0.6 against random, aggressive or
    defender. The count is reported.
- **Reported without labels** (per child, per arm and paired):
  - C, and F by stratum;
  - the opener's lane rule, depth band and folded classes;
  - the first three plays in relative lanes;
  - the opener's P and opponent-hand change rates;
  - the folded lane bias, and the west share at symmetric decisions;
  - **the spread of the west share between children and between a child's
    games, per arm.** It shows any "different fixed preferences" pattern
    directly.
  - folded tile entropy per card, and lane switches between consecutive
    troop plays;
  - Giant, Arrows and Fireball use, the clog share and stacking;
  - each opponent's score, defender and random, and the median d;
  - per iteration, the learner's mirrored-row counts.

### Decision (fixed before output)

The checks are applied in order:

1. **An engineering-invalid child or an incomplete result:** no labels, and
   the result returns to the owner.
2. **Carry:** d is "B not weaker", f is "B follows more", and no secondary
   check fires. The next step is the design of a candidate campaign with the
   flag. That needs:
   - `CANDIDATE_RECIPE` to accept the flag;
   - fresh provenance;
   - a selection rule;
   - the full evaluation, including `npm run bot:bench`;
   - the owner's promotion decision.
3. **f is "B follows more" but d is not "B not weaker":** not carried. The
   variety may cost strength. It is reported, and the owner decides.
4. **d is "B not weaker" but f is not "B follows more":** not carried. The
   treatment did not change lane choice.
5. **A secondary check fires:** not carried. The check is reported.

**Every outcome:** no child is a promotion candidate, and every export stays
`diagnostic_only_not_promotable`. c3 stays live.

### Failures

As in the eleventh to fourteenth comparisons:
- an infrastructure failure gets one retry with identical settings;
- a repeatability or legality refusal is never retried, and makes the child
  engineering-invalid;
- a collapse or non-finite stop is a recipe outcome, scored with the last
  good actor;
- an engineering-invalid child blocks the carry decision and the favourable
  labels;
- a missing parity report, primary score, F, u or Δ makes the result
  incomplete;
- no run is removed or replaced for its score.

### Size (power for the 36 preserved pairs)

**Method:** noncentral t, two-sided α = 0.05, n = 36. The planning SDs of d
are the recipe's earlier paired spreads, as in the fourteenth comparison:
0.058, 0.062, 0.082 and 0.104.

| SD of d | Half-width | P(B not weaker at −0.05) if d is 0 / −0.01 / −0.02 | The same at a −0.03 margin |
| --- | --- | --- | --- |
| 0.058 | 0.020 | 1.00 / 0.98 / 0.85 | 0.85 / 0.52 / 0.17 |
| 0.062 | 0.021 | 1.00 / 0.96 / 0.81 | 0.81 / 0.47 / 0.15 |
| 0.082 | 0.028 | 0.94 / 0.81 / 0.57 | 0.57 / 0.30 / 0.11 |
| 0.104 | 0.035 | 0.80 / 0.61 / 0.39 | 0.39 / 0.20 / 0.08 |

- **f:** the SD of f is set by Stage 1's spread of F. The f found with an
  80% chance is:

  | SD of f | 0.10 | 0.15 | 0.20 | 0.25 |
  | --- | --- | --- | --- | --- |
  | Half-width | 0.034 | 0.051 | 0.068 | 0.085 |
  | f found with 80% chance | 0.048 | 0.072 | 0.096 | 0.120 |

  A pilot pass means at least 2 of 3 children closed half their gap. With
  the controls' mean F below 0.9, half the average gap is at least 0.05. So
  f is likely to resolve if the pilot passes, and the carry's power is close
  to the non-inferiority power above.
- **The carry needs both co-primaries** (intersection-union), so no
  multiplicity adjustment is needed. Each labelled secondary check can
  block a treatment with no true effect by chance, with a probability of
  about 0.025. Together the five (a, g and the three opponents) block one
  with a chance of about 0.1, and the safety floor adds a little.
- **More pairs** would need fresh BC seeds and plans beyond the preserved
  36, at about 14 hours for each further 36 pairs. This is question 6, and
  the recommendation is 36.

### Cost (Stage 3)

| Step | Time |
| --- | --- |
| Reproduction of c3 (one arm A) | about 7 min |
| BC parents (36, about 3 min each) | about 108 min |
| Arms (72, about 9 min each with mirrored rows, two at a time) | about 325 min |
| Evaluations (72 × 2,000 games) | about 220 min |
| Mirror measures and Δ games (72) | about 220 min |
| `npm test`, preflight and analysis dry run | about 15 min |
| **Total, local only** | **about 15 hours** |

These are upper estimates. The eleventh comparison planned 7 hours and
took about 4.

## Match-strength safeguards (all stages)

- **Stage 1** trains nothing. It stops the line if following the board does
  not pay, so variety is never trained for its own sake.
- **The pilot's strength stop** (a mean of −0.08 over three pairs) and the
  benchmark safety floor (0.6 against random, aggressive and defender).
- **Stage 3:**
  - non-inferiority at −0.05 as a co-primary endpoint;
  - a per-opponent check, so a loss to one opponent cannot hide in the
    average;
  - the lane-value check, so the lanes B chooses are not worth less than
    their mirrors;
  - the safety floor.
- **The failure rules above;** no run is replaced for its score.
- **Nothing is promoted from this comparison.** A carried flag still needs a
  candidate campaign, the full evaluation, `npm run bot:bench` and the
  owner's promotion decision. c3 stays live throughout.

## Before freezing

### Stage 1 (done December 22, 2026)

- **A code checkpoint, never imported by `src/`:**
  `scripts/edger-lane-mirror.mjs`, with these parts:
  - the mirror of an engine state and an action;
  - the slot permutation;
  - the observation and legal-tile contracts;
  - the classes, strata and responses;
  - the whole-game mirrored replay;
  - the probe.

  It also adds:
  - two optional runner parameters in `scripts/edger-v2-cadence-core.mjs`:
    `probe`, and `forcedLaneSwap` with its refusals;
  - a `lane-mirror` command in `scripts/edger-v2-cadence-experiment.mjs`
    (`--model`, `--evaluations`, `--workers`, `--label`, `--out`). It
    replays each game with the probe, plays the fidelity replay and the lane
    swaps, and fails closed on any instrument failure.

  No existing command changes its output.
- **Tests** (`tests/edger-lane-mirror.test.js`, 11 tests):
  - formation slots, and M(M(s)) = s on played states;
  - the symmetric opening;
  - the corrected observation contract, with the kings' cells;
  - legal tiles, with a destroyed-tower pocket;
  - one-step commutation in open play, and the bridge-corner clamp as the
    pinned exception;
  - mirrored replay of constructed games, faithful and diverging;
  - lanes, split deployments, strata, responses and classes;
  - the gap's log-probability equalling the collector's joint;
  - the probe leaving the game unchanged;
  - the lane swap playing the same card on the mirrored tile, and its
    refusals: a diverged branch (tile, delay, tick or state hash), a
    decision never reached, and a sampled cadence. The spell and
    illegal-tile refusals are in the code but not tested;
  - the command end to end, including the refusal of a tampered branch.

  The V-trace denominator validation is `MirroredBehaviourProbabilityTest`
  in `tests/test_edger_v2_cadence.py`.
  `PYTHON=/usr/local/bin/python3 npm test` passed 357 of 357.
- **A smoke on models outside the population:** S-w3-r6, S-w3-r7 and
  S-w10-r8 (`CV`'s screen children), 12 games each. It ran through the
  frozen runner and analysis, and its instruments were clean.
- **An analysis dry run** (`LM/dryrun.py`), 17 of 17 synthetic cases:
  - every path and each stop;
  - fidelity at exactly 0.9 and just below;
  - mean F at 0.9 (up to rounding) and just below;
  - a child without a stay branch, and a single child with one;
  - each kind of instrument failure.
- **Freeze:** `LM/FROZEN.txt` binds:
  - the plan, runner, analysis, dry run and manifest builder;
  - the manifest and `inputs.sha256`;
  - the source snapshot: `git archive 34087f4` plus `source.patch`, checked
    by `source.sha256`.

  It was written before any mirror decision or branch game of the
  population.
- **Disclosed:** two c3 games (its heuristic evaluation, games 0 and 1) were
  probed while the instrument was being built. The tests also play c3 on
  seeds 12 and 13, which are not plan seeds. c3 is reported only.

### Stage 2 (only after the owner's review of Stage 1)

- **A code checkpoint, off by default:** `train-arm --mirror-augment` (and
  `collect`). The collector records the mirrored observations and
  behaviour log-probabilities, and the learner adds the mirrored copies.
  Tests cover:
  - collections and updates unchanged byte for byte with the flag off;
  - rollouts unchanged with the flag on;
  - each recorded mirrored observation equalling the observation of the
    mirrored state (built from M(s), never a flipped tensor);
  - the mirrored copy's behaviour log-probability equalling the original
    sampled one, log μ(a|s), with the denominator validation above;
  - reward v1 unchanged by the mirror;
  - the learner's loss on a constructed batch equalling a manual
    computation with the copies at one half each;
  - the candidate recipe's refusal;
  - a resume keeping the flag;
  - `convert-collection` refusing mirrored collections.
- **The reproduction of c3** (above).
- **The ledger** for the pilot's plans r6–r8 against the development seed
  list.
- **Freeze:** one `FROZEN.txt` before any pilot output. The run directory
  is `LV` = `<runs>/<date>-lane-variety.noindex/`.

### Stage 3 (only after the owner's review of the pilot)

- **The seed ledger** for BC seeds 20260830–20260865 and plans r66–r101, as
  in `CV`, with the check against the development seed list. `CV`'s files
  are verified against its `SHA256SUMS` at their new path.
- **The runner:** `CV`'s prepared runner (`run.py`, never frozen), with arm
  B's flag swapped and the Stage 1 measures added to the evaluations. Runner
  checks and a smoke on parents outside the population come first.
- **An analysis dry run** covering every label and decision path,
  including each secondary check's boundary and the paths to an incomplete
  result.
- **Freeze:** one `FROZEN.txt` before any comparison output.

## What it does not test

- **Humans.** A fixed opener is easy for a person to read and plan
  against. A lane split at symmetric states might help against such an
  adaptive player, even though it is worth nothing against the fixed bots.
  That value is not measurable here, and it is not credited.
- **Training of the opening's card, depth and timing.** These are measured
  and reported, not treated. The levers that could teach them are a reward
  term, an entropy term, play-time sampling or counterfactual rows. The
  first three are excluded, and counterfactual rows are reserved for future
  spell research.
- **Whether PASS or play follows the board.** F counts troop decisions
  only, and C counts the rest.
- **The value of following after training.** Δ_stay is measured on the
  controls only. Stage 3 measures the any-family Δ and match strength
  instead.
- **Spells, Giant and stacking.** These are reported only, and the
  treatment does not target them.
- The production learner, more than 1,536 updates, and the cloud.

## Questions for the owner

The draft's questions, each with its recommended answer. The owner
answered them on December 21, 2026 ([decision](#owner-decision-on-december-21-2026)).

1. **Treatment.** Recommended: mirror augmentation, as one fixed setting.
   The alternatives are:
   - two-sided lane counterfactual rows. They reuse the approach reserved
     for spell research, cost a branch game per training game, and may teach
     noise;
   - mirrored training opponents. They add nothing, because side-swapped
     pairs already show each habit in both lanes.
2. **Scope.** Recommended: lane choice is treated. The opening is measured
   and reported, and its lane is never credited, because it is a symmetric
   state. Training the opening's card, depth and timing would need a later
   design.
3. **Stage 1's rule for going on.** Recommended, as drafted:
   - fidelity of at least 0.9;
   - the controls' mean F below 0.9;
   - V "following better".
4. **After "following better".** Recommended: Stage 2's code, its checks,
   the reproduction of c3 and the three-parent pilot go ahead under this
   approval. The comparison then returns to you before any of the 36 pairs
   is used, whatever the pilot shows. The alternative is to return to you
   with the Stage 1 result first.
5. **Strength margin.** Recommended: −0.05, as in the earlier comparisons.
   That gives a chance of 0.80–1.00 of "B not weaker" if B is as strong.
   - A −0.03 margin would protect strength more tightly.
   - But at a true d of 0, "B not weaker" comes out with a chance of only
     0.39–0.85. So the comparison would often fail a treatment that costs
     nothing.
6. **Size.** Recommended: 36 pairs.
   - The alternative is to add fresh pairs. That needs new BC seeds and
     plans, at about 14 hours per 36 pairs.

## Owner decision on December 21, 2026

**Approve Stage 1 only, subject to revisions.** The owner's answers, by
question:

1. **Treatment:** mirror augmentation stays the preferred single-setting
   treatment.
2. **Scope:** kept as proposed.
3. **Stage 1's rule:** the existing diagnostic thresholds are kept
   (fidelity of at least 0.9, mean F below 0.9), with a revised, predefined
   value gate. It is [Δ_stay](#decision-fixed-before-any-game-with-the-revised-value-gate),
   fixed in `LM/analyze.py` before any game.
4. **After Stage 1:** the comparison returns to the owner whatever the
   result. The training treatment is not implemented, and the pilot is not
   launched.
5. **Strength margin:** −0.05, kept.
6. **Size:** 36 pairs, kept.

The revisions:

- **Treat F as a measure of mirror consistency.** F now counts the same card
  only. F_any, split deployments and card changes are reported apart
  ([measures](#measures-per-model-over-its-1200-games)).
- **Add a controlled lane-value comparison on actual reached states,**
  holding card, depth and delay fixed:
  - report opportunity coverage, per-branch value and overall match-point
    impact;
  - measure responses to competing threats and pushes;
  - distinguish split deployments and card changes.

  This is the [reached-state lane comparison](#reached-state-lane-comparison-replaces-v-and-the-drafts-δ),
  with its six families, the competing stratum and its responses.
- **Correct the observation-mirroring contract and the V-trace behaviour
  probabilities, and explain and validate both before training**
  ([corrections](#corrections-to-the-draft)).
- **Preserve** all 36 fresh pairs, every existing exclusion and live c3.
  Spell training stays closed.

## Stage 1 result (December 22, 2026)

**Decision path: fidelity.** Fewer than 90% of the controls' mirrored
replays are faithful, so mirror augmentation does not go on: its mirrored
rows would describe games that the engine does not play. The other two
checks passed: F leaves room, and the value gate is "real-board lane
better". As the owner decided, the result returns to the owner. No training
code was written, no pilot was run, the 36 preserved pairs stay untrained,
and c3 stays live.

Run `LM` = `/Volumes/BIWIN/edge_royale/edge_royale-runs/20261222-lane-mirror.noindex/`.
- **Inputs and outputs:** `FROZEN.txt` (11 files) verified before and after
  the run. The analysis is in `analysis.json` and `analysis.md`; outputs are
  checksummed in `SHA256SUMS` (103 files).
- **The run:** 37 models, each passing on its first attempt, from 00:49 to
  04:34 AEDT. That covered 44,400 own games, 44,400 mirrored replays and
  134,009 lane-swap games (130,500 for the children, about 3 a game).
- **Instruments:** clean in every game:
  - every own game reproduced its evaluation;
  - no observation or legal-tile contract failure;
  - no illegal attempt;
  - no refused or diverged swap.

### The three checks (36 controls; child means with 95% t intervals)

| Check | Result | Label |
| --- | --- | --- |
| Fidelity (strict, pooled) | 2 of 43,200 = 0.00005 (threshold 0.9) | below 0.9: **stop** |
| F, mirror consistency (same card) | 0.790 [0.776, 0.805]; children 0.616 (A-r58) to 0.834 (A-r57) | room (no child at 0.9) |
| Δ_stay (value gate) | +0.0092 [+0.0052, +0.0132]; 28 children above 0, 7 below | real-board lane better |

**Fidelity in detail:**
- Every mirrored replay diverged from exact mirroring, at a median tick of
  80. The cause is the engine asymmetry
  ([above](#the-engine-is-not-exactly-mirror-symmetric)).
- 72% of replays still had every play accepted at its tick.
- 41% kept the same result (winner, reason and tick).
- **89.9% kept the same winner** (by child, 0.846 to 0.928). So even
  winner-level fidelity would fall just short of 0.9. That reading is post
  hoc and reported only.
- At the replayed decisions, 2.3% of states were still exact and 3.4%
  within 0.05 tiles.

### Where the controls are mirror-inconsistent

| Stratum | F | Pooled responses |
| --- | --- | --- |
| competing | 0.979 [0.974, 0.985] | defend 88%, support 5%, both 6%, split 0.4% |
| threat | 0.992 [0.990, 0.994] | toward the threat 99%, away 1%, split 0.1% |
| push | 0.598 [0.573, 0.624] | support 87%, other lane 13%, split 0.4% |
| towers | 0.643 [0.609, 0.678] | — |
| other | 0.686 [0.617, 0.756] | — |

- **The controls follow the board when a threat is on their half.** There,
  F is 0.98–0.99, and they defend where the threat is.
- **Their fixed lane preference shows only without a threat:** when
  pushing, when the towers differ, and in other states.
- **Card changes, spells and passes at M(s) are essentially absent.**
  card_follow, card_stay and card_split together are about 0.0001, and
  spells and passes are 0. The card choice is mirror-invariant.
- **Split deployments are rare:** 0.3% of answers, and 0.24% of the models'
  own troop plays.
- Class shares: exact 0.600, follow 0.188, stay 0.209, split 0.003. F_any
  equals F (0.790).

### Lane value at reached states (Δ = own lane − the same card's mirrored tile)

| Family | Branches | Coverage | Δ per branch | Impact per game |
| --- | --- | --- | --- | --- |
| any | 43,200 | 1.000 | +0.046 [+0.040, +0.052] | +0.046 [+0.040, +0.052] |
| stay | 41,122 | 0.952 [0.929, 0.974] | +0.009 [+0.005, +0.013] | +0.009 [+0.005, +0.013] |
| follow | 43,199 | 1.000 | +0.050 [+0.044, +0.056] | +0.050 [+0.044, +0.056] |
| competing | 24,795 | 0.574 [0.540, 0.608] | +0.031 [+0.022, +0.040] | +0.018 [+0.013, +0.023] |
| threat | 43,111 | 0.998 | +0.051 [+0.046, +0.057] | +0.051 [+0.046, +0.057] |
| push | 40,756 | 0.943 [0.925, 0.961] | +0.013 [+0.009, +0.017] | +0.012 [+0.009, +0.016] |

- **The lane carries points where the board calls for it.**
  - The model's own lane beats its mirrored tile by +0.05 a branch at
    threat and follow decisions.
  - Under competing threat and push, defending is worth +0.032
    [+0.023, +0.041]. Supporting the push instead is −0.040
    [−0.125, +0.045], unresolved over 25 children.
- **Where the controls stay against the mirror, the lane is worth little:**
  - Δ_stay − Δ_follow within child is −0.041 [−0.048, −0.033];
  - the stay branches split 3,432 gained against 3,053 lost.
- **By the first eligible decision's stratum** (any family):
  - competing +0.079 (n 23);
  - threat +0.060;
  - push +0.041 (n 21);
  - towers −0.018 (n 7);
  - other −0.012 [−0.024, −0.000].
- **By opponent** (any family):
  - the retired v1 +0.067;
  - the heuristic +0.047;
  - aggressive +0.024.
- **For scale:** Δ_stay is about a twelfth of one profitable Arrows cast at
  a first opportunity (+0.111 a branch in the thirteenth comparison).

### Reported measures

- **C, exact consistency:** 0.918 [0.900, 0.936].
- **Symmetric decisions:** 0.8% of all decisions.
- **u, slot-order sensitivity:** 0.009 [0.005, 0.013], with no mirror ties.
- **The V-trace gap** |log μ(a|s) − log μ(M(a)|M(s))|:
  - mean 0.104 [0.078, 0.130] nats;
  - 3.0% of decisions above ln 2;
  - one child reached 20.6 nats.

  So the draft's denominator would have mis-weighted a few percent of rows
  by more than a factor of two.
- **Openers:**
  - all at tick 1;
  - 29 children use one lane, five choose the lane by card (A-r13, A-r14,
    A-r42, A-r52, A-r62), and two (A-r11, A-r56) send one card to both
    lanes;
  - folded card × band classes per child: 5–8;
  - the opener changes under P in 3.1% of games, and when the opponent's
    opening hand and queue are swapped in 7.1%.

### c3 (reported only)

- **F:** 0.775, over 28,168 decisions.
  - By stratum: competing 0.989, threat 0.987, push 0.575, towers 0.665,
    other 0.769.
- **C:** 0.927. **u:** 0.0003.
- **Fidelity:** 0 of 1,200. Outcome 0.357, same winner 0.909.
- **Lane value:**
  - Δ_stay +0.029 [+0.011, +0.048] over 1,194 games, as units;
  - Δ_any +0.047 [+0.027, +0.067];
  - threat +0.057;
  - competing +0.027 (coverage 0.494).
- **The V-trace gap:** mean |g| 0.105, with 2.8% above ln 2.
- **Opener:** one lane (west, back row, tick 1) in all 1,200 games. It
  changes under P in 0.5% of games, and under the opponent-hand swap in
  1.5%.

### What it means

- **Mirror augmentation stops.** The engine does not play mirrored games
  the same way. Two of 43,200 mirrored replays are faithful, and one in ten
  changes the winner. A mirrored training row would credit a result that
  the mirrored game does not have.
- **There is room in F, but it is in low-value states.** The controls
  already follow the board when a threat is on their half (F 0.98–0.99).
  Their lane preference shows when they push or the board is quiet. There,
  the lane is worth +0.01 a branch or less. Δ_stay is positive and
  resolved, but small.
  - It measures only the first stay decision of each game.
  - A control makes about 5 stay decisions a game, out of about 25
    asymmetric troop decisions. Later stay decisions were not branched.
  - Their values would not simply add, so Stage 1 gives no total.
- **Removing the asymmetry would change the gameplay rules.** That means
  the ground clamp's candidate order, collision order, separation normals
  and target ties. It would change every recorded game and c3's play.

## Questions for the owner after Stage 1

Each question has a recommended answer.

1. **The lane-variety line.** Recommended: close mirror augmentation here,
   with the 36 pairs still untrained and c3 live. The stop is the
   pre-registered one. The lane value where the controls are inconsistent
   is about +0.009 a branch.
2. **Engine mirror symmetry.** Recommended: do not change it for this. Its
   only use here would be mirrored training rows. Their content, by Stage
   1, is about +0.009 a branch where the controls are inconsistent. A
   symmetric engine would be its own gameplay design, with new replays and
   a re-evaluation of c3.
3. **Other lane treatments.** Recommended: none now. Lane-swap rows at
   reached states would not need mirrored games, because they are real
   branches. But the room is in no-threat states where the lane is worth
   +0.009, and the draft already set this treatment aside.
4. **The next direction** for the owner's play-test weaknesses (Giant and
   spell use, stacking, sameness). It is open. Spell training stays closed
   and the counterfactual spell design stays a future direction. The
   findings above are kept for whichever design comes next.

## Owner decision on December 23, 2026

The owner accepted every recommendation above.

1. **The fifteenth comparison is closed at its predefined fidelity stop.**
   Mirror augmentation (`train-arm --mirror-augment`) is not implemented,
   and the pilot is not run. Stages 2 and 3 above stay as a record only.
2. **The engine's mirror symmetry does not change.**
3. **No other lane treatment is pursued for now.** The owner's play-test
   weakness behind this comparison (one-dimensional play) is still open. No
   treatment is chosen for it.
   - **Reopened later the same day, for one purpose:** the owner asked for a
     lane-robustness training design, document only
     ([decision](EDGER_EXPLOITABILITY_EVALUATION.md#owner-decision-after-stage-1-december-23-2026)).
     Mirror augmentation and this comparison stay closed. That design became
     the [sixteenth comparison](EDGER_LANE_ROBUSTNESS_COMPARISON.md), closed at
     its Stage 1 on December 25; lane-training work is paused.
4. **Unchanged:** spell training stays closed, all 36 fresh pairs (BC seeds
   20260830–20260865, plans r66–r101 in `CV`) stay untrained and unread,
   every existing exclusion stays, and c3 stays live.
5. **The completed work is committed locally** and not pushed. The
   `lane-mirror` command and its tests stay as evaluation-only tooling.

**Next direction (owner): human-relevant exploitability evaluation.** The
question is whether c3's predictability creates repeatable strategic
weaknesses that an adaptive person could use. It is a design-only proposal,
and it needs its own approval before any code or game.

## Validation

December 23, 2026 (the owner's decision): docs only.

December 22, 2026 (Stage 1). Node v26.13.1 (arm64, `~/.local/bin`), Python
`/usr/local/bin/python3`:
- **Tests (working tree):**
  - `PYTHON=/usr/local/bin/python3 npm test` passed 357/357;
  - `node --test tests/edger-lane-mirror.test.js` passed 11/11;
  - `/usr/local/bin/python3 -m unittest tests.test_edger_v2_cadence.MirroredBehaviourProbabilityTest`
    passed 2/2.
- **Smoke:** `/usr/local/bin/python3 -I run.py --smoke --manifest
  smoke/manifest.json --mirror smoke/mirror --analysis-out smoke/analysis`
  in `LM`. It covered 3 models outside the population with 12 games each,
  and its instruments were clean.
- **Dry run:** `/usr/local/bin/python3 -I dryrun.py` passed 17/17.
- **Run:** `/usr/local/bin/python3 -I run.py > runner.log 2>&1` in `LM`.
  - 37 of 37 models passed on their first attempt.
  - `shasum -a 256 -c FROZEN.txt` passed before and after.
  - The outputs are listed in `SHA256SUMS`.
- **Not run:**
  - `npm run bot:bench`, because Edger did not change;
  - `npm run smoke:browser`, because no client code changed.

December 21, 2026 (this draft): docs only. No code changed, nothing was
trained, and no games were run.
- **Reads:** the lane, opener and side reads came from the per-game play
  records of the evaluations that `AB/manifest.json` binds. Their paths were
  remapped to the external SSD. A scratch script read them under
  `/usr/local/bin/python3 -I`.
- **Sizes:** noncentral t (`scipy.stats.nct`), and a normal model for the
  pilot's strength stop, in a scratch script under
  `/usr/local/bin/python3 -I`. The 36-pair rows at the −0.05 margin
  reproduce the fourteenth comparison's table.
- **Code facts:** checked by reading
  - the tie rules in `src/sim/combat.js`, `src/sim/map.js` and
    `src/sim/engine.js`;
  - the hand cycle (`cyclePlayedCard`);
  - the observation's slot and tower globals in `src/ai/v2/observation.js`;
  - the heuristic's tower tie-break in `src/ai/botRuntime.js`.
