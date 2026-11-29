# Tenth comparison: card-choice entropy bonus — design for approval (November 29, 2026)

**Status: proposed November 29, 2026, for the owner's decision. Nothing has
been implemented, trained or frozen.** This is the first comparison of
`progress.md` Next Task 2 (improve c3 from the owner's November 28
play-test). It follows the [c3 playstyle baseline](EDGER_C3_PLAYSTYLE.md).
Every number below is read from saved outputs or from the code at `161e7c6`.

## Summary

- **Giant and the spells disappear during RL, not BC.** c3's BC parent, sampled
  at temperature 1, played Giant, Arrows and Fireball 3.6 times a game. c3's
  last training rollout (iteration 23) played them 0.3 times a game. Over the campaign's 12
  runs, Giant fell from 1.97 to 0.25 sampled plays a game and Fireball from
  0.81 to 0.06. Arrows went either way: some runs dropped it, and others
  played it more than their parent.
- **The same recipe gives very different card use, and selection picked one of
  the most collapsed runs.** Across the 12 runs of c3's recipe, Giant use
  ranges from 0 to 0.56 plays a game and Arrows from 0 to 7.0. No run casts
  Fireball. c3 is one of nine runs that hold Giant, Arrows and Fireball in
  hand 95–98% of the time, and its troops are the most stacked. The two runs
  that cycle them most (c4, c12) do it by casting Arrows at almost nothing,
  about 1 elixir of value per 3-elixir cast, and they are among the three
  weakest. Every run
  opens the same way and favours one lane.
- **Recommendation: test approach (a) first, as a bonus on the entropy of the
  card choice alone** (which card to play, PASS excluded), against the
  measured recipe, on 24 fresh parent pairs. Approach (c), play-time sampling,
  would not bring the cards back and costs play. Approach (b) needs a new
  opponent and targets stacking, not card use, so it goes second.
- **Endpoints:** match score, with the −0.05 margin of the ninth comparison;
  the clog share, how often Giant, Arrows and Fireball sit in the hand; and a
  guard against Arrows spam. Stacking and sameness are reported, not
  labelled.
- **No child is a candidate.** If the bonus carries, the next step is the
  design of a candidate campaign with it.
- **Cost:** about 6 hours with 24 pairs (4 with 12), local only, including a
  dose screen on parents outside the comparison.

## What the training record shows

Read from `CC` (`~/edge_royale-runs/20261123-candidate-campaign.noindex/`,
the campaign that produced c3): each run's `iterN/collection.json` (the
rollout games, sampled at temperature 1 from the model before that
iteration's update), `iterN/learner-metrics.json`, and the deterministic
selection games in `selection/<run>/`.

### RL removes Giant and Fireball

| Sampled plays per game (12 runs) | Giant | Arrows | Fireball |
| --- | --- | --- | --- |
| Iteration 0 (the BC parent) | 1.97 | 1.70 | 0.81 |
| Iterations 18–23 | 0.25 | 1.81 | 0.06 |

- c3's own rollouts: Giant 100, Arrows 104 and Fireball 29 in iteration 0's
  64 games; 8, 10 and 2 in iteration 23's.
- The card entropy on rows with a real card choice fell from 0.39–0.85 nats in
  iteration 0 to 0.06–0.22 in iteration 23 (c3: 0.39 to 0.095). Placement
  and delay entropy fell too.
- Giant and Fireball fell in every run. Arrows did not: per run, Giant,
  Arrows and Fireball together went from 3.6–5.6 sampled plays a game to
  0.1–7.3 (c4, c7 and c12 kept or raised them, mostly through Arrows).

### The same recipe, very different card use

Deterministic selection games (100 pairs against each of the retired v1, the
heuristic and aggressive; 600 games a run):

| Run | Selection mean | Giant | Arrows | Fireball |
| --- | --- | --- | --- | --- |
| c1 | 0.807 | 0 | 0 | 0 |
| c2 | 0.893 | 0 | 0 | 0 |
| **c3** | **0.918** | 0 | 7 | 0 |
| c4 | 0.828 | 9 | 3,464 | 0 |
| c5 | 0.907 | 0 | 33 | 0 |
| c6 | 0.882 | 159 | 0 | 0 |
| c7 | 0.900 | 102 | 2,163 | 0 |
| c8 | 0.897 | 332 | 113 | 0 |
| c9 | 0.858 | 0 | 0 | 0 |
| c10 | 0.872 | 0 | 104 | 0 |
| c11 | 0.873 | 21 | 10 | 0 |
| c12 | 0.793 | 27 | 4,214 | 0 |

