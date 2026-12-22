// Fourteenth comparison, Stage 1 tooling (docs/EDGER_ARROWS_TRAINING_COMPARISON.md):
// the empty-tile Arrows placebo at the thirteenth comparison's branches.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { encodeEdgerV2Action } from "../src/ai/v2/observation.js";
import { createEdgerV2BootstrapModel } from "../src/ai/v2/policy.js";
import { ARROWS_CONFIG } from "../src/sim/config.js";
import { createRng } from "../src/sim/random.js";
import { CARD_STATS } from "../src/sim/stats.js";
import {
  EDGER_V2_CADENCES,
  chooseEmptyArrowsTile,
  runEdgerV2CadenceMatch,
} from "../scripts/edger-v2-cadence-core.mjs";
import { summarizeArrowsPlacebos } from "../scripts/edger-v2-cadence-experiment.mjs";
import { EDGER_RETIRED_V1_MODEL } from "../scripts/edger-harness-opponents.mjs";

const { LEARNED } = EDGER_V2_CADENCES;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The thirteenth comparison's seeded actor (tests/edger-arrows-branch.test.js):
// against aggressive, seed 12 red first meets an opportunity at decision 29.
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

// A constructed decision state: the enemy troops the forecaster returns at
// impact, the engine's entities (towers) and the legal Arrows tiles.
function constructed({ troops = [], towers = [], tiles }) {
  let asked = null;
  return {
    engine: { state: { entities: towers } },
    forecaster: {
      troopsAfter(engine, team, steps) {
        asked = { team, steps };
        return troops;
      },
      asked: () => asked,
    },
    legalActions: [
      { cardId: "knight", x: 9.5, y: 20.5 },
      ...tiles.map(([x, y]) => ({ cardId: "arrows", x, y })),
    ],
  };
}
const tower = (x, y, hp = 1000) => ({ team: "blue", entity_type: "tower", x, y, hp });

test("the placebo tile is the legal Arrows tile farthest from every enemy troop and living tower", () => {
  const radius = ARROWS_CONFIG.radius_tiles;
  assert.equal(radius, CARD_STATS.arrows.radius_tiles);
  const state = constructed({
    troops: [{ x: 4.5, y: 10.5 }],
    towers: [tower(14.5, 6.5), tower(9, 2.5, 0)],
    // (4.5, 13.5) is 3 tiles from the troop (hit); (14.5, 9.5) is 3 tiles
    // from the living tower (hit); (9.5, 2.5) sits on the destroyed tower,
    // which is not a target; (1.5, 30.5) is farthest.
    tiles: [[4.5, 13.5], [14.5, 9.5], [9.5, 2.5], [10.5, 20.5], [1.5, 30.5]],
  });
  const chosen = chooseEmptyArrowsTile({ ...state, actor: "red" });
  assert.deepEqual(state.forecaster.asked(), { team: "blue", steps: ARROWS_CONFIG.cast_delay_ticks });
  assert.deepEqual(chosen.tile, { x: 1.5, y: 30.5 });
  assert.equal(chosen.legal_tiles, 5);
  assert.equal(chosen.empty_tiles, 3);
  assert.equal(chosen.nearest_distance, Math.hypot(1.5 - 4.5, 30.5 - 10.5));
  assert.equal(chosen.placement_index, encodeEdgerV2Action({ actor: "red", action: { cardId: "arrows", x: 1.5, y: 30.5 } }).placement_index);

  // A tile exactly at the radius is hit (the engine's rule is <=).
  const edge = chooseEmptyArrowsTile({
    ...constructed({ troops: [{ x: 4.5, y: 10.5 }], tiles: [[4.5, 10.5 + radius], [4.5, 10.5 + radius + 1]] }),
    actor: "red",
  });
  assert.deepEqual(edge.tile, { x: 4.5, y: 10.5 + radius + 1 });
  assert.equal(edge.empty_tiles, 1);
});

test("placebo ties go to the lowest placement index, in the actor's own frame", () => {
  // Two tiles 10 tiles from the only troop, mirrored left and right.
  const tiles = [[13.5, 16.5], [3.5, 16.5]];
  for (const actor of ["red", "blue"]) {
    const chosen = chooseEmptyArrowsTile({ ...constructed({ troops: [{ x: 8.5, y: 10.5 }], tiles }), actor });
    const indices = tiles.map(([x, y]) => encodeEdgerV2Action({ actor, action: { cardId: "arrows", x, y } }).placement_index);
    assert.equal(chosen.placement_index, Math.min(...indices), actor);
    assert.equal(chosen.empty_tiles, 2);
  }
});

test("the placebo refuses a state with no empty Arrows tile", () => {
  assert.throws(() => chooseEmptyArrowsTile({
    ...constructed({ troops: [{ x: 4.5, y: 10.5 }], towers: [tower(9.5, 25.5)], tiles: [[4.5, 11.5], [9.5, 24.5]] }),
    actor: "red",
  }), /no empty Arrows tile among 2 legal tiles/);
  assert.throws(() => chooseEmptyArrowsTile({ ...constructed({ tiles: [] }), actor: "red" }), /Arrows is not legal/);
});

