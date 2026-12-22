// Thirteenth comparison tooling (docs/EDGER_ARROWS_BRANCH_EVALUATION.md): the
// Arrows opportunity trigger, forced Arrows branches and their summary.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { enumerateLegalCardActions } from "../src/ai/botRuntime.js";
import {
  buildEdgerV2LegalMasks,
  buildEdgerV2Observation,
  decodeEdgerV2Action,
} from "../src/ai/v2/observation.js";
import {
  computeEdgerV2DelayLogits,
  computeEdgerV2PlacementLogits,
  createEdgerV2BootstrapModel,
  encodeEdgerV2PolicyState,
} from "../src/ai/v2/policy.js";
import { ARROWS_CONFIG } from "../src/sim/config.js";
import { createRng } from "../src/sim/random.js";
import { CARD_STATS } from "../src/sim/stats.js";
import { SCENARIO_FIXTURES } from "../scripts/edger-evaluation-core.mjs";
import { bestSpellCast } from "../scripts/edger-playstyle-core.mjs";
import { createImpactForecaster } from "../scripts/edger-stack-punisher.mjs";
import {
  ARROWS_CARD_INDEX,
  ARROWS_OPPORTUNITY_MIN_VALUE,
  EDGER_V2_CADENCES,
  arrowsOwnTileForecast,
  decideForcedArrowsCast,
  runEdgerV2CadenceMatch,
} from "../scripts/edger-v2-cadence-core.mjs";
import { summarizeArrowsBranches } from "../scripts/edger-v2-cadence-experiment.mjs";
import { runArrowsBranchSpec } from "../scripts/edger-v2-cadence-worker.mjs";
import { EDGER_RETIRED_V1_MODEL } from "../scripts/edger-harness-opponents.mjs";

const { LEARNED } = EDGER_V2_CADENCES;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The cadence tests' seeded actor. Against aggressive, seed 12 red first meets
// an opportunity at decision 29 and plays Musketeer; seed 11 blue casts Arrows
// at its first; seed 9 red's forced cast is still in the air when it loses.
function randomModel(seed = 8, scale = 0.35) {
  const model = createEdgerV2BootstrapModel({ modelId: `fireball-gap-test-${seed}` });
  const rng = createRng(seed);
  const fill = (values) => {
    for (let index = 0; index < values.length; index += 1) {
      values[index] = (rng() * 2 - 1) * scale;
    }
  };
  for (const layer of Object.values(model.weights)) {
    if (Array.isArray(layer)) {
      fill(layer);
    } else {
      fill(layer.weights);
      fill(layer.bias);
    }
  }
  return model;
}

const game = (seed, candidateActor) => ({
  seed, candidateActor, cadence: LEARNED, opponentBotId: "aggressive", edgerBotModel: EDGER_RETIRED_V1_MODEL,
});
const forcedFrom = (opportunity) => ({
  decision_index: opportunity.decision_index,
  tick: opportunity.tick,
  tile: opportunity.tile,
  forecast_value: opportunity.forecast_value,
});

function firstStrictArgmax(logits, mask) {
  let best = -1;
  for (let index = 0; index < logits.length; index += 1) {
    if (mask[index] && (best < 0 || logits[index] > logits[best])) {
      best = index;
    }
  }
  return best;
}

test("Arrows diagnostics are absent by default and never change a game", () => {
  const model = randomModel();
  const plain = runEdgerV2CadenceMatch({ ...game(12, "red"), model });
  for (const key of ["arrows_opportunity", "forced_arrows"]) {
    assert.equal(Object.hasOwn(plain, key), false, key);
  }
  const logged = runEdgerV2CadenceMatch({ ...game(12, "red"), model, arrowsOpportunityLog: true });
  assert.equal(logged.action_stream_hash, plain.action_stream_hash);
  assert.equal(logged.final_state_hash, plain.final_state_hash);
  const first = logged.arrows_opportunity;
  assert.equal(first.decision_index, 29);
  assert.equal(first.own_card, "musketeer");
  assert.equal(first.own_cast, false);
  assert.ok(first.forecast_value >= ARROWS_OPPORTUNITY_MIN_VALUE);
  assert.equal(first.impact_steps, ARROWS_CONFIG.cast_delay_ticks);
  assert.ok(first.arrows_probability > 0 && first.arrows_probability < 1);

  const cast = runEdgerV2CadenceMatch({ ...game(11, "blue"), model, arrowsOpportunityLog: true }).arrows_opportunity;
  assert.equal(cast.own_cast, true);
  assert.deepEqual({ x: cast.own_action.x, y: cast.own_action.y }, cast.tile);

  // Sampled play takes the log too since the fourteenth comparison's training
  // branches (tests/edger-arrows-training.test.js); the cadence must be learned.
  assert.throws(() => runEdgerV2CadenceMatch({
    ...game(12, "red"), model, cadence: EDGER_V2_CADENCES.FIXED_ONE_TICK, arrowsOpportunityLog: true,
  }), /Arrows branches play learned-cadence games/);
});