- No run casts Fireball. Five runs play Giant at least 20 times in 600 games.
- The two runs that cast Arrows most (c4 and c12, 5.8 and 7.0 a game) are
  the third-weakest and the weakest.
- c7 and c8 play Giant and Arrows and score 0.018 and 0.021 below c3. The
  selection rule (the highest mean score) does not look at card use.

### Pilot: the playstyle of all 12 runs

`CP` (`~/edge_royale-runs/20261129-c3-recipe-spread-pilot.noindex/`) ran
playstyle diagnostics v2 on each run's final model, on the baseline's seeds:
200 pairs against each of the retired v1, the heuristic and aggressive, 1,200
games a run. Every evaluation passed its repeat and legality checks. The
campaign's c3 model played exactly the baseline's games (all 1,200
action-stream and final-state hashes equal), so it is the promoted c3.
Figures pool the three opponents equally.

| Run | Primary | Clog share | Giant hand share | Arrows hand share | Arrows casts per game | Troop value per Arrows cast | Profitable Arrows target (stacking) | Troop plays west |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| c1 | 0.779 | 0.976 | 0.978 | 0.972 | 0 | — | 0.140 | 0.746 |
| c2 | 0.865 | 0.975 | 0.977 | 0.970 | 0 | — | 0.227 | 0.612 |
| **c3** | **0.924** | 0.975 | 0.977 | 0.971 | 0.006 | 5.00 | 0.240 | 0.745 |
| c4 | 0.818 | 0.753 | 0.976 | 0.301 | 5.79 | 0.88 | 0.224 | 0.221 |
| c5 | 0.916 | 0.975 | 0.977 | 0.969 | 0.034 | 4.00 | 0.222 | 0.743 |
| c6 | 0.881 | 0.958 | 0.930 | 0.968 | 0.001 | 2.91 | 0.208 | 0.730 |
| c7 | 0.891 | 0.854 | 0.935 | 0.649 | 3.74 | 1.14 | 0.199 | 0.748 |
| c8 | 0.908 | 0.946 | 0.906 | 0.956 | 0.171 | 2.89 | 0.233 | 0.226 |
| c9 | 0.859 | 0.975 | 0.977 | 0.970 | 0 | — | 0.213 | 0.241 |
| c10 | 0.905 | 0.971 | 0.977 | 0.958 | 0.149 | 2.89 | 0.225 | 0.240 |
| c11 | 0.876 | 0.973 | 0.970 | 0.970 | 0.008 | 3.00 | 0.231 | 0.239 |
| c12 | 0.834 | 0.727 | 0.973 | 0.228 | 6.96 | 0.98 | 0.180 | 0.763 |
| Mean (SD) | 0.871 (0.043) | 0.921 (0.092) | | | | | 0.212 (0.028) | |

The clog share is the mean of the Giant, Arrows and Fireball hand shares.
The Fireball hand share is 0.976–0.980 in every run.

- **Card use.** Nine runs hold all three cards 95–98% of the time (clog share
  0.946–0.976); c7 is at 0.854, c4 at 0.753 and c12 at 0.727.
- **Spam is not the fix.** c4, c7 and c12 cast 3.7–7.0 Arrows a game but land
  0.88–1.14 elixir of troop value a cast (Arrows costs 3). The runs that cast
  rarely land 2.9–5.0. The clog share and the primary score correlate
  positively (r = 0.40), through c4 and c12. A card-use endpoint alone could
  therefore reward spam, so the design adds a guard.
- **Stacking.** c3's troops offer a profitable Arrows target more often than
  any other run's (0.240; range 0.140–0.240). Every run is far above the
  opponents' 0.03–0.09 in the baseline.
- **Sameness is in the recipe, not in c3.** Every run opens with Mini PEKKA on
  a corner tile in 52.5% of games. Against the retired v1, 10 of 12 runs send
  every game's first troop play to the same lane (c2 87.5%, c12 99.5%).
  Seven runs favour the west lane and five the east. So which lane is an
  accident of the run, but one-lane play is not.

### Training opponents

c3's training plan (`seed-plan-r32.json`) gave it 624 of 768 pairs against the
retired v1 and 144 against the heuristic. Both cast spells at c3's stacks in
the baseline games, at about their cost: the heuristic's Arrows took 2.90
elixir of value a cast, the retired v1's 3.08. So c3 already trains against
opponents that spell its stacks; they do not punish stacking hard.

## Which approach first