test("a placebo branch keeps the cast's decision and delay, moves only the tile and records the impact", () => {
  const model = randomModel();
  const own = runEdgerV2CadenceMatch({ ...game(12, "red"), model, arrowsOpportunityLog: true, returnReplay: true });
  const first = own.arrows_opportunity;
  const cast = runEdgerV2CadenceMatch({ ...game(12, "red"), model, forcedArrows: forcedFrom(first), returnReplay: true });
  const delayTicks = cast.forced_arrows.delay_ticks;
  const placebo = runEdgerV2CadenceMatch({
    ...game(12, "red"), model, forcedArrows: { ...forcedFrom(first), placebo: { delay_ticks: delayTicks } }, returnReplay: true,
    recordRows: true,
  });
  const before = (match) => match.replay.actions.filter((action) => action.tick < first.tick);
  assert.deepEqual(before(placebo), before(own));
  const record = placebo.forced_arrows;
  assert.equal(record.placebo, true);
  assert.deepEqual(record.tile, first.tile);
  assert.notDeepEqual(record.placebo_tile, first.tile);
  assert.equal(record.delay_ticks, delayTicks);
  assert.ok(record.nearest_distance > ARROWS_CONFIG.radius_tiles);
  assert.ok(record.empty_tiles > 0 && record.empty_tiles <= record.legal_tiles);
  const atBranch = placebo.replay.actions.filter((action) => action.tick === first.tick && action.actor === "red");
  assert.deepEqual(atBranch.map((action) => [action.cardId, action.x, action.y]),
    [["arrows", record.placebo_tile.x, record.placebo_tile.y]]);
  // This model waits 150 ticks after the branch, and the match ends first.
  const branchRow = placebo.rows.findIndex((row) => row.tick === first.tick);
  assert.equal(branchRow, first.decision_index);
  assert.equal(placebo.rows.length, branchRow + 1);
  assert.ok(placebo.tick < first.tick + delayTicks);
  // Seed 2 red plays on: its next own decision comes exactly the recorded
  // delay (98 ticks) after the placebo, as after the real cast.
  const second = runEdgerV2CadenceMatch({ ...game(2, "red"), model, arrowsOpportunityLog: true }).arrows_opportunity;
  const secondCast = runEdgerV2CadenceMatch({ ...game(2, "red"), model, forcedArrows: forcedFrom(second) }).forced_arrows;
  const secondPlacebo = runEdgerV2CadenceMatch({
    ...game(2, "red"), model, recordRows: true,
    forcedArrows: { ...forcedFrom(second), placebo: { delay_ticks: secondCast.delay_ticks } },
  });
  assert.equal(secondCast.delay_ticks, 98);
  assert.equal(secondPlacebo.rows[second.decision_index].tick, second.tick);
  assert.equal(secondPlacebo.rows[second.decision_index + 1].tick, second.tick + 98);
  assert.equal(secondPlacebo.forced_arrows.hit, false);
  assert.equal(record.cast_played, true);
  assert.equal(record.resolve_tick, first.tick + ARROWS_CONFIG.cast_delay_ticks);
  assert.equal(record.resolved, true);
  assert.equal(record.hit, record.impact.troops_hit > 0 || record.impact.tower_damage > 0);
  assert.equal(record.hit, false);
  assert.equal(record.impact.troop_value, 0);
  // The real cast's record keeps its shape: no placebo fields.
  assert.equal(Object.hasOwn(cast.forced_arrows, "placebo"), false);
  assert.equal(Object.hasOwn(cast.forced_arrows, "hit"), false);

  assert.throws(() => runEdgerV2CadenceMatch({
    ...game(12, "red"), model, forcedArrows: { ...forcedFrom(first), placebo: { delay_ticks: delayTicks + 1 } },
  }), /placebo delay differs/);
  assert.throws(() => runEdgerV2CadenceMatch({
    ...game(12, "red"), model, forcedArrows: { ...forcedFrom(first), tick: first.tick + 1, placebo: { delay_ticks: delayTicks } },
  }), /forced Arrows branch diverged/);
});