test("the trigger reads the model's own Arrows tile and its forecast at impact", () => {
  const model = randomModel();
  let checked = 0;
  let ownBelowBest = 0;
  for (const fixture of SCENARIO_FIXTURES) {
    const engine = fixture.makeEngine();
    const actor = fixture.actor;
    const legalActions = enumerateLegalCardActions({ engine, actor });
    const arrowsTiles = legalActions.filter((action) => action.cardId === "arrows");
    const withoutArrows = legalActions.filter((action) => action.cardId !== "arrows");
    assert.equal(arrowsOwnTileForecast({
      model, engine, actor, legalActions: withoutArrows, forecaster: createImpactForecaster(),
    }), null, fixture.id);
    if (arrowsTiles.length < 2) {
      continue;
    }
    const own = arrowsOwnTileForecast({ model, engine, actor, legalActions, forecaster: createImpactForecaster() });
    const encodedState = encodeEdgerV2PolicyState({ model, observation: buildEdgerV2Observation({ engine, actor }) });
    const placementMask = buildEdgerV2LegalMasks({ actor, legalActions, selectedCardIndex: ARROWS_CARD_INDEX }).placement;
    const placementIndex = firstStrictArgmax(computeEdgerV2PlacementLogits({
      model, encodedState, cardIndex: ARROWS_CARD_INDEX, mask: placementMask,
    }), placementMask);
    const { action } = decodeEdgerV2Action({ actor, cardIndex: ARROWS_CARD_INDEX, placementIndex, delayIndex: 0 });
    assert.deepEqual(own.tile, { x: action.x, y: action.y }, fixture.id);
    const troops = createImpactForecaster().troopsAfter(engine, actor === "blue" ? "red" : "blue", ARROWS_CONFIG.cast_delay_ticks);
    assert.equal(own.forecast_value, bestSpellCast(troops, CARD_STATS.arrows, [own.tile]).value, fixture.id);
    assert.equal(own.qualifies, own.forecast_value >= ARROWS_OPPORTUNITY_MIN_VALUE);
    const best = bestSpellCast(troops, CARD_STATS.arrows, arrowsTiles).value;
    assert.ok(own.forecast_value <= best + 1e-12, fixture.id);
    // Only the legal tiles count, and the trigger reads the own tile, not the
    // best one: with a single tile legal that reaches no troop, the own tile
    // is that tile and its forecast is 0, whatever the best tile was worth.
    const other = arrowsTiles.find((tile) => bestSpellCast(troops, CARD_STATS.arrows, [tile]).value === 0);
    const restricted = arrowsOwnTileForecast({
      model, engine, actor, legalActions: [...withoutArrows, other], forecaster: createImpactForecaster(),
    });
    assert.deepEqual(restricted.tile, { x: other.x, y: other.y }, fixture.id);
    assert.equal(restricted.forecast_value, 0, fixture.id);
    assert.equal(restricted.qualifies, false, fixture.id);
    ownBelowBest += best > 0 ? 1 : 0;
    checked += 1;
  }
  assert.ok(checked > 0, "some fixture must have Arrows legal");
  assert.ok(ownBelowBest > 0, "some fixture must have a tile worth more than the restricted own tile");
});