- **(a) More exploration in training: first, as a card-choice entropy bonus.**
  It acts on the shared cause: the card head collapses during RL.
  - Raising the existing `--entropy-bonus` mostly acts elsewhere. That bonus
    multiplies the sum of the card, placement and delay entropies (`actor_entropy`
    in `scripts/edger-v2-training.py`). In c3's iteration 0 those were 0.33,
    3.48 and 1.43 nats, row-weighted, so a larger coefficient would mostly push
    placement and timing toward random.
  - Sampling rollouts at a higher temperature adds samples, not pull. V-trace
    scales each sample's advantage by min(1, π/μ), so for an action sampled
    more often than the target policy plays it, the expected update stays the
    on-policy one (the ninth comparison's reasoning).
  - The card KL floors of October and November kept Fireball but cost 0.06–0.16
    in match score ([tactical review](EDGER_TACTICAL_REVIEW.md#stronger-targeted-floor--november-2-2026)).
    They held every card choice near the weaker BC parent. An entropy bonus
    pulls toward an even choice among the legal cards instead. It may still
    cost play; that is what the margin tests.
  - The bonus covers the choice of card given a play, with PASS excluded, so
    it does not push the policy to pass and waste elixir.
- **(b) Opponents that punish stacking: second.** It needs a new scripted
  opponent: c3 already meets spells at its stacks in every training game, at
  about cost. It targets stacking, not card use. It is the natural next
  comparison if (a) brings the cards back but stacking remains.
- **(c) Play-time sampling: not now.** c3's last training rollouts are close to
  c3 sampled at temperature 1: iterations 18–23 played models one to six
  updates before c3. In their 384 games they played Giant, Arrows and
  Fireball 0.65 times a game and scored 0.75 against the retired v1 and the
  heuristic. Deterministic c3 scores 0.917 and 0.960 against them on the
  baseline's seeds. The seeds and models differ, so this is a rough reading.
  Sampling would vary tiles and timing, but it would neither bring the cards
  back nor keep the strength. It also replaces the shipped deterministic
  design, a separate owner decision.

## Question

Does a bonus on the entropy of the card choice during RL make the trained
policy play Giant, Arrows and Fireball, so they cycle through its hand,
at a match cost below 0.05?

## Design

### Treatment

`train-arm --card-entropy-bonus β` (new, default 0) adds −β × H(card | play)
to the loss on every on-policy row. H(card | play) is the entropy of the
card head's masked softmax renormalized over the legal non-PASS cards. A row
with no legal card, or with one, contributes 0. The existing all-head
`--entropy-bonus 0.001` stays. β = 0 must give the current update bit for
bit. The coefficient cannot change within an arm. Learner metrics report
H(card | play) on choice rows at every β.

**Dose: one, set by a screen before the freeze.** A rough scale, not a
measurement: for a card at probability 0.01 under a card entropy near 0.1
nats, the bonus raises its logit by about 0.045 β per row. The expected
policy gradient lowers it by its probability times its advantage shortfall
against the average card, so 0.001 for a shortfall of 0.1. β = 0.03 offsets
a shortfall of about 0.13. The card part of the existing 0.001 bonus offsets
about 0.005, so it barely counts.

- Screen: β ∈ {0.01, 0.03, 0.1}, each run on three parents outside the
  comparison (`FR`'s r6–r8 parents through `initialize-full-grid`, with their
  existing 768-pair plans), with arm A's flags otherwise.
- Rule: the smallest β whose final six iterations' rollouts sample Giant and
  Fireball each at no less than half its own iteration-0 rate, pooled over the
  three parents. If no β qualifies, stop and return to the owner.
- The screen reads only training-time card counts and entropy. Its children's
  match scores are recorded but choose nothing.

### Population

- **24 pairs (recommended; see Size), on fresh parents.** BC seeds from
  20260760 with `FR`'s BC command (`bc --seed <s> --epochs 6` on the v4 subset
  cache), each through `initialize-full-grid`. Training plans from r42, from
  `replicate-seeds`, with the disjointness check over every earlier plan.
  Neither range appears in any document or run directory.
- Fresh parents because `CC`'s runs, parents and selection games were read for
  this design, and `FR`'s r6–r8 parents serve the screen.
- **Arm A (control):** the measured recipe, as in `CC`: learned cadence, `full`
  loss, reward v1, plan mix, 24 iterations × 32 pairs (1,536 updates), torch
  seed 20260926, full grid.
- **Arm B:** the same, plus `--card-entropy-bonus β*`.
- **Built-in checks:**
  - B's iteration-0 games equal A's (64 of 64 action-stream and final-state
    hashes); both arms collect from the same parent.
  - Before the freeze, arm A on c3's parent and plan (`CC`'s `b0-s20260750`,
    r32) must end on c3's final weights exactly. The learner is unchanged
    since `CC`'s commit; this checks that the cadence harness, whose bare
    `edger` now pins the retired v1, still plays the same training games.

### Evaluation

Each final child, deterministic, learned cadence, on the development seeds of
the baseline's plan: 200 pairs (400 games) against each of the retired v1,
the heuristic and aggressive, 1,200 games a child. The baseline and the
pilot used the same seeds, so c3 and the `CC` runs are directly comparable.
Every evaluation must pass its repeat and legality checks.

### Endpoints

n pairs, two-sided 95% t intervals with n − 1 df.

- **Match (primary):** d = B − A in the primary score, the equal-weight mean of
  the three opponents' scores. Against the −0.05 margin, d is "within margin"
  if its lower bound is above −0.05, "beyond margin" if its upper bound is
  below −0.05, and otherwise "cost unresolved". The eighth's direction and
  size labels are reported too.
- **Card use (required to carry):** u = A − B in the clog share: the mean of
  the Giant, Arrows and Fireball hand shares (playstyle diagnostics v2),
  equal-weighted over the three opponents. c3's is 0.97; a card in an even
  eight-card cycle is in hand about half the time. u is "bonus cycles them"
  if its lower bound is above 0, "control cycles them" if its upper bound is
  below 0, and otherwise "unresolved".
- **Spam guard (required to carry):** the troop value per landed Arrows cast,
  pooled over all of arm B's evaluation casts, is at least 1.5 elixir (half
  its cost). It passes if B casts no Arrows. In the pilot, the three runs
  that cast Arrows often landed 0.88–1.14 and the rest 2.89–5.00. Tower
  damage is reported beside it, since an Arrows cast that finishes a tower
  hits few troops.
