# Twelfth comparison: value-based card use — approved design (December 15, 2026)

**Status: approved by the owner on December 15, 2026, with changes
([decision](#owner-decision-on-december-15-2026)); the design below includes
them.** Nothing is implemented or trained. c3 stays live, and every model
this comparison trains is experimental and not promotable. This is the next
step of `progress.md` Next Task 2 (improve c3 from the owner's November 28
play-test), which the owner chose on December 14 after closing the
[stack-punisher comparison](EDGER_STACK_PUNISHER_COMPARISON.md#owner-decision-on-december-14-2026).
Every number below is read from earlier records: the
[c3 playstyle baseline](EDGER_C3_PLAYSTYLE.md), the
[card-entropy comparison](EDGER_CARD_ENTROPY_COMPARISON.md), the
[stack-punisher comparison](EDGER_STACK_PUNISHER_COMPARISON.md), the
[tactical review](EDGER_TACTICAL_REVIEW.md) and the
[reward doc](EDGER_REWARD.md). No games were run for this design.

## Summary

- **The question:** does Edger learn to cast a spell when the cast is worth
  it, if training pays for the trade each cast makes?
- **Why today's reward does not teach it.** The training return counts the
  match result, crowns and the final tower HP (reward v1). A spell's tower
  damage counts; the troops it kills count only through what happens later
  in the game. Reward v2 adds troop material, but as a potential that is 0 at
  game end, so it cancels over a game and, under V-trace, acts only through
  the critic's error. Its children played fewer Giants and cast no Fireball
  at opportunities.
- **Why value, not spread.** The entropy bonus pulled toward an even card
  choice. In deterministic play that became Arrows spam, at about 1.0 elixir
  of troop value per 3-elixir cast. A signed trade term pays a good cast and
  charges a bad one, so spam loses reward.
- **Treatment (approved): a signed spell trade reward.**
  `train-arm --spell-trade-weight w` adds w × (troop value − cost) / 75 to
  the reward of each decision that casts Arrows or Fireball, where the troop
  value is what the spell removes when it lands. At w = 1 an elixir of troops
  counts as much as v1 already counts 400 tower HP. It is training-only and
  changes no game, opponent or evaluation.
- **Giant is reported only.** v1 already pays a Giant's tower damage as real
  return, and the record gives no Giant value that v1 misses without
  inventing a tank credit.
- **Endpoints:** match score with the −0.05 margin (primary), good casts per
  game (required to carry), and a spam guard on both spells: troop value per
  landed cast of at least half the cost, 1.5 elixir for Arrows and 2.0 for
  Fireball. Net spell trade, lethal casts and each spell's breakdown are
  reported separately and decide nothing.
- **Dose:** one, the smallest of w ∈ {1, 3, 10} that qualifies in a screen
  on three parents outside the comparison: at least 0.2 good casts a game
  pooled and in at least two of the three children, with the spam guard. The
  screen reads deterministic play, not the training rollouts, because the
  entropy screen showed the two can disagree.
- **Size and cost:** 36 fresh pairs, about 9 hours local at most. No child is
  a promotion candidate, and c3 stays live.

## What the record shows

### Spells and Giant leave during RL

- c3's BC parents, sampled at temperature 1, played Giant 1.97, Arrows 1.70
  and Fireball 0.81 times a game in iteration 0. In iterations 18–23 the same
  12 runs played them 0.25, 1.81 and 0.06 times
  ([card-entropy record](EDGER_CARD_ENTROPY_COMPARISON.md#rl-removes-giant-and-fireball)).
- Deterministic c3 played Giant once, Arrows 7 times and Fireball never in
  the baseline's 2,000 games. Giant, Arrows and Fireball each sit in its hand
  95–98% of the time ([baseline](EDGER_C3_PLAYSTYLE.md)).
- Across the 12 runs of c3's recipe, the three that cycle Arrows (c4, c7,
  c12) land 0.88–1.14 elixir of troop value per cast, and c4 and c12 are
  among the three weakest runs; the runs that cast rarely land 2.89–5.00
  ([pilot](EDGER_CARD_ENTROPY_COMPARISON.md#pilot-the-playstyle-of-all-12-runs)).
  So the recipe either drops the spells or spams one, and neither is the
  owner's "cast it when it pays".

### What a spell's trade earns in training today

- **Reward v1** (the default, used by c3): Φ = 0.25 × crowns + tower HP /
  30,000, ours − theirs. A decision's return is −Φ(now) + the discounted
  (Φ at the end + the result). Φ at the end keeps the final tower HP, so
  tower damage is real return: 400 HP, the reward doc's price of an elixir,
  is worth 1/75 ≈ 0.0133. Arrows' 93 tower damage earns 0.0031 and
  Fireball's 207 earns 0.0069. The troops a spell kills earn nothing directly.
- **Reward v2** prices troop material at the same rate (M / 75), but M is 0 at
  game end, so it cancels over a game. The fifth comparison showed that
  shifting the critic by −Φ leaves V-trace's advantages identical, so a
  potential acts only through how closely the critic tracks it
  ([fifth comparison](EDGER_TACTICAL_REVIEW.md#fifth-comparison-reward-v2-against-v1)).
  Tested twice, v2's match effect stayed unresolved (+0.036 [−0.004, +0.076];
  +0.056 [−0.027, +0.138]). Its children played fewer Giants (0.49 against
  0.74 a game under full grid) and captured no Fireball opportunity.
- A v1 decision's reward averages 0.007 in magnitude (p95 0.019), with rare
  crown steps of about 0.25 ([reward data check](EDGER_REWARD.md#data-check-november-10-2026)).

### What a cast is worth

- **The training opponents trade at about cost.** In the baseline the
  heuristic's Arrows took 2.90 elixir of troop value a cast (cost 3) and its
  Fireball 2.57 (cost 4); the retired v1's Arrows took 3.08.
- **Edger's chances.** The opponents' troops offered c3 a profitable Arrows
  target in 3.1–9.2% of seconds (c3's own troops offered the opponents
  22–40%). Against the heuristic, aggressive and the retired v1, c3 had
  1,101–1,178 Arrows opportunity-seconds (profitable or lethal) in 400 games,
  about 2.8 a game, and took 1–3 of them.
- **A forced Fireball pays a little, unresolved.** In the ninth comparison a
  Fireball forced at the first opportunity changed the match point by +0.029
  [−0.001, +0.060] (lethal) and +0.022 [−0.021, +0.064] (cluster); landed
  cluster casts averaged +0.055 and missed ones −0.015
  ([Stage 1](EDGER_TACTICAL_REVIEW.md#ninth-comparison-stage-1-result)).
  That fits a value too small and noisy for the match result alone to teach.
  It does not show the value exists.

### Giant

- In the duels every troop answers a lone Giant at +4.8 to +7.3 elixir, and
  spells do not help against it ([duels](EDGER_REWARD.md#duel-findings-median-value-in-elixir)).
- The baseline's Giant opportunity (the other side cannot afford a strong
  answer) never arose for c3, the heuristic or the retired v1: one of
  Goblins, Mini PEKKA or Musketeer is usually affordable.
- A Giant's direct value is its tower damage (169 DPS; 12 s on a tower is
  about 2,000 HP, 5 elixir at 400 HP an elixir), and v1 already pays that as
  real return. Its value as a tank shows up as its support's tower damage,
  which v1 also pays. A Giant term would pay tower damage a second time or
  need a new tank credit with no data check behind it.

## Which treatment

| Treatment | What it does | Decision |
| --- | --- | --- |
| **Spell trade reward** (new) | Pays each cast's troop value minus its cost, on the cast's decision | **Approved**: value-based, signed against spam, not a potential |
| Reward v2 (exists) | Troop material as a potential | No: it cancels over a game; tested twice, fewer Giants and no capture |
| Opportunity card weight (the ninth's Stage 2, frozen, never run) | Scales the card head's policy loss on Fireball opportunity rows | No: it amplifies what the match result already says, Stage 1 found no resolved gain, and it covers Fireball only |
| Imitating a value rule (for example the stack punisher's cast rule) | An auxiliary loss toward casting when the best cast is worth cost + m | No: a targeted floor; every floor so far cost 0.06–0.16 in match score |
| Positive-only bonus, max(0, value − cost) | Pays good casts and charges nothing | No: spam costs nothing, and the entropy screen showed argmax turning weak pull into spam |
| Symmetric trade (also charge the opponent's spell value on Edger's troops) | Adds a stacking cost | Not now: it overlaps (b), which reduced stacking at an unresolved match cost, and would mix two effects |
| Giant term (tower damage its attacks deal / 400 − 5) | Pays a Giant play's own tower damage | No (owner, December 15): v1 already counts that damage; Giant is reported only |

## Question

Does paying each spell cast's troop trade during RL make the trained policy
cast Arrows and Fireball well in held-out matches, at a match cost below
0.05?

## Design

### Treatment

`train-arm --spell-trade-weight w` (new, default 0). For each of the
candidate's decisions whose action casts Arrows or Fireball, the collector
adds the term

```text
τ = w × (V − cost) / 75
```

to that row's reward. V is the troop value the spell removes when it lands,
by the playstyle diagnostics' rule (`spellTroopValue`): over the enemy troops
it hits, unit cost × min(hp, the spell's troop damage) / max hp. Tower damage
is left out, because v1 already counts it. A cast that has not landed when
the match ends has V = 0, so it earns −w × cost / 75.

- **Where it is credited:** in the cast's own row's reward, not discounted to
  the impact (Arrows lands 0.8 s after the cast; Fireball 0.3 s plus travel).
  The value comes from the engine's `spell_impact` event for the cast's
  effect, after the match, where `assignDecisionRewards` already runs.
- **Returns:** the discounted returns are computed from the new rewards by the
  existing recursion, so a term reaches the cast's own return and, discounted,
  the return of every earlier row of the same game. Row j's return gains
  ΔG_j = τ_j + γ^(interval_j) × ΔG_(j+1), with τ_j = 0 on rows that cast
  no spell and ΔG = 0 after the last row; γ is the per-tick gamma (0.9997)
  and interval_j the row's interval in `assignDecisionRewards`: max(1, the
  next row's tick − its tick), and for the last row the match's last tick
  + 1 − its tick. Later rows' returns are unchanged.
- **What it leaves alone:** the opponent's spells, troop plays, PASS, the
  policy's inputs and every game. The policy already sees the most enemy
  troops each spell can reach (v4 globals 102–103) and the board.
- **Recording:** w = 0 gives today's collections byte for byte (the field is
  recorded only when non-zero). A non-zero w is recorded in collections,
  episode headers, the arm status, checkpoints and learner metrics; it cannot
  change within an arm or across a resume; the learner refuses a collection
  or episode with another w; the candidate recipe refuses a non-zero w.
- **Scale:** at w = 1 a cast that trades 2 elixir up earns +0.027, about four
  times a typical v1 decision reward, and an Arrows cast at 1.0 elixir of
  value costs −0.027. At w = 10 a 2-elixir trade is worth about a crown
  (0.25).
- **Why it can pull where v2 could not:** it is not a potential, so it changes
  the advantage of casting against not casting in the same state, whatever
  the critic learns. That also means it changes what training optimizes: a
  little trade value beside winning. The margin measures that cost.

### Dose: one, set by a screen

- **Screen:** w ∈ {1, 3, 10}, each on `FR`'s r6–r8 parents through
  `initialize-full-grid`, with their existing 768-pair plans and arm A's flags
  otherwise (the entropy screen's setup). The w = 0 reference is the eighth's
  A children on the same parents (the entropy screen's β = 0 reference),
  re-evaluated with diagnostics v3.
- **Evaluation:** each screen child deterministic on the baseline's
  development seeds, 200 pairs against each of the retired v1, the heuristic
  and aggressive.
- **Rule (fixed before the screen):** the smallest w that meets all three:
  1. its three children, pooled, make at least 0.2 good casts a game (as
     defined under [Endpoints](#endpoints));
  2. at least two of its three children each make at least 0.2 good casts a
     game;
  3. its three children's landed casts, pooled, pass the spam guard for both
     spells (troop value per landed cast at least 1.5 elixir for Arrows and
     2.0 for Fireball; a spell with no landed cast passes).

  A child's good casts a game is the equal-weight mean over the three
  opponents; pooled is the mean of the three children's. If no w qualifies,
  stop and return to the owner. Match scores are recorded and choose nothing.
- **Why deterministic play:** the entropy screen read training rollouts,
  which kept moving while argmax play turned into Arrows spam.
- **The 0.2:** c3 cast 7 Arrows in 2,000 games, at most 0.004 good casts a
  game, while its games offered about 2.8 Arrows opportunity-seconds a game.
  0.2 is a cast every five games: far above c3 and well short of the
  opportunities. Requiring it in two of three children keeps one child from
  carrying the pool.

### Population

- **36 pairs (owner, December 15; see [Size](#size)), on fresh parents.** BC
  seeds 20260830–20260865 with `FR`'s BC command (`bc --seed <s> --epochs 6`
  on the v4 subset cache), each through `initialize-full-grid`. Training plans
  r66–r101 from `replicate-seeds`, with the disjointness check over every
  earlier plan. Neither range appears as a seed or plan in any doc, script,
  test or source file (checked December 15 over `docs/`, `progress.md`,
  `scripts/`, `tests/` and `src/`); the seed ledger before the freeze is
  binding. The card-entropy population (BC seeds 20260760–20260783, plans
  r42–r65) is spent, and 20260797 was a smoke parent.
- **Arm A (control):** the measured recipe, as in `CC`, `CE` and `PS`:
  learned cadence, `full` loss, reward v1, plan mix, 24 iterations × 32 pairs
  (1,536 updates), torch seed 20260926, full grid.
- **Arm B:** the same, plus `--spell-trade-weight w*`.
- **Built-in checks:**
  - A and B start from the same parent (checksums).
  - B's iteration-0 games equal A's (64 of 64 action-stream and final-state
    hashes): the term changes rewards, not play.
  - B's iteration-0 collection equals A's in every field except rewards and
    discounted returns. B's reward equals A's plus τ on each row that casts a
    spell, and A's on every other row. B's discounted return equals A's plus
    ΔG on every row, by the recursion under [Treatment](#treatment): the
    term on the cast's own row and the discounted later terms on earlier
    rows. Both hold to 1e-9 absolute (floating-point rounding), and every
    other field is byte-identical.
  - Before the freeze, arm A on c3's parent and plan (`CC`'s `b0-s20260750`,
    r32) must end on c3's final weights exactly.
  - Every training and evaluation game has 0 illegal attempts by either side.

### Evaluation

- Each final child, deterministic, learned cadence, on the baseline's
  development seeds: 200 pairs against each of the retired v1, the heuristic
  and aggressive, 1,200 games a child, with the repeat and legality checks.
- **Playstyle diagnostics v3** (new, descriptive): v2's fields plus, per side
  and spell, the landed casts whose troop value is at least the spell's cost,
  the lethal casts, and per Giant play the tower damage its own attacks deal
  (the engine's per-step combat events, `recent_combat_events`, name the
  attacker's card). Computing them changes no game.
- **Runner:** `PS`'s `run.py` with its December 12 fixes (a repeatability or
  legality refusal is never retried; parity counts only an explicit report),
  with arm B's flags changed and the punisher evaluation removed.

### Endpoints

n pairs, two-sided 95% t intervals with n − 1 df.

- **Match (primary):** d = B − A in the primary score, the equal-weight mean of
  the three opponents' scores. Against the −0.05 margin, d is "within margin"
  if its lower bound is above −0.05, "beyond margin" if its upper bound is
  below −0.05, and otherwise "cost unresolved". The eighth's direction and
  size labels are reported too.
- **Good casts (the behavioural endpoint, required to carry):** g = B − A in
  good casts per game. A good cast is a landed Arrows or Fireball cast whose
  troop value is at least the spell's cost (3 for Arrows, 4 for Fireball).
  A child's good casts per game is the equal-weight mean over the three
  opponents. g is "term casts well" if its lower bound is above 0, "control
  casts well" if its upper bound is below 0, and otherwise "unresolved".
- **Spam guard (required to carry), per spell:** pooled over all of arm B's
  evaluation casts, the troop value per landed Arrows cast is at least 1.5
  elixir, and the troop value per landed Fireball cast is at least 2.0
  elixir: half of each spell's cost. Each spell's guard passes if B lands no
  cast of it; the guard passes only if both spells pass. Tower damage does
  not count toward it, so a Fireball that hits only a tower counts 0; lethal
  casts are reported separately.
- **Reported separately, no labels** (per child, per arm, and paired with
  intervals):
  - net spell trade per game (the sum of V − cost over the casts), overall
    and per spell;
  - lethal casts per game (a cast that destroys a tower), per spell;
  - per spell: casts, landed casts and good casts per game, troop value and
    tower damage per landed cast, and the opportunity taken shares;
  - the hand share of each card and the clog share;
  - Giant: plays per game, plays into an affordable answer, and tower damage
    per Giant play;
  - stacking: the profitable-target shares of the child's troops and the
    value the opponents' spells take per cast;
  - sameness: first-play and first-three distinct counts and modal shares,
    tile entropy per card, the west-lane share;
  - per iteration, sampled spell plays and the mean term per game;
  - each opponent's score.

### Decision (fixed before output)

- **Carry the term** if d is "within margin", g is "term casts well" and the
  spam guard passes for both spells, after the validity checks. Carrying
  means the next step is the design of a candidate campaign with it. That
  needs the campaign tooling to accept it (`CANDIDATE_RECIPE` refuses any
  other flag today), fresh provenance, a selection rule, the full evaluation
  and the owner's promotion decision.
- g "term casts well" with d "cost unresolved": do not carry. Report it; a
  larger follow-up needs its own design.
- d "beyond margin": do not carry, and report the trade-off.
- d "within margin" and g "term casts well", but the spam guard fails for
  either spell: do not carry. Report it, naming the spell.
- g "unresolved" or "control casts well": the term at this weight does not
  teach good casts. Report it; the owner chooses what comes next.
- The analysis applies these in a fixed order: an engineering-invalid child
  blocks; then g not "term casts well"; then beyond margin, cost unresolved,
  spam guard, carry.
- **Every outcome:** no child is a promotion candidate, and every export stays
  `diagnostic_only_not_promotable`. c3 stays live.

### Failures

As in the eleventh comparison, with its December 12 fixes:
- an infrastructure failure gets one retry with identical settings;
- a repeatability or legality refusal is never retried and makes the child
  engineering-invalid;
- a collapse or non-finite stop is a recipe outcome, scored with the last good
  actor;
- an engineering-invalid child (parity, illegal action, nondeterminism) blocks
  the carry decision and the favourable labels;
- a missing parity report, primary score or g makes the result incomplete,
  with no labels;
- no run is removed or replaced for its score.

### Size

**Match.** Noncentral t, two-sided α = 0.05. The table gives d's interval
half-width and the chance that d is "within margin" when the true cost is 0
or 0.02. The eleventh comparison's d had SD 0.104, or 0.062 without its one
outlying pair.

| SD of d | 24 pairs: half-width | d = 0 | d = −0.02 | 36 pairs: half-width | d = 0 | d = −0.02 |
| --- | --- | --- | --- | --- | --- | --- |
| 0.058 (eighth) | 0.024 | 0.98 | 0.68 | 0.020 | 1.00 | 0.85 |
| 0.062 (eleventh, without B-r59) | 0.026 | 0.97 | 0.62 | 0.021 | 1.00 | 0.81 |
| 0.082 (sixth) | 0.035 | 0.82 | 0.40 | 0.028 | 0.94 | 0.57 |
| 0.104 (eleventh) | 0.044 | 0.62 | 0.27 | 0.035 | 0.80 | 0.39 |

**Good casts.** There is no planning SD: arm A is expected to be low (most
runs of the recipe barely cast), and B's spread is unknown. The screen's three
children at w* give a first read, reported before the freeze; it does not
change the size.

**Owner's choice: 36 pairs** at the −0.05 margin (December 15). They hold up
better than 24 if one pair is an outlier again (0.80 against 0.62 at SD 0.104
and no true cost), for about 2.5 more hours.

### Cost

| Stage | 36 pairs |
| --- | --- |
| Pre-screen check, screen (9 arms, two at a time) and 12 evaluations | about 55 min |
| Reproduction of c3 (one arm A) | about 7 min |
| BC parents (about 3 min each) | about 108 min |
| Arms (about 7 min each, two at a time) | about 250 min |
| Evaluations (1,200 games, about 1.5 min each) | about 108 min |
| `npm test`, preflight and analysis dry run | about 15 min |
| **Total, local only** | **about 9 hours** |

These are upper estimates: the eleventh comparison planned 7 hours for its
BC parents, 48 arms and 192 evaluations and took about 4.

## Before freezing

- **Code, with tests** (default off; w = 0 byte for byte):
  - the term in the collector, recorded and fixed per arm; the learner
    refuses a mixed w; the candidate recipe refuses a non-zero w;
  - on constructed matches: an Arrows cast on known troops adds
    w × (V − 3) / 75 to its own row's reward and to its own return; every
    earlier row's return gains the term discounted by the intervals between
    them (ΔG above), and their rewards do not change; later rows and every
    other field are unchanged; a cast that has not landed at the match end
    earns −w × cost / 75; the opponent's casts, troop plays and PASS earn no
    term;
  - diagnostics v3, descriptive only: re-evaluating c3 on the baseline's
    seeds reproduces its action-stream and final-state hashes and every v2
    field;
  - `PYTHON=/usr/local/bin/python3 npm test` on this host.
- **Reproduction of c3** (above).
- **Pre-screen check** (outside the population): the term on the screen
  parents' iteration-0 rollouts, per spell: casts per game, the share with V
  at least the cost, and the mean term per game. If no iteration-0 cast is
  good, the term can only push spells down: stop and return to the owner.
- **The screen** and its rule.
- **The seed ledger** for BC seeds 20260830–20260865 and plans r66–r101.
- **A dry run of the analysis** on synthetic results covering every label and
  decision path, including a guard failure on each spell alone.
- **A runner smoke** on parents outside the population.
- **One `FROZEN.txt`** binding the plan, runner, analysis, source, the
  parents' BC command and inputs, before any comparison output.

## What it does not test

- Giant, beyond reporting it.
- Stacking and sameness directly. The stack-punisher result stands.
- Whether spells win games against humans. Every opponent is a bot.
- More than one weight, more than 1,536 updates, the production learner, or
  the term together with reward v2.
- The policy's inputs: it sees how many troops each spell can reach, not
  their value.

## Owner decision on December 15, 2026

The owner answered the draft's five questions and corrected one check:

1. **Treatment:** the signed spell trade reward, approved.
2. **Giant:** reported only; no Giant term.
3. **Dose:** the deterministic screen of w ∈ {1, 3, 10}, selecting the
   smallest qualifying weight. It requires at least 0.2 good casts per game
   pooled, and individually in at least two of the three screen parents'
   children. The anti-spam guard covers both Arrows and Fireball, at half
   their respective costs (1.5 and 2.0 elixir of troop value per landed
   cast), in the screen and in the comparison.
4. **Size and margin:** 36 fresh pairs (BC seeds 20260830–20260865, plans
   r66–r101) at the unchanged −0.05 margin.
5. **Card-use endpoint:** good casts per game stays the behavioural endpoint.
   Net trade, lethal casts and the per-spell breakdowns are reported
   separately.
6. **Correction to the iteration-0 check:** the draft said B's iteration-0
   collection differs from A's only in the rewards and returns of the rows
   that cast a spell. That is wrong: a return is a discounted sum of later
   rewards, so every earlier row's return also carries the later spell terms.
   The check now compares rewards on spell rows and returns on every row by
   the recursion under [Treatment](#treatment), and the code test says the
   same.

c3 stays live, and every experimental model stays non-promotable. The revised
design is committed locally before any implementation.

## Validation

December 15, 2026 (design and the owner's revision): docs only. No code
changed, nothing was trained and no games were run. The match sizing table is
a noncentral t computation (`scipy.stats.nct`, `/usr/local/bin/python3 -I`);
its 24-pair rows at SD 0.058 and 0.082 reproduce the tenth comparison's
table. The seed and plan ranges, BC seeds 20260830–20260865 and plans
r66–r101, were checked with `grep` over `docs/`, `progress.md`, `scripts/`,
`tests/` and `src/`.