test("the forced decision is Arrows at the own tile with the delay head's own choice", () => {
  const model = randomModel();
  const fixture = SCENARIO_FIXTURES.find((candidate) => {
    const legal = enumerateLegalCardActions({ engine: candidate.makeEngine(), actor: candidate.actor });
    return legal.some((action) => action.cardId === "arrows");
  });
  const engine = fixture.makeEngine();
  const actor = fixture.actor;
  const legalActions = enumerateLegalCardActions({ engine, actor });
  const opportunity = { ...arrowsOwnTileForecast({ model, engine, actor, legalActions, forecaster: createImpactForecaster() }), actor };
  const decision = decideForcedArrowsCast({ model, opportunity });
  assert.equal(decision.indices.card_index, ARROWS_CARD_INDEX);
  assert.deepEqual({ x: decision.action.x, y: decision.action.y }, opportunity.tile);
  const encodedState = encodeEdgerV2PolicyState({ model, observation: buildEdgerV2Observation({ engine, actor }) });
  const delayMask = buildEdgerV2LegalMasks({ actor, legalActions, selectedCardIndex: ARROWS_CARD_INDEX }).delay;
  const delayIndex = firstStrictArgmax(computeEdgerV2DelayLogits({
    model, encodedState, cardIndex: ARROWS_CARD_INDEX, placementIndex: opportunity.placement_index, mask: delayMask,
  }), delayMask);
  assert.equal(decision.indices.delay_index, delayIndex);
  assert.equal(decision.delayTicks, decodeEdgerV2Action({
    actor, cardIndex: ARROWS_CARD_INDEX, placementIndex: opportunity.placement_index, delayIndex,
  }).delayTicks);
});

test("a forced branch equals the own game up to the branch, records the impact and refuses divergence", () => {
  const model = randomModel();
  const own = runEdgerV2CadenceMatch({ ...game(12, "red"), model, arrowsOpportunityLog: true, returnReplay: true });
  const first = own.arrows_opportunity;
  const forced = runEdgerV2CadenceMatch({ ...game(12, "red"), model, forcedArrows: forcedFrom(first), returnReplay: true });
  const before = (match) => match.replay.actions.filter((action) => action.tick < first.tick);
  assert.deepEqual(before(forced), before(own));
  const atBranch = forced.replay.actions.filter((action) => action.tick === first.tick && action.actor === "red");
  assert.deepEqual(atBranch.map((action) => [action.cardId, action.x, action.y]), [["arrows", first.tile.x, first.tile.y]]);
  const record = forced.forced_arrows;
  assert.equal(record.cast_played, true);
  assert.equal(record.resolve_tick, first.tick + ARROWS_CONFIG.cast_delay_ticks);
  assert.equal(record.resolved, true);
  assert.equal(record.impact.tick, record.resolve_tick);
  assert.equal(record.good, record.impact.troop_value >= CARD_STATS.arrows.cost);
  assert.ok(record.impact.troops_hit > 0);

  assert.throws(() => runEdgerV2CadenceMatch({
    ...game(12, "red"), model, forcedArrows: { ...forcedFrom(first), tick: first.tick + 1 },
  }), /forced Arrows branch diverged/);
  assert.throws(() => runEdgerV2CadenceMatch({
    ...game(12, "red"), model, forcedArrows: { ...forcedFrom(first), tile: { x: first.tile.x + 1, y: first.tile.y } },
  }), /forced Arrows branch diverged/);
  assert.throws(() => runEdgerV2CadenceMatch({
    ...game(12, "red"), model, forcedArrows: forcedFrom(first), forcedFireball: { decision_index: 0, category: "cluster" },
  }), /not both/);

  // Seed 9 red loses five ticks after its forced cast, before the impact.
  const late = runEdgerV2CadenceMatch({ ...game(9, "red"), model, arrowsOpportunityLog: true }).arrows_opportunity;
  const unresolved = runEdgerV2CadenceMatch({ ...game(9, "red"), model, forcedArrows: forcedFrom(late) }).forced_arrows;
  assert.equal(unresolved.cast_played, true);
  assert.equal(unresolved.resolved, false);
  assert.equal(unresolved.impact, null);
  assert.equal(unresolved.good, false);
});

test("the summary counts own casts, branches, replaced actions and unbranched games as zero", () => {
  const games = [
    { opportunity: { own_card: "PASS", own_cast: false }, branched: true, own: { illegal_attempts: 0 },
      forced: { delta: 1, illegal_attempts: 0, cast: { resolved: true, good: true } } },
    { opportunity: { own_card: "knight", own_cast: false }, branched: true, own: { illegal_attempts: 0 },
      forced: { delta: -0.5, illegal_attempts: 0, cast: { resolved: true, good: false } } },
    { opportunity: { own_card: "arrows", own_cast: true }, branched: false, own: { illegal_attempts: 0 } },
    { opportunity: null, branched: false, own: { illegal_attempts: 0 } },
  ];
  const summary = summarizeArrowsBranches(games);
  assert.equal(summary.games_with_opportunity, 3);
  assert.equal(summary.own_casts, 1);
  assert.equal(summary.branched, 2);
  assert.equal(summary.resolved, 2);
  assert.equal(summary.good, 1);
  assert.equal(summary.delta_mean_given_branch, 0.25);
  assert.equal(summary.delta_mean_full_suite, 0.5 / 4);
  assert.equal(summary.delta_mean_replaced_pass, 1);
  assert.equal(summary.delta_mean_replaced_troop, -0.5);
  assert.deepEqual(summary.replaced_own_cards, { PASS: 1, knight: 1 });
});