- **Descriptive, no labels** (per child, per arm, and paired):
  - hand share and plays per game of each card;
  - the Arrows and Fireball opportunity taken shares (and lethal), and the
    troop value and tower damage per landed cast;
  - stacking: the profitable-target shares of the child's troops, and the
    value the opponents' spells take per cast;
  - sameness: first-play and first-three distinct counts and modal shares,
    tile entropy per card, the west-lane share;
  - policy diagnostics, and per iteration the sampled card counts and
    H(card | play);
  - each opponent's score.

### Decision (fixed before output)

- **Carry the bonus** if d is "within margin", u is "bonus cycles them" and
  the spam guard passes, after the validity checks. Carrying means the next step is the design of a
  candidate campaign with the bonus. That needs the campaign tooling to
  accept it (`CANDIDATE_RECIPE` refuses any other flag today), fresh
  provenance, a selection rule, the full evaluation and the owner's promotion
  decision.
- u "bonus cycles them" with d "cost unresolved": do not carry. Report it;
  a larger follow-up needs its own design.
- d "beyond margin": do not carry, and report the trade-off.
- d "within margin" and u "bonus cycles them", but the spam guard fails: do
  not carry. The bonus brings Arrows back as spam; report it.
- u "unresolved" or "control cycles them": the bonus at this dose does not
  bring the cards back. Report it; the owner chooses between (b) and
  another design.
- **Every outcome:** no child is a promotion candidate, and every export stays
  `diagnostic_only_not_promotable`. c3 stays live.

### Failures

As in the eighth and ninth comparisons:
- an infrastructure failure gets one retry with identical settings;
- a collapse or non-finite stop is a recipe outcome, scored with the last good
  actor;
- an engineering-invalid child (parity, illegal action, nondeterminism) blocks
  the carry decision and the favourable labels;
- a missing primary score or clog share makes the result incomplete, with no
  labels;
- no run is removed or replaced for its score.

### Size

Planning figures (noncentral t, two-sided α = 0.05; `CP/sizing.py`). The SD
of a paired difference at this recipe is known only from earlier comparisons;
the pilot gives the spread between independent runs.

**Match.** The table gives d's interval half-width and the chance that d is
"within margin" when the true cost is 0 or 0.02.

| SD of d | 12 pairs: half-width | d = 0 | d = −0.02 | 24 pairs: half-width | d = 0 | d = −0.02 |
| --- | --- | --- | --- | --- | --- | --- |
| 0.058 (eighth) | 0.037 | 0.78 | 0.37 | 0.024 | 0.98 | 0.68 |
| 0.061 (pilot runs, if unpaired) | 0.039 | 0.73 | 0.34 | 0.026 | 0.97 | 0.63 |
| 0.082 (sixth) | 0.052 | 0.49 | 0.21 | 0.035 | 0.82 | 0.40 |
| 0.130 (seventh) | 0.083 | 0.23 | 0.11 | 0.055 | 0.44 | 0.19 |

