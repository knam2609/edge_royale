# Fourteenth comparison: teaching profitable Arrows selection — closed after its pilot gate (December 21, 2026)

**Status: closed by the owner on December 21, 2026**
([decision](#owner-decision-on-december-21-2026)), after stopping at the
pilot gate on December 20.
- On December 20, 2026 the owner approved Stage 1 and a gated part of
  Stage 2 ([decision](#owner-decision-on-december-20-2026)).
- Stage 1 ran that day and is "trade better": T = +0.162 [+0.138, +0.186]
  ([result](#stage-1-result-december-20-2026)).
- The counterfactual-row code, the reproduction of c3 and the iteration-0
  check then passed
  ([record](#stage-2-implementation-and-checks-before-the-pilot-december-20-2026)).
- **The pilot failed its gate: 0 of 3 children are selective**
  ([result](#pilot-result-december-20-2026)). Two of the children learned to
  spam Arrows, and the third still almost never casts at an opportunity.
- So the 36 preserved pairs stay untrained. Nothing is promoted, and c3 stays
  live.

This comparison was the next step under the
[thirteenth comparison's](EDGER_ARROWS_BRANCH_EVALUATION.md#result-december-19-2026)
frozen decision: "cast better" leads to a written design of training that
teaches profitable spell selection.

On December 19, 2026 the owner asked for this design with these
requirements:
- Stage 1 is an empty-tile Arrows placebo. It keeps the original cast's delay
  and uses the same branch decisions.
- The rule for going on to training is fixed before anything runs.
- The training targets profitable Arrows selection.
- Match strength is the primary endpoint. Spell quality and spam are
  secondary checks.
- There is a power analysis for the 36 preserved pairs.

No implementation, evaluation run, training or promotion happens before the
owner approves this design.

The numbers below come from earlier records:
- the thirteenth comparison's run (`AB` =
  `~/edge_royale-runs/20261219-arrows-branch.noindex/`: `analysis.json`,
  `branches/*.json` and the evaluations its `manifest.json` binds);
- the [twelfth comparison](EDGER_CARD_VALUE_COMPARISON.md).

No games were run for this design.

## Summary

- **Stage 1 (evaluation only): an empty-tile placebo.**
  - It uses the thirteenth comparison's 8,875 branch decisions in the 36
    control children, plus c3's 280. At each one, the model's choice is
    replaced by Arrows at an empty tile, with the same delay the real cast
    used.
  - The placebo spends the same 3 elixir, cycles the same card and waits the
    same time, but hits nothing.
  - The primary statistic is T = point(real cast) − point(placebo) per
    branch: what the trade itself is worth.
- **Rule for going on to training (fixed now):**
  - Stage 2 goes ahead only if T is "trade better" (lower bound above 0).
  - "Placebo better" or "unresolved" stops here, and the 36 pairs stay
    untrained.
- **Stage 2 (training): counterfactual Arrows rows.**
  - The trigger is the thirteenth comparison's: the first decision where
    the model's own Arrows tile is forecast at 4 elixir or more. When a
    training game reaches it, the collector also plays the forced cast to
    the end, on a copy of the game.
  - The learner then adds one row to that game's update. The row is the card
    head's log-probability of Arrows at that decision, weighted by how much
    more the cast's continuation returned than the model's own.
  - Rewards do not change. There is one setting, so there is no weight to
    tune.
- **Why this treatment:** the entropy bonus (tenth comparison) and the trade
  reward (twelfth) both changed the sampled rollouts more than deterministic
  play.
  - In a policy-gradient update, an action's logit moves in proportion to
    how often the rollouts sample it. At the decisions the thirteenth
    comparison tested, c3's median Arrows probability was 0.19%.
  - A counterfactual row moves the Arrows logit at the states where a
    played-out cast beat the model's own choice, and lowers it where the cast
    lost.
- **Pilot gate, outside the population:**
  - It runs on 3 parents before the 36 pairs are used.
  - At least 2 of the 3 children must take at least half of their first
    opportunities, while their Arrows average at least 1.5 elixir of troop
    value a cast.
  - Otherwise the comparison stops and returns to the owner.
- **Stage 2 endpoints:**
  - Primary: match strength, d = B − A (direction labels, two-sided 95% t,
    36 pairs).
  - Secondary checks: spell quality, as B − A in the share of first
    opportunities taken; and spam, as B − A in Arrows casts a game that are
    not good.
- **Power for the 36 pairs:**
  - Take a true gain of +0.026, the thirteenth comparison's full-suite change
    for one cast at every first opportunity. The chance of "B stronger" is
    0.74, 0.46 or 0.31 at an SD of d of 0.058, 0.082 or 0.104.
  - The smallest gain found with an 80% chance is 0.028–0.050.
  - So "unresolved" is a likely result even if the training works as hoped.
- **Cost, local only, no AWS:**
  - Stage 1 takes about 1.5 hours.
  - The pilot takes about 1 hour.
  - Stage 2 takes about 11 hours.

## What the record shows

### The thirteenth comparison

- The per-branch effect was +0.111 [+0.079, +0.143] over 36 children, and
  the full-suite change was +0.026 [+0.021, +0.031] points a game.
- Every forced cast that resolved was good, at a mean realised value of 4.56
  elixir. **No forced cast hit a tower** (0 of 8,875), so the real cast's
  value is its troops alone.
- **The forced delay** is the delay head's choice for Arrows at the own tile.
  Its median was 40 ticks, and 3,562 of the 8,875 branches (40%) waited 56.
  In 1,397 branches (16%) it was 16 ticks or less, so the model's next
  decision came no later than the impact.
- **There was no placebo.** Replacing a PASS gained +0.118 and replacing a
  troop +0.113. That fits a trade effect. It also fits an effect of casting
  anything: spending 3 elixir, cycling Arrows out of a clogged hand, or
  waiting the cast's delay.

### The control children that "already cast" are spamming (descriptive)

These reads come from the evaluations bound by `AB/manifest.json`. No games
were played for them.

- **The thirteenth comparison's five** (A-r14, A-r16, A-r43, A-r50 and A-r56)
  cast 6.3–7.0 Arrows a game, at 0.77–1.05 elixir of troop value per cast. They
  take first opportunities because they cast all the time.
- **Two more fall below the 1.5 guard:** A-r59 (4.8 a game, 1.2–1.3 a cast)
  and A-r62 (1.35 a game, 1.2–1.4).
- **The other 29 cast 0–0.42 times a game.** When they do cast, a cast is
  worth 2.4–7.6. 24 of the 36 never cast at a first opportunity, and the
  mean share taken is 0.148 (SD 0.316).
- **So the recipe gives two modes:** casting almost never, or spamming (7 of
  36). Neither is selection. The spamming children are not stronger, but
  that says nothing about casting selectively.
- **What this means for the design:**
  - **Spam must be measured against the control, pair by pair.** The twelfth
    comparison's guard pooled arm B's casts alone. Pooled over these 36
    controls, troop value per Arrows cast is 1.0, because the 7 spamming
    children make 98% of the 48,474 casts. That guard would fail on the
    recipe's own baseline.
  - **Good casts a game rewards volume.** By spamming, A-r14 and A-r16 made
    0.65 and 0.59 good casts a game. The best of the other children with
    diagnostics v3, A-r15, made 0.09. Here good casts a game is reported, not
    a check. This changes the twelfth comparison's endpoint, so it is
    question 4 below.

### Why earlier treatments did not reach deterministic play

- **The tenth comparison's entropy bonus** became Arrows spam, at about 1.0
  elixir of troop value a cast.
- **The twelfth comparison's trade reward at w = 1:**
  - Sampled Arrows held at 0.67 a game, against 0.11 without the term.
  - The good share of casts rose from 7% to 21%.
  - Still, the best deterministic child made only 0.042 good casts a game.
- **The mechanism.** The expected policy-gradient push on an action's logit
  is its probability times its advantage.
  - The trade reward changed the advantage only of the casts that the
    rollouts happened to sample.
  - At the thirteenth comparison's decisions, the median Arrows probability
    was 0.19% for c3 and 0.11% for the w = 1 children
    (`~/edge_royale-runs/20261219-arrows-review.noindex/README.md`).

## Stage 1: empty-tile placebo (evaluation only)

### Question

At the same decisions, does Arrows at the model's own tile (the real trade)
score more than Arrows at an empty tile with the same delay?

### Population and games

- **Population:** the thirteenth comparison's 36 control children (`SL` A-r6
  to A-r17, `PS` A-r42 to A-r65), with c3 reported separately.
- **Games:** each model's 1,200 recorded development games.
- **Branches:** the same decisions as the thirteenth comparison, 8,875 in
  the controls and 280 for c3. Its 796 own casts are not branched, as
  before.
- **Inputs, bound by checksum:** `AB`'s `manifest.json` and `inputs.sha256`,
  and every `AB/branches/<model>.json` (through `AB/SHA256SUMS`).
- **Exposure:** these models already played forced Arrows games in the
  thirteenth comparison, so this adds nothing new.

### Placebo action

At each branch decision:

- **The decision:** its index and tick must equal the thirteenth
  comparison's record. It must still qualify, with the same forecast.
  Otherwise the branch has diverged, which is an instrument failure.
- **The card:** Arrows.
- **The delay:** the forced cast's recorded `delay_ticks`, kept as the owner
  asked. The tool also recomputes it from the delay head and must get the
  same value.
- **The tile is the empty tile.** Among the legal Arrows tiles whose cast
  would hit no enemy troop and no enemy tower:
  - hits are judged by the engine's own rule, at the positions forecast for
    the impact (`createImpactForecaster`);
  - the tile chosen is the one farthest from the nearest enemy troop or
    tower;
  - ties go to the lowest tile index.
- **Everything else is the same:** elixir, card cycle and timing equal the
  real cast's, so only the tile differs. After the placebo, every decision
  is the model's own.
- **Why the farthest tile:** the forecast cannot see troops the opponent plays
  during the 0.8 s flight, and the farthest tile is the least likely to
  catch one.
- **What it costs:** the in-flight Arrows mark in the model's observation
  (board channels 20 and 22) sits away from the enemy troops for 16 ticks.
  With the delay kept, the next decision comes after the impact in 84% of
  branches.
- **The alternative** is the nearest empty tile, which puts the mark beside
  the troops. Its risk is that a troop played during the flight gets hit.
  This is question 1.

### Games per branch

- **The own game** is replayed from the start. It must reproduce the
  recorded hashes and point, as before.
- **The cast game** is replayed with the thirteenth comparison's forced cast.
  It must reproduce that game's action-stream hash, final-state hash and
  point. This checks that the instrument is unchanged.
- **The placebo game** is new.

### Outcomes

- **Per branch:**
  - T = point(cast) − point(placebo);
  - P = point(placebo) − point(own);
  - T + P must equal the thirteenth comparison's Δ exactly. This is a
    check.
- **Per placebo cast,** from the engine's `spell_impact` event: whether it
  resolved, the troops hit and the tower damage. Realised hits are
  reported.

### Endpoints

- **Primary: T.** Each child's mean over its branches, then the mean over
  children with at least one branch, with a two-sided 95% t interval
  (n − 1 df). The labels are:
  - "trade better" if the lower bound is above 0;
  - "placebo better" if the upper bound is below 0;
  - otherwise "unresolved".
- **Reported without labels:**
  - P, by the same statistic: the effect of casting at nothing;
  - T's share of Δ (the ratio of the means);
  - T by the replaced own action (PASS or troop), by opponent, and for
    regulation and overtime;
  - placebo hits;
  - branch counts for every child;
  - c3's T and P, with intervals over its branches.

### Decision for going on to training (fixed before any game)

The checks are applied in order:

1. **An instrument failure or a missing child** stops the evaluation with no
   label and returns it to the owner. Instrument failures are:
   - an own or cast game that does not reproduce the thirteenth comparison;
   - a branch that diverged;
   - a recomputed delay that differs from the recorded one;
   - an illegal attempt by either side;
   - a branch with no empty tile;
   - placebo casts that actually hit something in more than 1% of branches.
2. **"trade better":** Stage 2's code, its pre-training checks, the
   iteration-0 check and the pilot go ahead under the December 20 approval.
   The comparison then returns to the owner before any of the 36 pairs is
   used ([decision](#owner-decision-on-december-20-2026)).
3. **"placebo better":** no training. The thirteenth comparison's gain was
   not from the trade. The spell-training line closes, and the next design
   is opening and lane variety. The 36 pairs stay untrained.
4. **"unresolved":** no training. The result returns to the owner with T and
   P. Opening and lane variety is the default next design. These findings
   and the 36 pairs are kept.

**Every outcome:** c3 stays live, and nothing is trained or promoted. c3's
result informs the owner but decides nothing.

### Size (Stage 1)

**Method:** a simulation of 20,000 draws a cell with these inputs:
- the thirteenth comparison's branch counts per child (7–381, median 278);
- a per-branch SD of T of 0.49 (the thirteenth comparison's Δ had 0.486),
  0.60 or 0.70;
- a spread across children of τ = 0.072 (estimated from the thirteenth
  comparison by method of moments) or 0.10.

The table shows the half-width of T's interval and the chance of "trade
better" at each true T:

| Per-branch SD | τ | Half-width | P(trade better) at T = +0.02 / +0.03 / +0.05 / +0.08 / +0.111 |
| --- | --- | --- | --- |
| 0.49 | 0.072 | 0.032 | 0.24 / 0.47 / 0.87 / 1.00 / 1.00 |
| 0.49 | 0.10 | 0.040 | 0.17 / 0.33 / 0.70 / 0.98 / 1.00 |
| 0.60 | 0.072 | 0.035 | 0.21 / 0.41 / 0.80 / 0.99 / 1.00 |
| 0.60 | 0.10 | 0.042 | 0.16 / 0.30 / 0.65 / 0.96 / 1.00 |
| 0.70 | 0.072 | 0.038 | 0.19 / 0.36 / 0.74 / 0.98 / 1.00 |
| 0.70 | 0.10 | 0.045 | 0.15 / 0.27 / 0.61 / 0.93 / 1.00 |

How to read it: per branch, Δ = T + P.
- If casting at nothing is worth nothing (P near 0), T is about +0.111, and
  "trade better" is all but certain.
- If the placebo carries more than half of the gain (T at most +0.05), the
  chance falls to 0.61–0.87.
- At T of +0.03 or less, "unresolved" is likely. Training for the trade
  would then rest on a small part of the measured gain anyway.

### Cost (Stage 1)

- 44,400 own replays, 9,155 cast replays and 9,155 placebo games: about
  63,000 games.
- The thirteenth comparison played 53,555 games in 59 minutes with 10
  workers. At that rate this takes about 70–90 minutes.
- Local only, with no AWS.

## Stage 2: training with counterfactual Arrows rows

This stage runs only if Stage 1 is "trade better".

### Question

Do counterfactual Arrows rows make the measured recipe's children stronger
by casting Arrows at profitable opportunities without spamming?

### Treatment

`train-arm --arrows-branch-rows` is new. It is off by default and has no
weight.

- **Where:** in each training game, at the candidate's first decision that
  meets the thirteenth comparison's trigger:
  - Arrows is legal;
  - the model's own Arrows tile is forecast to remove at least 4 elixir of
    enemy troop value at impact. The own tile is the legal tile that the
    behaviour actor's placement head ranks highest given Arrows, with the
    lowest index on ties.

  The rule and the code are the thirteenth comparison's
  (`arrowsOwnTileForecast`), now in sampled play.
- **No branch** if the card sampled at that decision is Arrows: the rollout
  already explores the cast.
- **The branch:**
  - It starts from copies of the engine, the sampler and each opponent's
    random state at that decision.
  - The collector plays the forced cast: Arrows at the own tile, with the
    delay head's top delay for it (`decideForcedArrowsCast`).
  - Every later decision is sampled from the same behaviour actor until the
    end of the game.
  - The copied sampler is advanced past the draws that the own decision
    used, so both continuations use the same random numbers from then on.
  - As implemented, the branch reaches the same state by replaying the game
    from its start, which is exact because the games are deterministic
    ([implementation](#stage-2-implementation-and-checks-before-the-pilot-december-20-2026)).
- **The rollout itself does not change.** The branch game is not a training
  episode. Its rows are not added, and nothing trains on them except the one
  row below.
- **The counterfactual row:**
  - ΔG = G_cast − G_own. G is each continuation's discounted reward-v1
    return at the branch decision (`assignDecisionRewards`).
  - In that game's update, the learner adds −ΔG × log π_card(Arrows | s) /
    count to the loss. Here s is the branch row's recorded state and card
    mask. count is the game's row count, the normalisation every row
    already has.
  - So the row counts like one ordinary row. Its advantage is the paired
    outcome difference, and it has no importance ratio.
  - It acts on the card head only. The aim and the delay are left to the
    usual update.
  - The critic and every other row's V-trace term do not change.
- **What it does:**
  - When the cast beat the model's own continuation, the probability of
    Arrows at that state rises. When the cast lost, it falls.
  - The push on the Arrows logit scales with ΔG, not with ΔG × π(Arrows), so
    the policy's current reluctance does not throttle it.
  - Once the policy casts at the first opportunity, that game has no branch,
    so the push stops by itself.
- **What it is not** (the owner's December 19 exclusions):
  - It is not a reward change. Every row's reward and return stay as they
    are, and no trade value enters the reward.
  - It is not an entropy or value term.
  - It is not runtime sampling: live play stays deterministic argmax.
  - It is not a handcrafted override: the runtime and the client do not
    change. The forecast trigger only chooses where training looks. The push
    comes from played-out games.
  - There is no weight to tune. If the pilot fails, a variant (more rows a
    game, or a larger row weight) would be a new design for the owner, not a
    retry.
- **Recording:**
  - With the flag off, collections, updates and checkpoints are today's,
    byte for byte.
  - With it on, it is recorded in collections, episode headers, the arm
    status, checkpoints and learner metrics.
  - It cannot change within an arm or across a resume. The learner refuses
    mixed collections, and the candidate recipe refuses the flag.
  - Each branch record keeps:
    - the decision index and tick;
    - the own tile and its forecast;
    - the own card and the forced delay;
    - G_own, which must equal the collection's discounted return at that
      row;
    - G_cast;
    - the branch game's hashes and point;
    - the cast's impact.

### Population

- **The 36 preserved pairs:**
  - BC seeds 20260830–20260865 with `FR`'s BC command (`bc --seed <s>
    --epochs 6` on the v4 subset cache), each through
    `initialize-full-grid`;
  - training plans r66–r101 (the plans and ledger are in `CV`).
- **Arm A (control):** the measured recipe: learned cadence, `full` loss,
  reward v1, plan mix, 24 iterations × 32 pairs (1,536 updates), torch seed
  20260926, full grid.
- **Arm B:** the same, plus `--arrows-branch-rows`.
- **Training data:** plan seeds only. The ledger must show that they miss
  the development seed list (seed file `a5d7cadc…`) that the thirteenth
  comparison and Stage 1 read.

### Built-in checks

- A and B start from the same parent (checksums).
- B's iteration-0 rollout games equal A's (64 of 64 action-stream and
  final-state hashes). B's iteration-0 collection equals A's in every field,
  with the branch records added.
- At each branch decision, the branch's state equals the rollout's: the
  decision index, the tick and the engine state hash. G_own equals the
  rollout row's discounted return to 1e-12.
- Arm A on c3's parent and plan (`CC`'s `b0-s20260750`, r32) ends on c3's
  final weights exactly, so the default path is unchanged.
- Every training, branch and evaluation game has 0 illegal attempts by either
  side.

### Pilot gate (outside the population)

- **Iteration-0 check first.** On `FR`'s r6–r8 parents, iteration 0 is
  collected with branches and no training. It reports, per parent, the
  branches a game, the mean ΔG and the share of branches with ΔG above 0.
  If the pooled mean ΔG is 0 or less, the rows can only push Arrows down, so
  the comparison stops and returns to the owner.
- **The pilot:**
  - Arm B runs on `FR`'s r6–r8 parents with their plans, the twelfth
    comparison's screen setup.
  - The references are the eighth comparison's A children on the same
    parents: A-r6 to A-r8, which took 0 of 274, 0 of 311 and 0 of 340 first
    opportunities in the thirteenth comparison.
- **Evaluation:** deterministic, on the development seeds, 1,200 games a
  child, with diagnostics v3 and the opportunity log.
- **Rule (fixed before the pilot):**
  - A pilot child is "selective" if it casts at 0.5 or more of its first
    opportunities and its Arrows average at least 1.5 elixir of troop value
    a cast.
  - The pilot passes if at least 2 of the 3 children are selective.
    Otherwise the comparison stops and returns to the owner, and the 36
    pairs stay untrained.
  - **Either way, it returns to the owner** (December 20 decision). A
    passed pilot only allows the owner's review of the 36-pair comparison.
  - Match scores are reported and choose nothing.
- **Why 0.5:** the gain from first opportunities is about the share taken ×
  0.025 (+0.111 a branch in 22% of games). Below 0.5, the expected gain is
  below +0.013. That is under half of what 36 pairs can find with an 80%
  chance at any planning SD ([below](#size-power-for-the-36-preserved-pairs)).
- **Why 1.5:** it is the owner's spam guard, half of Arrows' cost. The
  spamming controls average 0.8–1.4.
- **One setting, no dose search:** a failed pilot is not followed by another
  setting.

### Evaluation

- Each final child plays deterministic, learned-cadence games on the
  development seeds.
- It plays 200 pairs against each of the retired v1, the heuristic and
  aggressive: 1,200 games, with the repeat and legality checks.
- Each evaluation carries:
  - diagnostics v3;
  - the opportunity log (`arrowsOpportunityLog`): the first qualifying
    decision, and whether the child cast there.

### Endpoints

n = 36 pairs, with two-sided 95% t intervals (n − 1 df).

- **Primary: match strength.** d = B − A in the primary score, the
  equal-weight mean of the three opponents' scores. The labels are:
  - "B stronger" if the lower bound is above 0;
  - "B weaker" if the upper bound is below 0;
  - otherwise "unresolved".

  Whether the lower bound is above −0.05, the earlier comparisons' margin,
  is reported too.
- **Secondary check, spell quality:** o = B − A in the share of first
  opportunities taken.
  - A child's share is its casts at the first qualifying decision divided by
    its games that have one, pooled over its 1,200 games.
  - The label is "B takes more" if the lower bound is above 0.
  - A pair in which either child has no opportunity is left out, and the
    number left out is reported.
- **Secondary check, spam:** b = B − A in Arrows casts a game that are not
  good. That is casts minus good casts, where a good cast lands with troop
  value of at least 3.
  - The label is "B spams more" if the lower bound is above 0.
  - Seven of the 36 controls spam at 1.35–7.0 casts a game, so b has heavy
    tails. It flags spam that rises across arm B, as the entropy bonus's did,
    and not one more spamming child by chance. The spamming children are
    counted below.
- **Reported without labels** (per child, per arm and paired):
  - good casts a game;
  - troop value per Arrows cast, pooled and per child;
  - net Arrows trade a game;
  - per arm, the children below 1.5 elixir per cast with at least 0.1 casts
    a game;
  - Fireball casts and their value;
  - Giant plays, the clog share, stacking and sameness;
  - each opponent's score and the median d;
  - per iteration: branches, the mean ΔG and sampled Arrows plays;
  - paired selectivity
    ([owner, December 20](#paired-selectivity-reported-owner-december-20)).

### Decision (fixed before output)

The checks are applied in order:

1. **An engineering-invalid child or an incomplete result:** no labels, and
   the result returns to the owner.
2. **Carry:** d is "B stronger", o is "B takes more", and b is not "B spams
   more". The next step is the design of a candidate campaign with the flag.
   That needs:
   - `CANDIDATE_RECIPE` to accept the flag;
   - fresh provenance;
   - a selection rule;
   - the full evaluation;
   - the owner's promotion decision.
3. **d "B stronger" but o not "B takes more":** not carried. The gain did not
   come from taking opportunities. It is reported, and the owner decides.
4. **d "B stronger" and o "B takes more", but b "B spams more":** not
   carried. The spam is reported.
5. **d "unresolved":** not carried. The report gives d against the −0.05
   margin, o and b, and the owner decides. Opening and lane variety is the
   default next design.
6. **d "B weaker":** not carried. The spell-training line closes, and
   variety comes next.

**Every outcome:** no child is a promotion candidate, and every export
stays `diagnostic_only_not_promotable`. c3 stays live.

### Failures

As in the eleventh and twelfth comparisons:
- an infrastructure failure gets one retry with identical settings;
- a repeatability or legality refusal is never retried and makes the child
  engineering-invalid;
- a collapse or non-finite stop is a recipe outcome, scored with the last good
  actor;
- an engineering-invalid child blocks the carry decision and the favourable
  labels;
- a missing parity report, primary score, o or b makes the result
  incomplete;
- no run is removed or replaced for its score.

### Size (power for the 36 preserved pairs)

**Method:** noncentral t, two-sided α = 0.05, n = 36. The planning SDs of d
are the recipe's earlier paired spreads:
- 0.058 (the eighth comparison);
- 0.062 (the eleventh without its outlying pair B-r59);
- 0.082 (the sixth);
- 0.104 (the eleventh).

| SD of d | Half-width | P(B stronger) at +0.01 / +0.02 / +0.026 / +0.03 / +0.04 / +0.05 | Gain found with 80% chance | P(lower bound > −0.05) at 0 / −0.02 |
| --- | --- | --- | --- | --- |
| 0.058 | 0.020 | 0.17 / 0.52 / 0.74 / 0.85 / 0.98 / 1.00 | 0.028 | 1.00 / 0.85 |
| 0.062 | 0.021 | 0.15 / 0.47 / 0.69 / 0.81 / 0.96 / 1.00 | 0.030 | 1.00 / 0.81 |
| 0.082 | 0.028 | 0.11 / 0.30 / 0.46 / 0.57 / 0.81 / 0.94 | 0.039 | 0.94 / 0.57 |
| 0.104 | 0.035 | 0.08 / 0.20 / 0.31 / 0.39 / 0.61 / 0.80 | 0.050 | 0.80 / 0.39 |

At a true d of 0, "B stronger" and "B weaker" each come out with a chance of
0.025.

- **What to expect:**
  - +0.026 is the thirteenth comparison's full-suite change for one cast at
    every first opportunity, followed by the model's usual play.
  - A trained child takes some share of first opportunities, which gives
    about the share × 0.025.
  - It may also cast at later opportunities, which were not tested.
  - It may change elsewhere, in either direction. The twelfth comparison's
    w = 10 children scored −0.033 over 3 parents.
  - A plausible range is 0 to +0.03.
- **Put plainly:** across that range, 36 pairs give "B stronger" with a
  chance of 0.2–0.85. "Unresolved" is a likely result even if the training
  works.
- **More pairs:**
  - For an 80% chance at +0.026, the four SDs need 42, 47, 81 and 128 pairs.
  - With 72 pairs, the chances at +0.026 would be 0.96, 0.94, 0.76 and 0.55.
  - More pairs need fresh BC seeds and plans beyond the preserved 36, at
    about 9.5 hours for each further 36 pairs.
  - This is question 5, and the recommendation is 36.
- **The secondary checks:**
  - o should resolve if the pilot passes. The controls' share averages 0.148
    (SD 0.316). With B at 0.5 or more and a similar spread, o's half-width
    would be about 0.16.
  - b's half-width is likely about one cast a game, so it flags only a clear
    rise in spam.

### Cost (Stage 2)

| Stage | Time |
| --- | --- |
| Reproduction of c3 (one arm A) | about 7 min |
| Iteration-0 check and pilot (3 arms, 3 evaluations) | about 45 min |
| BC parents (36, about 3 min each) | about 108 min |
| Arms (72, about 9 min each with branches, two at a time) | about 325 min |
| Evaluations with the opportunity log (72, about 2 min each) | about 145 min |
| `npm test`, preflight and analysis dry run | about 15 min |
| **Total, local only** | **about 11 hours** |

- **About the arm estimate:** an arm took about 7 minutes in the twelfth
  comparison's screen. The estimate adds the branches, which cover perhaps
  a quarter to two fifths of games from mid-game, and the forecast at
  decisions before the first opportunity.
- These are upper estimates. The eleventh comparison planned 7 hours and
  took about 4.

## Before freezing

### Stage 1

- **A code checkpoint, off by default:** `arrows-branch --placebo`. It reads
  the thirteenth comparison's branch reports and plays the own, cast and
  placebo games, using the empty-tile rule. Tests cover:
  - the farthest-tile rule on constructed states, including ties, a tile
    that would hit a tower being excluded, and the error when no tile is
    empty;
  - the placebo using the recorded delay, with an error if the recomputed
    delay differs;
  - the cast replay equalling the thirteenth comparison's game;
  - a diverged branch throwing;
  - impact logging;
  - evaluations unchanged byte for byte with the option off;
  - `PYTHON=/usr/local/bin/python3 npm test`.
- **A smoke on models outside the population:** S-w3-r6, S-w3-r7 and
  S-w10-r8, from the thirteenth comparison's smoke branch reports
  (`AB/smoke/branches/`).
- **An analysis dry run** on synthetic inputs, covering:
  - each label;
  - each instrument failure;
  - a missing child;
  - a child without a branch;
  - placebo hits above 1%.
- **Freeze:** one `FROZEN.txt` binds the plan, runner, analysis, a source
  snapshot and the input checksums, including the thirteenth comparison's
  branch reports, before any placebo game. The run directory is `AP` =
  `~/edge_royale-runs/<date>-arrows-placebo.noindex/`.

### Stage 2 (only after "trade better")

- **A code checkpoint, off by default:** the branch in the sampled
  collector, the branch records, the learner's row, and the recording and
  refusals. Tests cover:
  - collections and updates unchanged byte for byte with the flag off;
  - the rollout unchanged with branches on;
  - the branch replaying the rollout up to its decision;
  - the sampler staying aligned;
  - G_own equalling the row's return;
  - ΔG on a constructed game;
  - the learner's added gradient equalling −ΔG ∇ log π_card(Arrows | s) /
    count, checked against a manual computation;
  - no branch when the sampled card is Arrows;
  - the candidate recipe's refusal;
  - a resume keeping the flag.
- **The reproduction of c3** (above).
- **The seed ledger** for BC seeds 20260830–20260865 and plans r66–r101, as
  in `CV`, plus:
  - a check against the development seed list;
  - the pilot's plans r6–r8.
- **The iteration-0 check and the pilot gate.**
- **The runner:** `CV`'s prepared runner (`run.py`, never frozen), changed
  in three ways:
  - arm B's flag is swapped;
  - its iteration-0 check is replaced by the branch checks above;
  - the opportunity log is added to the evaluations.

  Runner checks and a smoke on parents outside the population come before
  the freeze.
- **An analysis dry run** covering every label and decision path. It
  includes pairs without an opportunity, the boundaries of the spam check
  and the paths to an incomplete result.
- **Freeze:** one `FROZEN.txt` before any comparison output. The run
  directory is `AT` = `~/edge_royale-runs/<date>-arrows-training.noindex/`.

## What it does not test

- Fireball and Giant (reported only), stacking and sameness.
- Casting below the 4-elixir trigger. Nothing teaches where not to cast below
  it, except the ordinary update; the spam check watches the outcome.
- In Stage 1, opportunities after the first one in a game.
- Whether a placebo at the nearest empty tile, beside the troops, would
  differ from one at the farthest.
- Humans, live play, the production learner, or more than 1,536 updates.

## Questions for the owner

Each question has a recommended answer.

1. **Placebo tile.** Recommended: the farthest empty tile. The alternative
   is the nearest empty tile: its mark sits beside the troops, but a troop
   played during the flight may be hit.
2. **Going on after "trade better".** Recommended: Stage 2 goes ahead under
   this approval, through its checks, the pilot and the freeze. The
   alternative is to return to you with the Stage 1 result first.
3. **Treatment.** Recommended: counterfactual Arrows rows at one ordinary
   row's weight, as a fixed setting with no screen.
4. **Spell-quality check.** Recommended: the share of first opportunities
   taken. It replaces good casts a game, the December 15 endpoint, because
   the spamming controls make the most good casts. Good casts stay reported.
5. **Size.** Recommended: 36 pairs with direction labels, accepting that
   "unresolved" is likely at a gain of +0.03 or less. The alternative is to
   add fresh pairs: 72 pairs would take about 9.5 more hours and new BC
   seeds and plans.
6. **Pilot gate.** Recommended: at least 2 of 3 selective children. The
   alternative is no pilot.

## Owner decision on December 20, 2026

The owner's answers, by question:

1. **Placebo tile:** the farthest empty tile, as recommended.
2. **Going on after "trade better":** changed from the recommendation.
   - Stage 1's progression rule is approved as written and fixed.
   - After "trade better", the counterfactual-row implementation (one fixed
     setting) and the three-parent pilot are authorized. That covers the
     Stage 2 code checkpoint, its tests, the reproduction of c3, the
     iteration-0 check and the pilot on `FR`'s r6–r8 parents, with their
     evaluations.
   - The pilot gate stays, as written.
   - **Even if the pilot passes, the comparison returns to the owner for
     review before any of the 36 preserved pairs is used.** No BC parent is
     trained from seeds 20260830–20260865, and no arm runs on plans
     r66–r101, before that review.
3. **Treatment:** counterfactual Arrows rows at one ordinary row's weight,
   as a fixed setting with no screen, as recommended.
4. **Spell-quality check** and 5. **Size:** not changed. They stand as
   drafted, and the review before the 36 pairs confirms them.
6. **Pilot gate:** at least 2 of 3 selective children, as recommended.

Also decided:

- **Paired selectivity is reported in the final comparison**
  ([below](#paired-selectivity-reported-owner-december-20)). It is reported
  only and decides nothing.
- Match strength stays the primary endpoint.
- Every existing exclusion stays: no reward change or trade value in the
  reward, no entropy or value term, no more reward-weight tuning, no
  combined entropy and value terms, no runtime sampling and no handcrafted
  spell override. The runtime and the client do not change.
- c3 stays live, and every export stays `diagnostic_only_not_promotable`.

### Paired selectivity (reported; owner, December 20)

Added to the Stage 2 final comparison's reports. It uses the pilot gate's
definition: a child is "selective" if it casts at 0.5 or more of its first
opportunities and its Arrows average at least 1.5 elixir of troop value a
cast. A child that never casts is not selective.

- **The paired table:** the number of pairs in each cell of A selective or
  not × B selective or not, and the two discordant counts.
- **Paired differences, B − A,** each with a two-sided 95% t interval over
  the pairs where both children cast Arrows at least once, and the number
  of pairs left out:
  - troop value per Arrows cast;
  - the good share of casts (good casts over casts).
- The share of first opportunities taken is already the spell-quality check
  o, so it is not repeated.
- None of these carries a label or enters the decision.

## Stage 1 result (December 20, 2026)

**"Trade better": T = +0.162 [+0.138, +0.186].** T is each child's mean of
point(cast) − point(placebo) over its branches, then the mean over all 36
children (every child had a branch), with a 95% t interval. The SD across
children was 0.071 and the median +0.162. Under the frozen rule, Stage 2's
code checkpoint, its pre-training checks, the iteration-0 check and the
three-parent pilot go ahead. The comparison then returns to the owner
before any of the 36 preserved pairs is used. Nothing was trained or
promoted, and c3 stays live.

The record is `AP/analysis.md` and `analysis.json`, with per-model reports
in `AP/placebos/` (`AP` = `~/edge_royale-runs/20261220-arrows-placebo.noindex/`).

- **Before the run:**
  - The tooling is `arrows-branch --placebo`
    ([training doc](EDGER_TRAINING.md#decision-cadence-diagnostic-local-only-never-promotable)),
    with 6 tests in `tests/edger-arrows-placebo.test.js`.
    `PYTHON=/usr/local/bin/python3 npm test` passed 342/342 on Node
    v26.13.1.
  - The source is `AP/source/` = `git archive 34087f4` plus
    `source.patch`. Its `scripts/`, `src/` and `tests/` equal the working
    tree.
  - `make-manifest.py` bound 187 input files to the thirteenth comparison's
    checksums.
  - The smoke (`run.py --smoke` on S-w3-r6, S-w3-r7 and S-w10-r8, outside
    the population) reproduced all 36 own games and 6 cast games. Its 6
    placebos hit nothing.
  - `dryrun.py` gave the expected outcome in all 18 synthetic cases.
  - `FROZEN.txt` (14 files) was written at 01:06 local on December 20,
    before any placebo game.
- **The run:** `run.py` ran from 01:07 to 02:17 local (70 minutes). All 37
  models finished on the first attempt, with no instrument failure:
  - all 44,400 own games reproduced their evaluations and recorded
    opportunities;
  - all 9,155 cast games reproduced the thirteenth comparison's hashes,
    points and delays, and T + P equalled the recorded Δ in every branch;
  - every placebo was Arrows at an empty tile with the recorded delay;
  - there were 0 illegal attempts.

  **Placebo hits:** 0 of 9,155. No placebo cast hit a troop or a tower. The
  mean distance to the nearest enemy was 18.2 tiles, and 99.1% of placebos
  resolved before the end. `FROZEN.txt` verified after the run (14/14), and
  `AP/SHA256SUMS` covers 141 files.

Reported without labels (children with a branch):

| Measure | Children | Mean | 95% t |
| --- | --- | --- | --- |
| P = placebo − own | 36 | −0.051 | [−0.095, −0.008] |
| Δ = cast − own (recomputed; equals the thirteenth) | 36 | +0.111 | [+0.079, +0.143] |
| T, own action PASS | 31 | +0.142 | [+0.122, +0.161] |
| T, own action a troop | 36 | +0.163 | [+0.137, +0.189] |
| T, regulation branches | 36 | +0.140 | [+0.114, +0.166] |
| T, overtime branches | 32 | +0.239 | [+0.210, +0.269] |
| T against the retired v1 (`edger`) | 36 | +0.180 | [+0.149, +0.210] |
| T against the heuristic | 36 | +0.118 | [+0.084, +0.152] |
| T against aggressive | 36 | +0.174 | [+0.135, +0.213] |

- **T's share of Δ is 1.46.** Casting at nothing cost points (P below 0),
  so the trade is worth more than the thirteenth comparison's Δ showed.
  - Pooled over 8,875 branches, the cast beat the placebo in 1,770 and lost
    in 405.
  - The placebo beat the own action in 912 and lost in 1,151.
- **Per child,** T ranged from −0.034 (A-r56, a spamming child with few
  branches) to +0.429. Branches per child ranged from 7 to 381.
- **c3** (reported only; decides nothing): 280 branches. T was +0.129
  [+0.079, +0.178] and P −0.036 [−0.091, +0.019] over its branches. The cast
  beat the placebo in 45 and lost in 9.
- **What it shows:** at these decisions, the gain comes from what the cast
  hits. Spending the elixir, cycling the card and waiting the delay do not
  produce it: alone, they cost points.
- **What it does not show:** that training will teach the cast, or that a
  trained policy gains as much. Stage 2 asks that.

## Stage 2: implementation and checks before the pilot (December 20, 2026)

Under the December 20 approval, after Stage 1's "trade better". The run
directory is `AT` = `~/edge_royale-runs/20261220-arrows-training.noindex/`.

- **The code** is `train-arm --arrows-branch-rows` (also `collect`), as
  specified under [Treatment](#treatment)
  ([training doc](EDGER_TRAINING.md#decision-cadence-diagnostic-local-only-never-promotable)).
  One choice differs from the text:
  - **Replay, not a copy.** The branch replays the game from its start with
    the same seeds. At the branch decision, the collector first draws the
    sampled decision, so the sampler stays aligned as the design asks. It
    then checks the engine state hash and the sampled indices against the
    rollout's, and only then plays the forced cast. A mismatch throws.
  - The rows before the branch must equal the rollout's.
  - The continuation is the one a copied state would give, at the cost of
    replay time. The design's checks (the same decision index, tick and
    state hash, and G_own equal to the rollout's return) are built in.
- **Tests:**
  - `tests/edger-arrows-training.test.js` (4 tests). They cover:
    - the rollout being unchanged by the branch log;
    - the branch replaying the rollout up to its decision;
    - the sampler staying aligned, and a changed state hash or draw
      throwing;
    - G_own, G_cast and ΔG on a game with a branch;
    - no branch when the rollout sampled Arrows;
    - an episode body unchanged byte for byte with the flag;
    - `train-arm` and `collect` recording, refusing the other settings,
      keeping the flag across a resume and changing the update;
    - `convert-collection` refusing the rows.
  - `tests/test_edger_v2_cadence.py` (5 tests). They cover:
    - the added gradient equalling −ΔG ∇ log π_card(Arrows | s_k) / rows by
      a manual computation, in each microbatch position, on the card and
      trunk only;
    - ΔG = 0 giving the earlier update exactly;
    - the push following the sign of ΔG;
    - every record check;
    - the setting being recorded and fixed for an arm.
  - The candidate recipe's refusal is in
    `tests/edger-candidate-campaign.test.js`.
  - `PYTHON=/usr/local/bin/python3 npm test` passed 346/346 on Node
    v26.13.1.
- **Source:** `AT/source/` = `git archive 34087f4` plus `source.patch`. Its
  `scripts/`, `src/` and `tests/` equal the working tree.
- **Reproduction of c3 (`AT/repro/`): passed.** It ran arm A without the
  flag on `CC`'s c3 parent and plan r32, from `AT/source/`:
  - 1,536/1,536 games equal;
  - weights equal in 24/24 iterations;
  - final weights equal c3.
- **The pilot's freeze (`AT/pilot/`).**
  - `plan.md` restates the pilot's rules with this run's settings,
    including the per-cast measure: troop value / landed Arrows casts. That
    is the measure in the record above and the twelfth comparison's guard.
  - `FROZEN.txt` binds the plan, `prepare.sh`, `prescreen.sh`,
    `prescreen.py`, `run.sh`, `summarize.py`, the dry run, `inputs.sha256`
    (31 external files), `source.sha256` and the reproduction. It was
    written at 04:32 local, before any pilot output.
  - Before it:
    - the dry run gave the expected outcome in 22/22 cases (the gate, the
      selectivity boundaries and every decision path);
    - a smoke ran every script on `FR`'s r9 parent, outside the pilot and
      the 36 pairs, with tiny settings;
    - a tampered copy of the smoke's iteration 0 showed that the check
      reports a changed body, a changed entry and a G_own off by 1e-9.
- **Ledger:** no training seed of plans r6–r8 is a development seed.
- **Iteration-0 check (`AT/pilot/prescreen.json`): passed. Pooled mean ΔG
  +0.398 over 46 branches (74% above 0).**
  - **Checks:** on each parent, A's 64 games equal `SL`'s arm A iteration 0.
    B's games, collection, headers and bodies equal A's, with the branch
    records added. Every branch record matches A's episode body, and the
    branch games had 0 illegal attempts.
  - **Per parent:**

    | Parent | Opportunities | Sampled Arrows there | Branches a game | Mean ΔG | ΔG above 0 | ΔG below 0 |
    | --- | --- | --- | --- | --- | --- | --- |
    | r6 | 13 | 2 | 0.17 | +0.514 | 73% | 27% |
    | r7 | 22 | 2 | 0.31 | +0.623 | 95% | 0% |
    | r8 | 16 | 1 | 0.23 | +0.014 | 47% | 47% |

  - Every forced cast resolved and was good.

## Pilot result (December 20, 2026)

**"Failed": 0 of 3 children are selective.** Under the frozen rule, the
comparison stops and returns to the owner, and the 36 preserved pairs stay
untrained. Nothing is promoted, and c3 stays live. The record is
`AT/pilot/summary.md` and `summary.json`, with `AT/README.md`.

- **The run:** `run.sh` ran from 04:33 to 04:56 local.
  - All three arms completed 24 iterations on the first attempt (12–16
    minutes each), with 0 illegal attempts in their branch games.
  - Every child is valid:
    - its iteration-0 games equal the pre-screen's;
    - its 1,200 evaluation games are its own deterministic games, with
      diagnostics v3 and 0 illegal attempts;
    - its opportunity log reproduced every game.
  - `FROZEN.txt` verified after the run.

| Child | First opportunities taken | Troop value per landed Arrows | Selective | Arrows a game | Not good a game | Primary score | Reference primary (A) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| B-r6 | 0.035 (10 of 282) | 2.33 | no | 0.36 | 0.27 | 0.907 | 0.902 |
| B-r7 | 0.794 (135 of 170) | 1.29 | no | 5.23 | 4.43 | 0.872 | 0.848 |
| B-r8 | 0.937 (148 of 158) | 0.91 | no | 6.94 | 6.30 | 0.861 | 0.877 |

The references, A-r6 to A-r8, took 0 of 274, 0 of 311 and 0 of 340 first
opportunities. They cast 0, 0.001 and 0 Arrows a game.

- **Two failure modes, both of them ones the gate guards against:**
  - **B-r7 and B-r8 take first opportunities because they spam.** They cast
    5.2 and 6.9 Arrows a game at 1.29 and 0.91 elixir per landed cast, below
    the 1.5 guard. That is like the thirteenth comparison's spamming
    controls (6.3–7.0 a game, 0.77–1.05). Their net Arrows trade was −9.0
    and −14.5 elixir a game.
  - **B-r6 still almost never casts at a first opportunity** (3.5%), though
    its casts are worth 2.33 each.
- **Training rollouts** (descriptive; sampled Arrows a game, iteration 0 →
  23, against the same parents' arm A in the eighth comparison):

  | Parent | Arm A (no rows) | Arm B (rows) | Arm B peak |
  | --- | --- | --- | --- |
  | r6 | 1.44 → 0.36 | 1.44 → 0.98 | 2.67 |
  | r7 | 1.45 → 0.06 | 1.45 → 5.97 | 5.97 |
  | r8 | 1.83 → 0.27 | 1.83 → 6.69 | 6.69 |

  - Without the rows, the recipe trains Arrows out. With them, two of three
    children learned to cast Arrows everywhere, not only at opportunities.
  - As designed, branches stopped once the rollouts cast at the opportunity
    themselves: from 0.31 to 0.03 a game for B-r7, and from 0.23 to 0.02 for
    B-r8. Nothing pulled the spam back down.
- **Reading (interpretation, not tested):** the row raises log π(Arrows) at
  one state a game. The push spread to states that were not opportunities.
  Within 24 iterations, the ordinary V-trace rows on the sampled spam casts
  did not undo it. The design expected the push to stop by itself, and it
  did, but only after the policy cast nearly everywhere.
- **Match scores** (reported; decide nothing): B − A in the primary score
  was +0.005, +0.024 and −0.016. There is one pair per parent, so these
  support no reading.
- **What it means:** at this setting, the treatment did not teach
  selection. Like the tenth comparison's entropy bonus, it became Arrows
  spam in deterministic play. Under the design, a variant is a new design
  for the owner, not a retry. Examples are more rows a game, a larger
  weight, or rows that also push Arrows down where a cast is poor.

### For the owner

The frozen rule ends this comparison here. The open choice is what comes
next:
- **Recommended: close the spell-training line and turn to opening and lane
  variety.** That design has been queued since December 3. Three treatments
  have now tried to raise profitable spell use:
  - the entropy bonus became spam;
  - the trade reward did not reach deterministic play;
  - these rows became spam in two of three children.

  The 36 preserved pairs would stay fresh for the next comparison.
- **Alternative: a new spell design.** It would pair the positive rows with
  negative ones, for example branches that compare a sampled poor cast with
  the model's own alternative, so spam costs as much as selection gains. It
  would need its own design, pilot and approval. The trigger, branch and
  recording code from this comparison would carry over.

## Owner decision on December 21, 2026

- **The spell-training line is closed for now.** No new spell design is
  commissioned, and the counterfactual-row flag stays off by default.
- **Next is design work only, on opening and lane variety**
  ([design](EDGER_LANE_VARIETY_COMPARISON.md)). Its objective is meaningful
  strategic variety within a single deterministic policy, while preserving
  match strength.
  - It needs a preliminary diagnostic, a small pilot with a predefined
    stopping rule, endpoints, statistical power and match-strength
    safeguards.
  - It must guard against superficial diversity from mirrored placements,
    arbitrary lane switching and different fixed preferences across trained
    models.
  - Nothing is implemented or trained before the owner approves it.
- **All 36 preserved pairs stay untrained and unread** (BC seeds
  20260830–20260865, plans r66–r101 in `CV`).
- **Kept as a future research direction: the positive-and-negative
  counterfactual spell design** ([options](#for-the-owner)).
  - It would pair this comparison's positive rows at good opportunities
    with negative rows at sampled poor casts, so that spam costs as much as
    selection gains.
  - This comparison's trigger, branch and recording code would carry over.
  - It would need its own design, pilot and approval.
- Every existing exclusion stays, and c3 stays live.

## Validation

December 21, 2026 (the owner's decision): docs only. No code changed,
nothing was trained, and no games were run.


December 20, 2026 (Stage 2: code, reproduction of c3, iteration-0 check and
pilot). Node v26.13.1 (arm64, `~/.local/bin`), Python `/usr/local/bin/python3`:
- **Tests** (working tree):
  - `PYTHON=/usr/local/bin/python3 npm test` passed 346/346;
  - `node --test tests/edger-arrows-training.test.js` passed 4/4;
  - `/usr/local/bin/python3 -m pytest -q tests/test_edger_v2_cadence.py`
    passed 37/37.
- **Snapshot:** `diff -r -x .DS_Store -x __pycache__` found `AT/source/`
  equal to the working tree in `scripts/`, `src/` and `tests/`, and `shasum
  -a 256 -c ../source.sha256` passed (187 files).
- **Reproduction of c3:** `AT/repro/run.sh > run.log 2>&1` (exit 0), then
  `/usr/local/bin/python3 -I check.py` passed.
- **Before the pilot's freeze**, in `AT/pilot/`:
  - `/usr/local/bin/python3 -I dryrun.py` gave 22/22.
  - The smoke ran `prepare.sh`, `prescreen.sh` and `run.sh` with
    `PILOT_DIR=<scratch> PILOT_SMOKE=1 PILOT_PARENTS="r9:20260727"
    PILOT_PAIRS=8 PILOT_ITERATIONS=1 PILOT_EVAL_PAIRS=2`. All exited 0.
  - `prescreen.py` on a tampered copy reported all three changes.
  - `shasum -a 256 -c inputs.sha256` passed (31 files).
- **The pilot,** in `AT/pilot/` after `FROZEN.txt`:
  - `./prepare.sh > prepare.log 2>&1` (exit 0; the ledger passed);
  - `./prescreen.sh > prescreen.log 2>&1` (exit 0; the gate passed);
  - `./run.sh > run.log 2>&1` (exit 0; 0 of 3 selective).
- **After the run:** `shasum -a 256 -c FROZEN.txt` passed (13/13).
  `AT/SHA256SUMS` covers 5,770 files, and `shasum -a 256 -c SHA256SUMS`
  passed.
- The rollout comparison came from each arm's `iter*/collection.json`
  (`sampled_play_summary.deployments_by_card`; `/usr/local/bin/python3 -I`,
  inline).

December 20, 2026 (Stage 1). Node v26.13.1, in `AP`:
- `PYTHON=/usr/local/bin/python3 npm test` passed 342/342 on the working
  tree.
- `/usr/local/bin/python3 -I make-manifest.py` bound 187 inputs, and
  `shasum -a 256 -c inputs.sha256` passed.
- Pre-freeze:
  - `/usr/local/bin/python3 -I run.py --smoke` (S-w3-r6, S-w3-r7 and
    S-w10-r8) passed;
  - `/usr/local/bin/python3 -I dryrun.py` gave 18/18.
- The run was `/usr/local/bin/python3 -I run.py > runner.log 2>&1` (exit 0,
  01:07–02:17 local).
- Afterwards, `shasum -a 256 -c FROZEN.txt` (14/14) passed, and
  `SHA256SUMS` covers 141 files.

December 19, 2026 (this draft): docs only. No code changed, nothing was
trained and no games were run.
- **Sizes:**
  - Stage 2 used noncentral t (`scipy.stats.nct`).
  - Stage 1 used a 20,000-draw simulation with the thirteenth comparison's
    branch counts per child.
  - Both ran in a scratch script under `/usr/local/bin/python3 -I`.
- **Reads:** the spam, opportunity-share, delay and tower-damage reads came
  from `AB/branches/*.json` and the evaluations `AB/manifest.json` binds
  (`/usr/local/bin/python3 -I`, inline).