test("arrows-branch reproduces a model's evaluation, can log without forcing, and fails closed", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "edger-arrows-branch-"));
  try {
    const modelPath = path.join(directory, "model.json");
    fs.writeFileSync(modelPath, JSON.stringify(randomModel()));
    const seedsPath = path.join(directory, "seeds.json");
    const evaluationPath = path.join(directory, "aggressive.json");
    fs.writeFileSync(seedsPath, JSON.stringify({ schema_version: "edger_v2_cadence_seed_plan_v1", development: [12], probe: [], training: [] }));
    const cli = (...args) => spawnSync(process.execPath, [path.join(ROOT, "scripts", "edger-v2-cadence-experiment.mjs"), ...args],
      { cwd: ROOT, encoding: "utf8" });
    const evaluated = cli("evaluate", "--model", modelPath, "--cadence", LEARNED, "--opponent", "aggressive", "--pairs", "1",
      "--workers", "2", "--seeds", seedsPath, "--seed-set", "development", "--out", evaluationPath);
    assert.equal(evaluated.status, 0, evaluated.stderr);
    const out = path.join(directory, "branch.json");
    const branched = cli("arrows-branch", "--model", modelPath, "--evaluations", evaluationPath, "--workers", "2", "--out", out);
    assert.equal(branched.status, 0, branched.stderr);
    const report = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.equal(report.schema_version, "edger_v2_arrows_branch_v1");
    assert.equal(report.own_only, false);
    assert.deepEqual(report.identity, { games: 2, reproduced: 2, failures: [] });
    assert.equal(report.summary.branched, 2);
    assert.deepEqual(report.summary.replaced_own_cards, { PASS: 1, musketeer: 1 });
    const red = report.games.find((entry) => entry.candidate_actor === "red");
    assert.equal(red.forced.cast.cast_played, true);
    assert.equal(red.forced.delta, red.forced.candidate_point - red.own.candidate_point);

    const ownOnlyOut = path.join(directory, "own.json");
    const logged = cli("arrows-branch", "--own-only", "--model", modelPath, "--evaluations", evaluationPath, "--workers", "2", "--out", ownOnlyOut);
    assert.equal(logged.status, 0, logged.stderr);
    const ownOnly = JSON.parse(fs.readFileSync(ownOnlyOut, "utf8"));
    assert.equal(ownOnly.own_only, true);
    assert.equal(ownOnly.summary.games_with_opportunity, 2);
    assert.equal(ownOnly.summary.branched, 0);
    assert.deepEqual(ownOnly.games.map((entry) => entry.opportunity), report.games.map((entry) => entry.opportunity));

    const tampered = JSON.parse(fs.readFileSync(evaluationPath, "utf8"));
    tampered.results[0].final_state_hash = "0".repeat(64);
    fs.writeFileSync(evaluationPath, JSON.stringify(tampered));
    const refused = cli("arrows-branch", "--model", modelPath, "--evaluations", evaluationPath, "--workers", "2", "--out", out);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /did not reproduce their recorded hashes/);
    const failed = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.equal(failed.summary, null);
    assert.equal(failed.games.filter((entry) => entry.branched).length, 1);
    fs.writeFileSync(path.join(directory, "other.json"), JSON.stringify(randomModel(9)));
    const wrongModel = cli("arrows-branch", "--model", path.join(directory, "other.json"), "--evaluations", evaluationPath, "--out", out);
    assert.notEqual(wrongModel.status, 0);
    assert.match(wrongModel.stderr, /not a deterministic learned-cadence bot evaluation of this model/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("a branch spec without a reproduced own game is never forced", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "edger-arrows-spec-"));
  try {
    const modelPath = path.join(directory, "model.json");
    fs.writeFileSync(modelPath, JSON.stringify(randomModel()));
    const output = runArrowsBranchSpec({
      spec_id: 0, pair_id: "pair-0", kind: "arrows-branch", seed: 12, candidate_actor: "red", model_path: modelPath,
      cadence: LEARNED, opponent: "aggressive", expected_action_stream_hash: "x", expected_final_state_hash: "y",
      expected_candidate_point: 0,
    });
    assert.equal(output.identity, false);
    assert.equal(output.branched, false);
    assert.equal(output.opportunity.decision_index, 29);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