test("the placebo summary counts branches, hits and the trade and placebo effects", () => {
  const base = { own: { illegal_attempts: 0 } };
  const games = [
    { ...base, opportunity: { own_card: "PASS", own_cast: false }, branched: true, trade: 1, placebo_effect: 0, delta: 1,
      cast: { illegal_attempts: 0 }, placebo: { illegal_attempts: 0, cast: { resolved: true, hit: false } } },
    { ...base, opportunity: { own_card: "knight", own_cast: false }, branched: true, trade: -0.5, placebo_effect: 0.5, delta: 0,
      cast: { illegal_attempts: 0 }, placebo: { illegal_attempts: 0, cast: { resolved: true, hit: true } } },
    { ...base, opportunity: { own_card: "arrows", own_cast: true }, branched: false },
    { ...base, opportunity: null, branched: false },
  ];
  const summary = summarizeArrowsPlacebos(games);
  assert.equal(summary.games_with_opportunity, 3);
  assert.equal(summary.own_casts, 1);
  assert.equal(summary.branched, 2);
  assert.equal(summary.placebo_resolved, 2);
  assert.equal(summary.placebo_hits, 1);
  assert.equal(summary.trade_mean, 0.25);
  assert.equal(summary.placebo_effect_mean, 0.25);
  assert.equal(summary.delta_mean, 0.5);
  assert.equal(summary.trade_mean_replaced_pass, 1);
  assert.equal(summary.trade_mean_replaced_troop, -0.5);
});

test("arrows-branch --placebo reproduces the branch report and fails closed", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "edger-arrows-placebo-"));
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
    const branchPath = path.join(directory, "branch.json");
    const branched = cli("arrows-branch", "--model", modelPath, "--evaluations", evaluationPath, "--workers", "2", "--out", branchPath);
    assert.equal(branched.status, 0, branched.stderr);
    const branchReport = JSON.parse(fs.readFileSync(branchPath, "utf8"));

    const out = path.join(directory, "placebo.json");
    const placebo = cli("arrows-branch", "--placebo", "--branch-report", branchPath, "--model", modelPath,
      "--evaluations", evaluationPath, "--workers", "2", "--out", out);
    assert.equal(placebo.status, 0, placebo.stderr);
    const report = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.equal(report.schema_version, "edger_v2_arrows_placebo_v1");
    assert.deepEqual(report.identity, { games: 2, failures: { own: [], opportunity: [], cast: [], delta: [] } });
    assert.equal(report.summary.branched, 2);
    for (const entry of report.games) {
      const recorded = branchReport.games[entry.spec_id];
      assert.equal(entry.cast_identity, true);
      assert.equal(entry.cast.action_stream_hash, recorded.forced.action_stream_hash);
      assert.equal(entry.placebo.cast.placebo, true);
      assert.equal(entry.placebo.cast.delay_ticks, recorded.forced.cast.delay_ticks);
      assert.equal(entry.trade, entry.cast.candidate_point - entry.placebo.candidate_point);
      assert.equal(entry.trade + entry.placebo_effect, recorded.forced.delta);
    }

    // A recorded cast game that this source does not reproduce is refused.
    const tampered = structuredClone(branchReport);
    tampered.games[0].forced.final_state_hash = "00000000";
    const tamperedPath = path.join(directory, "tampered.json");
    fs.writeFileSync(tamperedPath, JSON.stringify(tampered));
    const refused = cli("arrows-branch", "--placebo", "--branch-report", tamperedPath, "--model", modelPath,
      "--evaluations", evaluationPath, "--workers", "2", "--out", out);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /did not reproduce the thirteenth comparison/);
    const failed = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.equal(failed.summary, null);
    assert.deepEqual(failed.identity.failures.cast, [0]);
    assert.equal(failed.games[0].branched, false);

    // A recorded opportunity that no longer matches is refused too.
    const moved = structuredClone(branchReport);
    moved.games[1].opportunity.forecast_value += 1e-6;
    fs.writeFileSync(tamperedPath, JSON.stringify(moved));
    const diverged = cli("arrows-branch", "--placebo", "--branch-report", tamperedPath, "--model", modelPath,
      "--evaluations", evaluationPath, "--workers", "2", "--out", out);
    assert.notEqual(diverged.status, 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(out, "utf8")).identity.failures.opportunity, [1]);

    // Reports for another model, own-only reports and bad flag mixes.
    fs.writeFileSync(path.join(directory, "other.json"), JSON.stringify({ ...branchReport, model_sha256: "0".repeat(64) }));
    const wrongModel = cli("arrows-branch", "--placebo", "--branch-report", path.join(directory, "other.json"),
      "--model", modelPath, "--evaluations", evaluationPath, "--out", out);
    assert.match(wrongModel.stderr, /for another model/);
    fs.writeFileSync(path.join(directory, "own.json"), JSON.stringify({ ...branchReport, own_only: true }));
    const ownOnly = cli("arrows-branch", "--placebo", "--branch-report", path.join(directory, "own.json"),
      "--model", modelPath, "--evaluations", evaluationPath, "--out", out);
    assert.match(ownOnly.stderr, /not a complete thirteenth-comparison branch report/);
    const mixed = cli("arrows-branch", "--placebo", "--own-only", "--branch-report", branchPath,
      "--model", modelPath, "--evaluations", evaluationPath, "--out", out);
    assert.match(mixed.stderr, /do not combine/);
    const noPlacebo = cli("arrows-branch", "--branch-report", branchPath, "--model", modelPath, "--evaluations", evaluationPath, "--out", out);
    assert.match(noPlacebo.stderr, /needs --placebo/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
