# Thirteenth comparison: Arrows trade value (evaluation only) — completed: cast better (December 19, 2026)

**Status: completed on December 19, 2026. The label is "cast better"
([result](#result-december-19-2026)).** The per-branch effect was +0.111
match points, 95% t interval [+0.079, +0.143], over 36 children. Under the
frozen decision, the next step is a written design of training that teaches
profitable spell selection from this recipe. That is a design, not a run, and
it needs the owner's approval. Nothing was trained or promoted, and c3 stays
live.

The owner approved this design on December 19, 2026, with every recommended
answer ([decision](#owner-decision-on-december-19-2026)). That day the owner
also closed the [twelfth comparison](EDGER_CARD_VALUE_COMPARISON.md#owner-decision-on-december-19-2026)
at its screen. The evaluation trains nothing and changes no model, game,
opponent or evaluation default. It did not use the twelfth comparison's 36
untrained pairs.

The numbers below come from earlier records: the
[twelfth comparison](EDGER_CARD_VALUE_COMPARISON.md), the exploratory Arrows
review (`AR` = `~/edge_royale-runs/20261219-arrows-review.noindex/README.md`,
`analysis.json`) and the ninth comparison's
[Stage 1](EDGER_TACTICAL_REVIEW.md#ninth-comparison-stage-1-result). No games
were run for this design.

## Summary

- **The question:** suppose the model's own Arrows aim is forecast to remove
  at least 4 elixir of enemy troops. If it casts Arrows there instead of
  taking its own choice, does it score more match points?
- **Why this comes before more training:** two training treatments tried to
  improve card use: the entropy bonus (tenth comparison) and the value term
  (twelfth). Neither put good casts into deterministic play. If a clearly
  profitable Arrows cast does not help these models win, then teaching it is
  not the next priority.
- **Method:** the ninth comparison's Stage 1 method, applied to Arrows. Replay
  each model's recorded deterministic games. At the first qualifying
  decision, replace that one decision with Arrows at the model's own top tile
  and its own delay. Then replay from the start, and let the model's later
  decisions run as usual. Δ = the forced game's point minus the own game's.
- **Population:** the measured recipe's 36 control children, with 1,200
  development games each against the retired v1, the heuristic and
  aggressive. c3 is reported separately.
- **Primary statistic:** each child's mean Δ over its branches, then the mean
  over children with a 95% t interval, labelled "cast better", "own action
  better" or "unresolved".
- **Decision (the owner's December 19 table):**
  - "cast better" leads to a written design of training that teaches
    profitable spell selection.
  - "own action better" closes the spell investigation, and opening and lane
    variety come next.
  - "unresolved" also leads to variety, and these findings are kept for later.
- **Cost:** about 66,000 local games, roughly 1.5 hours. No AWS.

## What the record shows

From the December 19 review of existing games (descriptive; nothing was
forced):

- **The opportunities exist.** c3's own tile was forecast at 4 elixir or
  more in 280 of 1,200 development games. At the first such decision it
  passed 142 times and played a troop 138 times. It never chose Arrows
  there, and its median probability for Arrows was 0.19%. All 7 of c3's
  Arrows casts in those games came in overtime, and 6 of them were good.
- **The w = 1 children found the same opportunities and rarely took them.**
  They had 960 of 3,600 games with an opportunity. At the first one they
  cast 10 times (r6 7, r8 3), passed 396 times and played a troop 554 times.
  Their median probability for Arrows was 0.11%.
- **The aim is usually there.** In 825 of the 950 c3 games where some legal
  tile was forecast at 3 elixir or more, c3's own tile also was. For the 62
  games with landed casts, the forecast matched the realised troop value to
  1e-8, but those casts were heavily selected.
- **The open question is what the replaced action was worth.** Passing keeps
  elixir for a stronger troop, and a troop may defend. A favourable trade at
  the impact tick does not show that the trade wins more games.
- **The ninth comparison's precedent.** In 12 children and 3,600 games, a
  forced Fireball had a per-branch effect of +0.029 [−0.001, +0.060] at
  lethal opportunities. At cluster opportunities it was +0.022
  [−0.021, +0.064]. Both were unresolved. Landed cluster casts averaged
  +0.055 and missed ones −0.015. This design reuses that method and its
  tooling (`fireball-branch`).

## Design

### Population

- **36 children of the measured recipe,** the recipe behind c3 and behind
  every control arm since the eighth comparison: learned cadence, `full`
  loss, reward v1, plan mix, 24 iterations × 32 pairs (1,536 updates), full
  grid.
  - From the eighth comparison, `SL` A-r6 to A-r17 (12). These were also the
    ninth's Stage 1 population; A-r6 to A-r8 were the w = 0 references for
    the entropy and value screens.
  - From the eleventh comparison, `PS` A-r42 to A-r65 (24).
  - Each model's checksum is verified against its run's `SHA256SUMS`.
- **Why these children:** a training follow-up would start from this recipe
  and be compared against its control. 36 models also shrink the
  between-child spread, which dominated the ninth comparison's cluster
  interval.
- **c3 is reported separately.** It is one model, so its interval covers its
  games and says nothing about the recipe.
- **What stays untouched:** no model is trained. The twelfth comparison's 36
  pairs (BC seeds 20260830–20260865, plans r66–r101) remain unused.
- **Exposure:** none of these 37 models has played a forced Arrows game. The
  review counted c3's unforced decisions, and the screens read A-r6 to A-r8's
  unforced games. Neither looked at any branch outcome.

### Games

- **Seeds and opponents:** deterministic learned-cadence play on the c3
  baseline's development seeds (`CV/c3-diagnostics-v3/seed-plan.json`, 200
  pairs). The opponents are the retired v1 (`edger`), the heuristic and
  aggressive, for 1,200 games per model.
- **Evaluations that already exist on these seeds** (seed file SHA-256
  `a5d7cadc…`, identical seed lists):
  - c3 in `CV/c3-diagnostics-v3/`;
  - A-r6 to A-r8 in `CV/screen/eval/`;
  - A-r42 to A-r65 in `PS/arms/`.

  A-r9 to A-r17 only have the eighth comparison's 50-pair suites. They are
  evaluated first with the standard `evaluate` command (10,800 games).
- **Identity check:** an unforced replay must reproduce every recorded
  action-stream hash, final-state hash and point. A mismatch is an instrument
  failure.

### Branch point

- **The trigger:** in each game, the first candidate decision where:
  1. Arrows is legal (in hand and affordable);
  2. the model's own Arrows tile is forecast to remove at least 4 elixir of
     enemy troop value at impact. The own tile is the legal tile that the
     placement head ranks highest given Arrows, taking the first strictly
     greater logit (so the lowest index on ties, as at runtime).
- **The forecast is the review's.** `createImpactForecaster` advances a copy
  of the engine through Arrows' 16-tick cast delay with no further actions.
  The value uses the playstyle rule (`spellTroopValue`: unit cost ×
  min(hp, troop damage) / max hp at the forecast HP) over enemy troops
  within Arrows' radius. It uses decision-time information only, so it is
  the same in the own game and the forced game up to the branch.
- **When the model already casts:** if its own action at that decision is
  Arrows, the game is counted as an own cast and not branched.
- **One branch per game at most.**

### Forced action

- Arrows at the own tile, with the delay the model's delay head picks for
  Arrows at that tile. The delay is the wait until the next decision; the
  cast itself plays at the next tick.
- The game is replayed from the start with only that decision replaced, so
  the two games are identical up to the branch tick. After it, every
  decision is the model's own.
- At the branch, the decision index must be the same and must still qualify.
  Otherwise the branch has diverged, which is an instrument failure.

### Outcomes

- **Δ:** the model's point in the forced game minus its point in the own
  game (win 1, draw 0.5, loss 0).
- **Per forced cast,** read from the engine's `spell_impact` event:
  - whether it resolved before the match ended;
  - the realised troop value, and whether the cast was good (at least 3);
  - realised minus forecast value;
  - enemy troops hit and killed;
  - tower damage.
- **Per branch:**
  - the replaced own action (PASS, or which troop);
  - the opponent;
  - regulation or overtime;
  - crowns for each side.

### Endpoints

- **Primary: per-branch Δ.** Each child's mean over its branches, then the
  mean over children with at least one branch, with a two-sided 95% t
  interval (n − 1 df). The labels are:
  - "cast better" if the lower bound is above 0;
  - "own action better" if the upper bound is below 0;
  - otherwise "unresolved".

  A child with no branch is reported but not counted.
- **Reported without labels:**
  - **Full-suite change:** each child's ΣΔ over its 1,200 games, with
    unbranched and own-cast games at 0. Then the mean over the 36 children,
    with a t interval. This is the suite score at stake.
  - **Δ by the replaced own action:** PASS and troop, each as a mean over
    the children with at least one branch of that kind, with a t interval.
    Each troop card is also reported, pooled.
  - Δ by opponent, and for regulation and overtime branches.
  - **How the forced casts played out:** the share that resolved before the
    end, the share that were good, the mean realised value and realised
    minus forecast. Δ for good and not-good casts is descriptive only,
    because it depends on what happened after the branch.
  - Branch and own-cast counts, every child, the median and the pooled
    per-branch mean.
  - **c3:** its per-branch mean Δ with a t interval over its branches, its
    full-suite change and the same splits.

### Decision (fixed before output)

The checks below are applied in order:

1. **An instrument failure or a missing child** stops the evaluation with no
   label and returns it to the owner. Instrument failures are:
   - an unforced game that does not reproduce;
   - a branch that diverged;
   - an illegal attempt by either side;
   - a forced action that is not the model's own tile.
2. **"cast better":** the next step is a written design of training that
   teaches profitable spell selection from this recipe. It may use the 36
   preserved pairs, and it needs its own endpoints and the owner's approval.
   It is a design, not a run.
3. **"own action better":** close the spell investigation. The next design
   is opening and lane variety.
4. **"unresolved":** the next design is opening and lane variety. These
   findings and the 36 pairs are kept for later.

**Every outcome:** c3 stays live, and nothing is trained or promoted. c3's
own result informs the owner but decides nothing.

### Size

- **Branches:** at c3's rate (23% of games), each child has about 280
  branches.
- **The spread is unknown.** The planning values for the SD of the
  per-child mean across children are the ninth's 0.048 (lethal) and 0.067
  (cluster), plus 0.030 in case Arrows outcomes vary less.
- **The table** shows the interval's half-width and the chance of "cast
  better" at a true per-branch effect of +0.01, +0.02 and +0.03:

| SD across children | 12 children: half-width | 12: P(cast better) at +0.01 / +0.02 / +0.03 | 36 children: half-width | 36: P(cast better) at +0.01 / +0.02 / +0.03 |
| --- | --- | --- | --- | --- |
| 0.030 | 0.019 | 0.18 / 0.56 / 0.88 | 0.010 | 0.49 / 0.97 / 1.00 |
| 0.048 | 0.030 | 0.10 / 0.26 / 0.51 | 0.016 | 0.23 / 0.68 / 0.95 |
| 0.067 | 0.043 | 0.07 / 0.16 / 0.29 | 0.023 | 0.14 / 0.41 / 0.74 |

- **What to expect:** a 4-elixir Arrows trade is smaller than a Fireball
  capture, so a per-branch effect below the ninth's +0.02 to +0.03 is
  plausible. Even with 36 children, "unresolved" is a likely result, and by
  the owner's table it leads to variety.

### Cost

- 10,800 new evaluation games (A-r9 to A-r17);
- 44,400 unforced replays (37 models);
- about 11,000 forced games (about a quarter of the games).

That is about 66,000 games, roughly 75–90 minutes at the ninth comparison's
rate of about 15 games a second on this host. The cap is 4 hours. It runs
locally only, with no AWS.

## Before freezing

- **A code checkpoint, all off by default:** an `arrows-branch` command and
  matching options in `runEdgerV2CadenceMatch` (an opportunity log and a
  forced Arrows decision). Tests cover:
  - evaluations and collections unchanged byte for byte with the options off;
  - the trigger on constructed states: Arrows not legal; own tile below 4;
    own tile at 4 or more while another tile is higher (the trigger reads the
    own tile); own action already Arrows;
  - that the forced decision uses the model's own top tile and its own delay,
    and that the replay equals the own game up to the branch tick;
  - impact logging, including a cast still in the air when the match ends;
  - that a diverged branch throws;
  - `PYTHON=/usr/local/bin/python3 npm test`.
- **Agreement with the review:** on c3's 1,200 recorded games, the trigger
  alone (no forced games) must find the same 280 games and the same first
  decisions as the review's `plus_one_no_cut` rows.
- **Reproduction:** an unforced replay of one recorded evaluation from each
  source must reproduce every hash: c3, `CV` A-r6, `PS` A-r42, and A-r9's
  new evaluation.
- **Smoke on a model outside the population:** the twelfth screen's S-w3-r6,
  2 pairs per opponent, through the runner and the analysis. Nothing is
  tried out on c3 or any A child.
- **Analysis dry run** on synthetic inputs, covering:
  - each label;
  - an instrument failure;
  - a missing child;
  - a child with no branch;
  - an empty PASS or troop group.
- **Freeze:** one `FROZEN.txt` binds the plan, runner, analysis, a source
  snapshot and the input checksums before any forced game. The run directory
  is `AB` = `~/edge_royale-runs/<date>-arrows-branch.noindex/`.

## What it does not test

- **Whether a model trained to cast would gain more or less.** The forced
  cast is followed by today's play. A negative result weighs against making
  spell training the priority; it is not a verdict on Arrows.
- **Anything beyond one cast per game:** a threshold other than 4, Fireball,
  Giant, stacking and sameness.
- **Humans.** Every opponent is a bot.
- **The w = 1 children,** or any other treated model.
- **Live play.** The runtime and the client do not change.

## Owner decision on December 19, 2026

The owner accepted each recommended answer:

1. **Population:** the 36 control children (`SL` A-r6 to A-r17, `PS` A-r42
   to A-r65), with c3 reported separately.
2. **Threshold:** a forecast of at least 4 elixir at the model's own tile.
3. **Rule:** direction only. "cast better" leads to a training design with no
   minimum full-suite gain.
4. **c3:** reported only; its result decides nothing.

Implementation, the pre-freeze checks, the freeze and the run follow this
design.

## Implementation and pre-freeze checks (December 19, 2026)

These are not evidence. The run directory is `AB` =
`~/edge_royale-runs/20261219-arrows-branch.noindex/`, and `plan.md` restates
the rules with this run's settings.

- **Tooling:** documented in the
  [training doc](EDGER_TRAINING.md#decision-cadence-diagnostic-local-only-never-promotable)
  under Arrows branches.
  - `arrows-branch` (with `--own-only`);
  - `arrowsOwnTileForecast` and `decideForcedArrowsCast`;
  - the `arrowsOpportunityLog` and `forcedArrows` options of
    `runEdgerV2CadenceMatch`.

  All are off by default.
- **Tests:** `PYTHON=/usr/local/bin/python3 npm test` passed 336/336,
  including 7 new tests in `tests/edger-arrows-branch.test.js`, on Node
  v26.13.1.
- **Source:** `AB/source/` = `git archive 34087f4` plus `source.patch`. Its
  `scripts/`, `src/` and `tests/` equal the working tree.
- **Inputs:**
  - `prepare.sh` evaluated `SL` A-r9 to A-r17 (27 files, unforced) from the
    snapshot.
  - `make-manifest.py` checked every other model and recorded evaluation
    against its run's `SHA256SUMS`, and every evaluation's seed file, set
    and size.
  - `inputs.sha256` binds the 37 models and 111 evaluations.
- **Trigger agreement (c3, own-only, no forced games):** all 1,200 games
  reproduced. The trigger found the same 280 games as the review, with the
  same decision ticks, forecasts (exactly) and own choices, and 0
  mismatches.
- **Reproduction (own-only):** `CV` A-r6, `PS` A-r42 and the new A-r9 each
  reproduced 1,200/1,200.
- **Smoke** (`run.py --smoke` on S-w3-r6, S-w3-r7 and S-w10-r8, outside the
  population, 2 pairs per opponent):
  - all 36 unforced games reproduced;
  - all 6 branches cast at the own tile and resolved, with 0 illegal
    attempts;
  - the analysis completed.
- **Dry run:** `dryrun.py` gave the expected outcome in all 12 synthetic
  cases: each label, instrument failures (identity, illegal attempt,
  off-tile cast, unbranched opportunity, c3 identity), a missing child, a
  child without a branch, an empty PASS group and too few children.
- **No exposure:** no forced game was played on c3 or any control child
  before the freeze. The own-only checks read only unforced games.
- **Freeze:** `FROZEN.txt` (22 files) at 02:08 local on December 19, before
  any forced game.

## Result (December 19, 2026)

**"Cast better": +0.111 [+0.079, +0.143].** This is each child's mean
per-branch Δ, then the mean over all 36 children (every child had a branch),
with a 95% t interval. The SD across children was 0.094 and the median was
+0.119. The frozen decision is a written design of training that teaches
profitable spell selection from this recipe. It may use the 36 preserved
pairs, and it needs its own endpoints and the owner's approval. It is a
design, not a run. c3 stays live; nothing was trained or promoted.

The record is `AB/analysis.md` and `analysis.json`, and the per-model reports
are in `AB/branches/`.

- **The run:** `run.py` ran from 02:08 to 03:07 local (59 minutes). All 37
  models finished on the first attempt, with no instrument failure:
  - all 43,200 unforced games reproduced their recorded hashes and point;
  - no branch diverged;
  - there were 0 illegal attempts;
  - every forced cast was at the model's own tile.

  `FROZEN.txt` verified after the run (22/22). `AB/SHA256SUMS` covers 390
  files.
- **Counts:**
  - 9,671 games had an opportunity (22%);
  - 796 were own casts;
  - 8,875 were branched.

  Branches per child ranged from 7 to 381. Five children
  ([below](#read-after-the-result-descriptive-decides-nothing)) usually cast
  on their own, so they had few branches.
- **The effect was larger than planned.** The SD across children (0.094) was
  above every planning value, but the effect was about four times the size
  table's largest (+0.03) and the ninth comparison's Fireball effects.

Reported without labels (36 children unless shown):

| Measure | Children | Mean | 95% t |
| --- | --- | --- | --- |
| Full-suite change (points a game) | 36 | +0.026 | [+0.021, +0.031] |
| Δ, own action PASS | 31 | +0.118 | [+0.094, +0.142] |
| Δ, own action a troop | 36 | +0.113 | [+0.081, +0.145] |
| Δ, regulation branches | 36 | +0.094 | [+0.062, +0.125] |
| Δ, overtime branches | 32 | +0.199 | [+0.167, +0.230] |
| Δ against the retired v1 (`edger`) | 36 | +0.112 | [+0.070, +0.153] |
| Δ against the heuristic | 36 | +0.096 | [+0.043, +0.150] |
| Δ against aggressive | 36 | +0.106 | [+0.086, +0.126] |

- **How the forced casts played out** (pooled over 8,875):
  - 99.1% resolved before the match ended, and every resolved cast was good;
  - the mean forecast was 4.560 and the mean realised value 4.562
    (realised − forecast +0.003);
  - the 83 casts still in the air at the end all had Δ 0;
  - 1,684 games were gained, 558 lost and 6,633 unchanged.
- **By the replaced own card** (pooled branches, mean Δ):

  | Replaced card | Branches | Mean Δ |
  | --- | --- | --- |
  | PASS | 3,291 | +0.122 |
  | Archers | 1,682 | +0.125 |
  | Mini P.E.K.K.A | 1,428 | +0.146 |
  | Knight | 1,372 | +0.122 |
  | Musketeer | 860 | +0.126 |
  | Goblins | 216 | +0.139 |
  | Giant | 26 | +0.115 |

- **c3** (reported only; decides nothing):
  - 280 branches and 0 own casts;
  - +0.093 [+0.040, +0.146] over its branches, with a full-suite change of
    +0.022;
  - by replaced action, PASS +0.085 (142) and a troop +0.101 (138);
  - 43 games gained and 18 lost.

### Read after the result (descriptive; decides nothing)

These reads were not in the frozen analysis. They come from the per-model
reports in `AB/branches/`, and no games were played for them.

- **Opportunities come in harder games.** The own point was 0.598 in branched
  games and 0.847 over all 43,200. Selection is on the state at the decision,
  not on the outcome. So if the cast were no better than the own action, the
  expected Δ would still be 0. Of the own losses at a branch, 47.2% became
  wins; of the own wins, 10.5% became losses. There were no draws.
- **Five control children already cast at most opportunities:** A-r14, A-r16,
  A-r43, A-r50 and A-r56, at 81% to 94%. Their mean overall point (0.837) is
  not above that of the other 31 (0.849, SD 0.047). This comparison is
  between models, so it is confounded, and n = 5. Still, a model that casts
  more is not shown to be a stronger model.
  - **Later read (December 19, the training design):** these five spam
    Arrows. In their evaluations they cast 6.3–7.0 times a game, at
    0.77–1.05 elixir of troop value per cast, so they take first
    opportunities by casting all the time. A-r59 and A-r62 also fall below
    1.5 elixir a cast. Their scores say nothing about casting selectively
    ([design](EDGER_ARROWS_TRAINING_COMPARISON.md#the-control-children-that-already-cast-are-spamming-descriptive)).

### What the result does and does not show

- **It shows:** across the recipe's children and all three opponents, one
  Arrows cast at the first qualifying decision, followed by the model's
  usual play, scores more than the model's own choice. The gain is larger in
  overtime.
- **It does not show that a trained policy would gain as much.** Training
  changes other decisions too, and the five children that cast on their own
  are not stronger.
- **It does not separate the trade from any deviation.** There was no
  placebo branch, such as the same decision replaced by Arrows at a
  zero-value tile (the same elixir and cycle with no trade) or by another
  troop. Replacing a PASS and replacing a troop gain about the same.
- **What follows for the training design:**
  - its primary endpoint should be match strength against this recipe's
    control, not the cast rate;
  - a placebo branch at the same decisions would show whether the trade is
    what helps. It is evaluation only and local, about 9,000 forced games,
    and it needs the owner's approval;
  - it avoids what the owner set aside on December 19: more reward-weight
    tuning, combining the entropy and value terms, runtime sampling, and
    handcrafted spell overrides.
- **The design followed** ([fourteenth comparison](EDGER_ARROWS_TRAINING_COMPARISON.md),
  drafted December 19 and approved in part December 20).
  - **Stage 1,** an empty-tile placebo at these branch decisions, was
    "trade better": T = +0.162 [+0.138, +0.186]. The gain comes from what
    the cast hits.
  - **Stage 2,** training with counterfactual Arrows rows, stopped at its
    pilot gate: 0 of 3 children were selective. Two learned to spam Arrows.
    The 36 preserved pairs stay untrained, and the comparison is back with
    the owner.

## Validation

December 19, 2026 (implementation, pre-freeze checks and the run):
- `PYTHON=/usr/local/bin/python3 npm test` passed 336/336 on Node v26.13.1,
  and `node --test tests/edger-arrows-branch.test.js` passed 7/7. `git diff
  --check` passed.
- Inputs: from `AB`, `bash prepare.sh` evaluated `SL` A-r9 to A-r17
  (10,800 unforced games, exit 0). Then `/usr/local/bin/python3 -I
  make-manifest.py` wrote `manifest.json` and `inputs.sha256`, and
  `shasum -a 256 -c inputs.sha256` passed.
- Pre-freeze:
  - from `AB/source`, `node scripts/edger-v2-cadence-experiment.mjs
    arrows-branch --own-only --model <model> --evaluations <3 files>
    --workers 10 --out ../prefreeze/<name>-own-only.json` (A-r42 with
    `--workers 6`) on c3, `CV` A-r6, `PS` A-r42 and A-r9. Each reproduced
    1,200/1,200.
  - from `AB`:
    - `/usr/local/bin/python3 -I prefreeze/agreement.py` (280/280 games, 0
      mismatches);
    - `/usr/local/bin/python3 -I run.py --smoke --manifest
      smoke/manifest.json --branches smoke/branches --analysis-out
      smoke/analysis` (three models outside the population);
    - `/usr/local/bin/python3 -I dryrun.py` (12/12).
- Run: from `AB`, `/usr/local/bin/python3 -I run.py > runner.log 2>&1` (exit
  0). The runner calls `node scripts/edger-v2-cadence-experiment.mjs
  arrows-branch --model <model> --evaluations <3 files> --workers 10` for
  each model, then `analyze.py`. Afterwards `shasum -a 256 -c FROZEN.txt`
  (22/22) and `shasum -a 256 -c SHA256SUMS` (390/390) passed.
- The descriptive reads after the result came from `AB/branches/*.json`
  (`/usr/local/bin/python3 -I`, inline).

December 19, 2026 (the design): docs only. The sizing table is a noncentral
t computation (`scipy.stats.nct`, `/usr/local/bin/python3 -I`). The review's
counts were read from `AR/analysis.json`. The shared seed list was checked
by reading the existing evaluation files: c3, `CV` A-r6, the w = 1 r6 child
and `PS` A-r42, A-r50 and A-r65 all carry seed file `a5d7cadc…` with 200
pairs. `SL` A-r9 carries a 50-pair suite.