**Card use.** The clog share's SD between runs is 0.092, so u's SD lies
between about 0.092 (strong pairing) and 0.130 (none). It is far from normal:
two runs make most of the spread. The chance that u is "bonus cycles them":

| True u | 12 pairs, SD 0.092 | 12 pairs, SD 0.130 | 24 pairs, SD 0.092 | 24 pairs, SD 0.130 |
| --- | --- | --- | --- | --- |
| 0.05 | 0.41 | 0.23 | 0.73 | 0.44 |
| 0.10 | 0.93 | 0.68 | 1.00 | 0.95 |
| 0.15 | 1.00 | 0.95 | 1.00 | 1.00 |

A u of 0.10 means, for example, Giant and Fireball each out of the hand a
further 15% of the time.

**Recommendation: 24 pairs.** At 12, a bonus that costs nothing is "within
margin" only about three times in four, and a u of 0.10 resolves about
seven to nine times in ten. At 24, both resolve almost always. The owner chose 24
pairs for the ninth comparison for the same reason. 12 pairs remain the
comparison rule's default and cost about 2 hours less.

- **24 pairs:** BC seeds 20260760–20260783 and plans r42–r65.
- **12 pairs:** BC seeds 20260760–20260771 and plans r42–r53.

### Cost

| Stage | 24 pairs | 12 pairs |
| --- | --- | --- |
| Dose screen (9 arms, two at a time) | about 35 min | about 35 min |
| Reproduction of c3 (one arm A) | about 7 min | about 7 min |
| BC parents (about 3 min each) | about 72 min | about 36 min |
| Arms (about 7 min each, two at a time) | about 170 min | about 85 min |
| Evaluations (1,200 games, about 1.5 min each) | about 72 min | about 36 min |
| `npm test`, preflight and analysis dry run | about 15 min | about 15 min |
| **Total, local only** | **about 6 hours** | **about 4 hours** |

The `train-arm` and BC times are from `CC`, the evaluation time from the pilot.

## Before freezing

- **Code, with tests** (default-off, bit-identical at 0):
  - `--card-entropy-bonus` in `train-arm` and the learner, recorded in
    checkpoints and learner metrics; β = 0 gives the current update bit for
    bit;
  - on a constructed batch, the term equals −β × H(card | play) computed by
    hand, leaves PASS rows and one-card rows at 0, and moves no PASS logit
    gradient;
  - H(card | play) reported at every β.
- `PYTHON=/usr/local/bin/python3 npm test` on this host.
- The reproduction of c3, then the dose screen, both outside the comparison's
  population.
- A dry run of the analysis on synthetic results covering every label and
  decision path.
- One `FROZEN.txt` binding the plan, runner, analysis, source, parents' BC
  command and inputs, before any comparison output.

## What it does not test

- Stacking and lane choice directly (approach (b)), play-time sampling (c),
  or the reward.
- Whether Giant or the spells win games against humans. Every opponent is a
  bot, and the ninth comparison found no resolved match value for a forced
  Fireball against them.
- More than one dose, more than 1,536 updates, or the production learner.

## Questions for the owner

1. **Approach first:** (a) as a card-choice entropy bonus (recommended), or
   (b) first?
2. **Variant:** the card-choice entropy with PASS excluded (recommended), or
   raising the existing all-head `--entropy-bonus`?
3. **Dose:** the screen and its rule (recommended), or a β you set?
4. **Size and margin:** 24 pairs and −0.05 (recommended), or 12 pairs (the
   rule's default, about 2 hours less)?
5. **Card-use endpoint:** the clog share with the Arrows spam guard
   (recommended), or the spell opportunity taken share? The taken share
   also rewards spam: c12 took 95% of its Arrows opportunities.
6. **Sameness:** every run of the recipe opens the same way and plays one
   lane. This comparison only reports it. Should a later comparison target it
   directly, for example with lane or opening terms, after (b)?

## Validation

Docs only; no code changed and nothing was trained. The pilot ran, once per
run and opponent, at `161e7c6` (about 18 minutes in all):

```bash
node scripts/edger-v2-cadence-experiment.mjs evaluate --seeds CP/seed-plan.json \
  --seed-set development --pairs 200 --cadence learned \
  --model CC/runs/c<n>/iter23/model.json \
  --opponent <opponent> --label cc-spread-pilot --out CP/c<n>/eval-<opponent>.json
```

`CP/summarize.py` and `CP/sizing.py` (`/usr/local/bin/python3`, for scipy)
produce the tables. The training-record figures were read directly from
`CC`'s collections, learner metrics, selection games and seed plans.
