// Fourteenth comparison, Stage 2 tooling (docs/EDGER_ARROWS_TRAINING_COMPARISON.md):
// counterfactual Arrows rows in sampled training games.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { EDGER_V2_CARD_ACTIONS } from "../src/ai/v2/observation.js";
import { createEdgerV2BootstrapModel, validateEdgerV2PolicyModel } from "../src/ai/v2/policy.js";
import { createRng } from "../src/sim/random.js";
import {
  ARROWS_CARD_INDEX,
  EDGER_V2_CADENCE_REWARD_VERSION,
  runEdgerV2CadenceMatch,
} from "../scripts/edger-v2-cadence-core.mjs";
import { summarizeArrowsBranchRows } from "../scripts/edger-v2-cadence-experiment.mjs";
import { collectArrowsBranch, runCadenceSpec } from "../scripts/edger-v2-cadence-worker.mjs";
import { EDGER_RETIRED_V1_MODEL } from "../scripts/edger-harness-opponents.mjs";
import { spawnNativePython } from "../scripts/python-runtime.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function rowsModel(seed = 8) {
  const model = createEdgerV2BootstrapModel({ modelId: `arrows-rows-test-${seed}` });
  const rng = createRng(seed);
  const fill = (values) => {
    for (let index = 0; index < values.length; index += 1) {
      values[index] = (rng() * 2 - 1) * 0.35;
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
  return validateEdgerV2PolicyModel(model);
}

// Sampled training games. With this model, heuristic seed 9106 red is branched
// at decision 28 (own draw PASS); aggressive seed 9103 blue samples Arrows at
// its opportunity; aggressive seed 9101 blue has none.
const sampled = (model, seed, candidateActor, opponentBotId) => ({
  seed, candidateActor, model, cadence: "learned", opponentBotId, edgerBotModel: EDGER_RETIRED_V1_MODEL,
  mode: "sample", recordRows: true,
});
const withoutReturns = ({ reward, discounted_return: discountedReturn, interval_ticks: interval, ...rest }) => rest;

test("a counterfactual Arrows branch leaves the rollout unchanged and records the paired returns", () => {
  const model = rowsModel();
  const matchArgs = sampled(model, 9106, "red", "edger_heuristic");
  const plain = runEdgerV2CadenceMatch(matchArgs);
  const rollout = runEdgerV2CadenceMatch({ ...matchArgs, arrowsOpportunityLog: true });
  assert.equal(rollout.action_stream_hash, plain.action_stream_hash);
  assert.equal(rollout.final_state_hash, plain.final_state_hash);
  assert.deepEqual(rollout.rows, plain.rows);

  const record = collectArrowsBranch({ matchArgs, rollout });
  const index = record.decision_index;
  assert.equal(record.branched, true);
  assert.equal(index, 28);
  assert.equal(record.own_card, "PASS");
  assert.equal(record.card_index, ARROWS_CARD_INDEX);
  assert.equal(record.tick, rollout.rows[index].tick);
  assert.deepEqual(record.sampled_indices, {
    card_index: rollout.rows[index].card_index,
    placement_index: rollout.rows[index].placement_index,
    delay_index: rollout.rows[index].delay_index,
  });

  // The branch replayed independently, without the state and draw checks.
  const branch = runEdgerV2CadenceMatch({
    ...matchArgs,
    forcedArrows: { decision_index: index, tick: record.tick, tile: record.tile, forecast_value: record.forecast_value },
  });
  assert.equal(branch.action_stream_hash, record.branch.action_stream_hash);
  assert.equal(branch.candidate_point, record.branch.candidate_point);
  // Up to the branch row the games and draws are the rollout's: the sampler
  // stayed aligned. Then the row is the forced cast at the own tile.
  assert.deepEqual(branch.rows.slice(0, index).map(withoutReturns), rollout.rows.slice(0, index).map(withoutReturns));
  const forced = branch.rows[index];
  assert.equal(forced.card_index, ARROWS_CARD_INDEX);
  assert.deepEqual({ x: forced.action.x, y: forced.action.y }, record.tile);
  assert.equal(forced.delay_ticks, record.forced_delay_ticks);
  assert.equal(forced.potential, rollout.rows[index].potential);
  // G is each game's discounted return at the branch row.
  assert.equal(record.g_own, rollout.rows[index].discounted_return);
  assert.equal(record.g_cast, forced.discounted_return);
  assert.equal(record.delta_g, record.g_cast - record.g_own);
  assert.notEqual(record.delta_g, 0);
  assert.equal(record.cast.resolved, true);
  assert.equal(record.branch.illegal_attempts, 0);

  // A branch that reaches another state or draw is refused.
  const checked = { decision_index: index, tick: record.tick, tile: record.tile, forecast_value: record.forecast_value };
  assert.throws(() => runEdgerV2CadenceMatch({ ...matchArgs, forcedArrows: { ...checked, state_hash: "00000000" } }),
    /forced Arrows branch diverged/);
  assert.throws(() => runEdgerV2CadenceMatch({
    ...matchArgs,
    forcedArrows: { ...checked, sampled_indices: { ...record.sampled_indices, delay_index: record.sampled_indices.delay_index + 1 } },
  }), /forced Arrows branch diverged/);
  // The placebo stays deterministic, and the branches need the learned cadence.
  assert.throws(() => runEdgerV2CadenceMatch({ ...matchArgs, forcedArrows: { ...checked, placebo: { delay_ticks: 1 } } }),
    /the Arrows placebo replays deterministic games/);
  assert.throws(() => runEdgerV2CadenceMatch({ ...matchArgs, cadence: "fixed_one_tick", arrowsOpportunityLog: true }),
    /Arrows branches play learned-cadence games/);
});

test("a sampled Arrows at the opportunity has no branch, and a game without one records null", () => {
  const model = rowsModel();
  const castArgs = sampled(model, 9103, "blue", "aggressive");
  const cast = collectArrowsBranch({ matchArgs: castArgs, rollout: runEdgerV2CadenceMatch({ ...castArgs, arrowsOpportunityLog: true }) });
  assert.equal(cast.branched, false);
  assert.equal(cast.own_card, "arrows");
  assert.equal(cast.sampled_indices.card_index, ARROWS_CARD_INDEX);
  for (const key of ["g_own", "g_cast", "delta_g", "branch"]) {
    assert.equal(Object.hasOwn(cast, key), false, key);
  }
  const noneArgs = sampled(model, 9101, "blue", "aggressive");
  assert.equal(collectArrowsBranch({ matchArgs: noneArgs, rollout: runEdgerV2CadenceMatch({ ...noneArgs, arrowsOpportunityLog: true }) }), null);
  // No game is played for a sampled cast: matchArgs is never read.
  const fake = { arrows_opportunity: { decision_index: 3, tick: 90, own_card: "arrows", own_cast: true } };
  assert.equal(collectArrowsBranch({ matchArgs: null, rollout: fake }).branched, false);

  const summary = summarizeArrowsBranchRows([
    { arrows_branch: null, sampled_arrows_plays: 1 },
    { arrows_branch: cast, sampled_arrows_plays: 2 },
    { arrows_branch: { branched: true, own_card: "PASS", delta_g: 0.5, branch: { candidate_point: 1, illegal_attempts: 0 },
      cast: { resolved: true, good: true } }, sampled_arrows_plays: 0 },
    { arrows_branch: { branched: true, own_card: "knight", delta_g: -0.25, branch: { candidate_point: 0, illegal_attempts: 0 },
      cast: { resolved: false, good: false } }, sampled_arrows_plays: 0 },
  ]);
  assert.deepEqual(summary, {
    games: 4, opportunities: 3, sampled_arrows_at_opportunity: 1, branches: 2, branches_per_game: 0.5,
    delta_g_mean: 0.125, delta_g_positive_share: 0.5, delta_g_negative_share: 0.5, branch_point_mean: 0.5,
    cast_resolved: 1, cast_good: 1, illegal_attempts: 0, sampled_arrows_plays: 3,
  });
});

test("a collect spec with counterfactual rows writes the same episode and adds only the branch record", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "edger-arrows-rows-spec-"));
  try {
    const modelPath = path.join(directory, "model.json");
    fs.writeFileSync(modelPath, JSON.stringify(rowsModel()));
    const base = {
      spec_id: 0, pair_id: "pair-0", match_index: 0, kind: "collect", seed: 9106, candidate_actor: "red",
      model_path: modelPath, cadence: "learned", opponent: "edger_heuristic", episode_id: "it0-pair0-red",
      model_sha256: "test", reward_version: EDGER_V2_CADENCE_REWARD_VERSION,
    };
    const plain = runCadenceSpec({ ...base, out_dir: path.join(directory, "A") });
    const rows = runCadenceSpec({ ...base, out_dir: path.join(directory, "B"), arrows_branch_rows: true });
    const read = (dir, ext) => fs.readFileSync(path.join(directory, dir, `it0-pair0-red.${ext}`));
    assert.ok(read("A", "bin").equals(read("B", "bin")), "the episode body is byte for byte the plan arm's");
    const plainHeader = JSON.parse(read("A", "json"));
    const { arrows_branch_rows: flag, arrows_branch: branch, ...rest } = JSON.parse(read("B", "json"));
    assert.deepEqual(rest, plainHeader);
    assert.equal(flag, true);
    assert.equal(branch.branched, true);
    assert.deepEqual(rows.arrows_branch, branch);
    // This rollout samples Arrows twice, elsewhere than at its opportunity.
    assert.equal(rows.sampled_arrows_plays, 2);
    for (const key of ["arrows_branch", "sampled_arrows_plays", "arrows_opportunity"]) {
      assert.equal(Object.hasOwn(plain, key), false, key);
    }
    for (const key of ["arrows_branch_rows", "arrows_branch"]) {
      assert.equal(Object.hasOwn(plainHeader, key), false, key);
    }
    const { arrows_branch: _branch, sampled_arrows_plays: _plays, header: rowsHeader, ...rowsRest } = rows;
    const { header: plainHeaderPath, ...plainRest } = plain;
    // Equal but for timings.
    const untimed = (output) => ({ ...output, wall_seconds: 0, stats: { ...output.stats, inference_ms: 0 } });
    assert.deepEqual(untimed(rowsRest), untimed(plainRest));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("train-arm records counterfactual Arrows rows, refuses other settings and keeps the flag on resume", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "edger-arrows-rows-arm-"));
  try {
    const python = (argv) => {
      const result = spawnNativePython(argv, {
        cwd: ROOT, encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
      });
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
      return result.stdout;
    };
    python(["-c", [
      "import importlib.util, sys, torch",
      `spec = importlib.util.spec_from_file_location("t", ${JSON.stringify(path.join(ROOT, "scripts", "edger-v2-training.py"))})`,
      "t = importlib.util.module_from_spec(spec); sys.modules['t'] = t; spec.loader.exec_module(t)",
      "torch.manual_seed(7); m = t.EdgerV2Policy(5)",
      "vocab = {'aggressive': 0, 'defender': 1, 'edger': 2, 'edger_heuristic': 3, 'random': 4}",
      "p = t.checkpoint_payload(model=m, optimizer=torch.optim.Adam(m.parameters()), phase='behavior_cloning', seed=7, manifest_hash='test', dataset_checksum='test', parent_checkpoint=None, vocab=vocab, metrics={})",
      `t.save_checkpoint(${JSON.stringify(path.join(directory, "parent.pt"))}, p)`,
    ].join("\n")]);
    const initial = path.join(directory, "initial.pt");
    const initialModel = path.join(directory, "initial.json");
    python([path.join(ROOT, "scripts", "edger-v2-training.py"), "initialize-full-grid",
      "--checkpoint", path.join(directory, "parent.pt"), "--out", initial, "--model-out", initialModel]);
    const planPath = path.join(directory, "plan.json");
    fs.writeFileSync(planPath, JSON.stringify({
      // This parent's only opportunity among the seeds searched: retired-v1
      // seed 9111, red, which is branched.
      schema_version: "edger_v2_cadence_seed_plan_v1", training: [9111, 9103],
      training_opponents: ["edger", "aggressive"],
    }));
    const experiment = path.join(ROOT, "scripts", "edger-v2-cadence-experiment.mjs");
    const trainArm = (work, iterations, extra, cadence = "learned") => spawnSync(process.execPath, [
      experiment, "train-arm", "--arm", path.basename(work), "--cadence", cadence, "--seeds", planPath,
      "--iterations", String(iterations), "--pairs-per-iteration", "1", "--workers", "2", "--torch-seed", "20260926",
      "--parent-checkpoint", initial, "--parent-model", initialModel, "--work-dir", work, ...extra,
    ], { cwd: ROOT, encoding: "utf8" });
    const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
    const checkpointRecord = (file) => JSON.parse(python(["-c", [
      "import json, torch",
      `c = torch.load(${JSON.stringify(file)}, map_location='cpu', weights_only=False)`,
      "print(json.dumps(c.get('arrows_branch_rows')))",
    ].join("\n")]));

    // Refused before any work.
    for (const [extra, cadence, pattern] of [
      [["--arrows-branch-rows", "yes"], "learned", /takes no value/],
      [["--arrows-branch-rows"], "fixed_one_tick", /needs the learned cadence/],
      [["--arrows-branch-rows", "--loss-mode", "critic_only"], "learned", /no actor loss/],
      [["--arrows-branch-rows", "--spell-trade-weight", "3"], "learned", /plan opponent mix and no spell trade weight/],
      [["--arrows-branch-rows", "--opponent-mix", "snapshot-league"], "learned",
        /plan opponent mix and no spell trade weight/],
    ]) {
      const work = path.join(directory, "refused");
      const result = trainArm(work, 1, extra, cadence);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, pattern);
      assert.equal(fs.existsSync(work), false);
    }

    const plan = path.join(directory, "A");
    const planRun = trainArm(plan, 2, []);
    assert.equal(planRun.status, 0, planRun.stderr);
    const rows = path.join(directory, "B");
    const rowsRun = trainArm(rows, 2, ["--arrows-branch-rows"]);
    assert.equal(rowsRun.status, 0, rowsRun.stderr);

    // Iteration 0: the same games and episode bodies as the plan arm; the
    // headers only add the branch record.
    const headers = (work, iteration) => read(path.join(work, `iter${iteration}`, "collection.json")).episodes
      .map((episode) => read(episode.header));
    const strip = ({ arrows_branch_rows: flag, arrows_branch: branch, ...rest }) => rest;
    assert.deepEqual(headers(rows, 0).map(strip), headers(plan, 0));
    const collection = read(path.join(rows, "iter0", "collection.json"));
    const status = read(path.join(rows, "arm-status.json"));
    assert.equal(status.arrows_branch_rows, true);
    assert.equal(collection.arrows_branch_rows, true);
    assert.deepEqual(status.iterations[0].arrows_branch, collection.arrows_branch_summary);
    assert.ok(headers(rows, 0).every((header) => header.arrows_branch_rows === true && "arrows_branch" in header));
    const branched = headers(rows, 0).filter((header) => header.arrows_branch?.branched);
    assert.equal(collection.arrows_branch_summary.branches, branched.length);
    assert.ok(branched.length > 0, "the plan's first pair must reach a branch");
    for (const header of branched) {
      assert.equal(header.arrows_branch.delta_g, header.arrows_branch.g_cast - header.arrows_branch.g_own);
    }
    const metrics = read(path.join(rows, "iter0", "learner-metrics.json"));
    assert.equal(metrics.arrows_branch_rows, true);
    assert.equal(metrics.arrows_branch.branch_rows, branched.length);
    assert.equal(checkpointRecord(path.join(rows, "iter0", "checkpoint.pt")), true);
    assert.notDeepEqual(read(path.join(rows, "iter0", "model.json")).weights, read(path.join(plan, "iter0", "model.json")).weights,
      "the counterfactual row changes the update");
    for (const file of [path.join(plan, "arm-status.json"), path.join(plan, "iter0", "collection.json"),
      path.join(plan, "iter0", "learner-metrics.json")]) {
      const record = read(file);
      assert.equal("arrows_branch_rows" in record || "arrows_branch" in record, false, file);
    }
    assert.equal(checkpointRecord(path.join(plan, "iter0", "checkpoint.pt")), null);

    // The flag is fixed across a resume.
    const resumed = path.join(directory, "B-resume");
    assert.equal(trainArm(resumed, 2, ["--arrows-branch-rows", "--interrupt-after-iteration", "0"]).status, 75);
    const refused = trainArm(resumed, 2, ["--start-iteration", "1"]);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /cannot resume: the counterfactual Arrows rows setting differs from the interrupted run/);
    const finished = trainArm(resumed, 2, ["--arrows-branch-rows", "--start-iteration", "1"]);
    assert.equal(finished.status, 0, finished.stderr);
    assert.equal(read(path.join(resumed, "arm-status.json")).stop_reason, "completed");
    assert.equal(checkpointRecord(path.join(resumed, "iter1", "checkpoint.pt")), true);
    assert.deepEqual(read(path.join(resumed, "iter1", "model.json")).weights, read(path.join(rows, "iter1", "model.json")).weights);

    // collect takes the flag too (the pilot's iteration-0 check), with the arm's result.
    const collectCli = (extra, cadence = "learned") => spawnSync(process.execPath, [
      experiment, "collect", "--seeds", planPath, "--iteration", "0", "--pairs-per-iteration", "1",
      "--model", initialModel, "--cadence", cadence, "--out-dir", path.join(directory, "collected", "episodes"),
      "--out", path.join(directory, "collected", "collection.json"), "--workers", "2", ...extra,
    ], { cwd: ROOT, encoding: "utf8" });
    for (const [extra, cadence, pattern] of [
      [["--arrows-branch-rows", "yes"], "learned", /takes no value/],
      [["--arrows-branch-rows"], "fixed_one_tick", /needs the learned cadence/],
      [["--arrows-branch-rows", "--spell-trade-weight", "3"], "learned", /plan opponents and no spell trade term/],
    ]) {
      const result = collectCli(extra, cadence);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, pattern);
    }
    const collected = collectCli(["--arrows-branch-rows"]);
    assert.equal(collected.status, 0, collected.stderr);
    const cliCollection = read(path.join(directory, "collected", "collection.json"));
    assert.equal(cliCollection.arrows_branch_rows, true);
    assert.deepEqual(cliCollection.arrows_branch_summary, collection.arrows_branch_summary);
    assert.deepEqual(cliCollection.episodes.map((episode) => episode.arrows_branch),
      collection.episodes.map((episode) => episode.arrows_branch));

    // convert-collection does not take counterfactual rows.
    const convert = spawnSync(process.execPath, [experiment, "convert-collection", "--collection",
      path.join(rows, "iter0", "collection.json"), "--store", path.join(directory, "store"),
      "--manifest-out", path.join(directory, "manifest.json")], { cwd: ROOT, encoding: "utf8" });
    assert.notEqual(convert.status, 0);
    assert.match(convert.stderr, /holds counterfactual Arrows rows; convert-collection does not support them/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
