#!/usr/bin/env node
// Diagnostic-only driver for the v2 decision-cadence experiment. It evaluates
// and trains local shadow copies of a v2 parent under the learned delay and a
// fixed one-tick cadence. It never touches live v1, promotion reports or
// production campaign storage; every output goes under --work-dir/--out.

import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";

import { EDGER_FULL_GRID_ACTION_SPACE_VERSION, EDGER_V2_ACTION_SPACE_VERSION } from "../src/ai/v2/observation.js";
import { validateEdgerV2PolicyModel } from "../src/ai/v2/policy.js";
import { createRng } from "../src/sim/random.js";
import {
  buildDatasetManifest,
  createTrainingEpisode,
  deriveDecisionSequence,
  splitForEpisodeId,
  storeTrainingEpisode,
  writeDatasetManifest,
} from "./edger-corpus-core.mjs";
import {
  EDGER_V2_CADENCES,
  EDGER_V2_CADENCE_REWARD_VERSION,
  EDGER_V2_POLICY_DIAGNOSTICS_SCHEMA,
  SPELL_TRADE_SPELLS,
  assertSpellTradeWeight,
  deriveLabelledSeeds,
  encodeCadenceEpisode,
  lcgSeedPrefix,
  runEdgerV2CadenceMatch,
  spellTradeTerm,
} from "./edger-v2-cadence-core.mjs";
import { assertRewardVersion } from "./edger-reward-core.mjs";
import { EDGER_RETIRED_V1_MODEL } from "./edger-harness-opponents.mjs";
import {
  DEFAULT_STACK_PUNISHER_VARIANT,
  STACK_PUNISHER_SPELLS,
  STACK_PUNISH_MIX,
  parsePunishMargin,
  parsePunishVariant,
  punishMarginRecord,
  stackPunisherBase,
  stackPunisherId,
} from "./edger-stack-punisher.mjs";
import { parseMirrorOpponent } from "./edger-exploitability.mjs";
import { parseLanePressureOpponent } from "./edger-lane-pressure.mjs";
import { edgerV2EvaluationScheduleSeeds, edgerV2ReferenceMatchSeeds } from "./edger-v2-evaluation-core.mjs";
import {
  EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA,
  EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA_V1,
  EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA_V2,
  PLAYSTYLE_OPPORTUNITY_CARDS,
  PLAYSTYLE_SIDES,
  PLAYSTYLE_SPELLS,
  PLAYSTYLE_CHECKPOINT_TICKS,
  PLAYSTYLE_RESPONSE_CLASSES,
  PLAYSTYLE_RESPONSE_WINDOW_TICKS,
  emptyResponseCounts,
} from "./edger-playstyle-core.mjs";
import { TICK_RATE } from "../src/sim/config.js";
import { DEFAULT_DECK } from "../src/sim/cards.js";
import { CARD_STATS } from "../src/sim/stats.js";
import { EDGER_V2_BOARD_WIDTH, EDGER_V2_CARD_ACTIONS } from "../src/ai/v2/observation.js";
import { spawnNativePython } from "./python-runtime.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PYTHON_SCRIPT = path.join(ROOT, "scripts", "edger-v2-cadence-experiment.py");

export const CADENCE_SEED_LABELS = Object.freeze({
  development: "edger-cadence-dev-20260926",
  training: "edger-cadence-train-20260926",
  probe: "edger-cadence-probe-20260926",
});

function sha256File(filePath) {
  return createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const values = [];
      while (index + 1 < argv.length && !argv[index + 1].startsWith("--")) {
        values.push(argv[++index]);
      }
      args[key] = values.length === 0 ? true : values.length === 1 ? values[0] : values;
    } else {
      args._.push(arg);
    }
  }
  return args;
}

function required(args, key) {
  if (args[key] === undefined || args[key] === true) {
    throw new Error(`--${key} is required`);
  }
  return args[key];
}

function asList(value) {
  if (value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 1)}\n`);
}

// ---------------------------------------------------------------------------
// Seeds

export function frozenSuiteSeeds() {
  const excluded = new Set();
  for (const base of [20260718, 20260630, 1337]) {
    for (const seed of lcgSeedPrefix(base, 20_000)) {
      excluded.add(seed);
    }
  }
  for (const seed of [20260718, 20260719, 20260720, 606]) {
    excluded.add(seed);
  }
  for (let seed = 6201; seed <= 6305; seed += 1) {
    excluded.add(seed);
  }
  return excluded;
}

// Production league allocation (scripts/edger-league.mjs selectOpponent) with
// no historical or contender snapshots: champion below 0.4, heuristic in
// [0.4, 0.6), and both snapshot buckets fall back to the champion.
export function trainingOpponentSchedule({ pairs, seed = 20260927 }) {
  return trainingOpponentAllocations({ pairs, seed })
    .map((allocation) => (allocation >= 0.4 && allocation < 0.6 ? "edger_heuristic" : "edger"));
}

// The allocation draw u of every training pair: one draw per pair from the
// plan's schedule seed, exactly as trainingOpponentSchedule consumes them.
export function trainingOpponentAllocations({ pairs, seed = 20260927 }) {
  const rng = createRng(seed);
  return Array.from({ length: pairs }, () => rng());
}

// ---------------------------------------------------------------------------
// Snapshot league opponent mix (eighth comparison; opt-in, training only)
//
// Each pair keeps its allocation draw u. Live v1 below 0.4 and the heuristic
// in [0.4, 0.6) as in the plan; for u >= 0.6 the plan plays live v1, while
// the snapshot league plays one of the arm's own earlier actors: uniformly in
// [0.6, 0.8) and by PFSP in [0.8, 1), as scripts/edger-league.mjs allocates.
// An empty pool falls back to live v1, as production does.

export const SNAPSHOT_LEAGUE_SCHEMA = "edger_v2_snapshot_league_v1";
export const SNAPSHOT_LEAGUE_STRATUM = "edger";
export const SNAPSHOT_LEAGUE_MAX_SNAPSHOTS = 7;
// stack-punish (eleventh comparison): every plan pair plays its opponent
// wrapped as punish:<base> at the arm's --punish-margin (and, if given, its
// --punish-variant).
export const OPPONENT_MIXES = Object.freeze(["plan", "snapshot-league", STACK_PUNISH_MIX]);

export function snapshotLeagueBucket(allocation) {
  if (allocation < 0.4) {
    return "champion";
  }
  if (allocation < 0.6) {
    return "heuristic";
  }
  return allocation < 0.8 ? "historical_uniform" : "pfsp";
}

// The choice within a snapshot bucket: a uniform draw in [0, 1) from the first
// 48 bits of SHA-256("edger_v2_snapshot_league_v1|<schedule seed>|<absolute
// pair index>"). It is separate from the allocation stream, independent of
// iteration and pool, shared by both sides of the pair, and easy to re-derive
// in any language.
export function snapshotLeagueDraw({ scheduleSeed, pairIndex }) {
  const digest = createHash("sha256")
    .update(`${SNAPSHOT_LEAGUE_SCHEMA}|${scheduleSeed}|${pairIndex}`)
    .digest();
  return digest.readUIntBE(0, 6) / 2 ** 48;
}

// Iterations whose pre-update actor is captured: 0, every, 2·every, …
export function snapshotCaptureIterations({ iterations, every }) {
  if (!Number.isInteger(every) || every < 1) {
    throw new Error(`--snapshot-every must be a positive integer; got ${every}`);
  }
  const captures = [];
  for (let iteration = 0; iteration < iterations; iteration += every) {
    captures.push(iteration);
  }
  // A snapshot captured at k is first eligible at k + 1.
  const eligible = captures.filter((iteration) => iteration + 1 < iterations);
  if (eligible.length > SNAPSHOT_LEAGUE_MAX_SNAPSHOTS) {
    throw new Error(`${eligible.length} snapshots exceed the league's ${SNAPSHOT_LEAGUE_MAX_SNAPSHOTS} historical snapshots`);
  }
  return captures;
}

export function pfspWeight(score) {
  return (1 - score) ** 2 + 0.05;
}

// The learner's cumulative mean match point against each snapshot over the
// given (completed, earlier) collections, both sides and both buckets; 0.5
// before any game. Pool order is kept.
export function snapshotLeagueScores(pool, collections) {
  return pool.map((snapshot) => {
    const points = collections.flatMap((collection) => collection.episodes
      .filter((episode) => episode.opponent === snapshot.id)
      .map((episode) => {
        if (episode.opponent_model_sha256 !== snapshot.model_sha256) {
          throw new Error(`episode ${episode.episode_id} played ${snapshot.id} with a different actor`);
        }
        return episode.candidate_point;
      }));
    const score = points.length === 0 ? 0.5 : mean(points);
    return { ...snapshot, games: points.length, score, weight: pfspWeight(score) };
  });
}

function weightedPick(pool, draw) {
  const total = pool.reduce((sum, snapshot) => sum + snapshot.weight, 0);
  let roll = draw * total;
  for (const snapshot of pool) {
    roll -= snapshot.weight;
    if (roll <= 0) {
      return snapshot;
    }
  }
  return pool.at(-1);
}

// Every pair's opponent in one refresh. `pool` is the ordered eligible pool
// with frozen weights (snapshotLeagueScores); it is fixed for the refresh.
export function snapshotLeagueSelections({ plan, iteration, pairsPerIteration, pool }) {
  const scheduleSeed = plan.opponent_schedule_seed;
  if (!Number.isInteger(scheduleSeed)) {
    throw new Error("the snapshot league needs a seed plan with an opponent_schedule_seed");
  }
  const allocations = trainingOpponentAllocations({ pairs: plan.training.length, seed: scheduleSeed });
  const rederived = allocations.map((allocation) => (allocation >= 0.4 && allocation < 0.6 ? "edger_heuristic" : "edger"));
  if (JSON.stringify(rederived) !== JSON.stringify(plan.training_opponents)) {
    throw new Error("the plan's training_opponents do not re-derive from its opponent_schedule_seed");
  }
  const start = iteration * pairsPerIteration;
  if (start + pairsPerIteration > plan.training.length) {
    throw new Error(`seed plan has too few training pairs for iteration ${iteration}`);
  }
  return Array.from({ length: pairsPerIteration }, (_, offset) => {
    const pairIndex = start + offset;
    const allocation = allocations[pairIndex];
    const bucket = snapshotLeagueBucket(allocation);
    const selection = { pair_index: pairIndex, allocation, bucket };
    if (bucket === "champion" || bucket === "heuristic") {
      return { ...selection, opponent: plan.training_opponents[pairIndex] };
    }
    if (pool.length === 0) {
      return { ...selection, opponent: plan.training_opponents[pairIndex], fallback: true };
    }
    const draw = snapshotLeagueDraw({ scheduleSeed, pairIndex });
    const snapshot = bucket === "historical_uniform"
      ? pool[Math.floor(draw * pool.length)]
      : weightedPick(pool, draw);
    return {
      ...selection,
      draw,
      opponent: snapshot.id,
      snapshot_iteration: snapshot.capture_iteration,
      opponent_model_sha256: snapshot.model_sha256,
    };
  });
}

export function buildCadenceSeedPlan({ development = 200, probe = 8, training = 192 } = {}) {
  const frozen = frozenSuiteSeeds();
  const developmentSeeds = deriveLabelledSeeds({
    label: CADENCE_SEED_LABELS.development, count: development, exclude: frozen,
  });
  const probeExclude = new Set([...frozen, ...developmentSeeds]);
  const probeSeeds = deriveLabelledSeeds({
    label: CADENCE_SEED_LABELS.probe, count: probe, exclude: probeExclude,
  });
  const trainingExclude = new Set([...probeExclude, ...probeSeeds]);
  const trainingSeeds = deriveLabelledSeeds({
    label: CADENCE_SEED_LABELS.training, count: training, exclude: trainingExclude,
  });
  const all = [...developmentSeeds, ...probeSeeds, ...trainingSeeds];
  if (new Set(all).size !== all.length || all.some((seed) => frozen.has(seed))) {
    throw new Error("cadence seed sets are not disjoint from each other and the frozen suites");
  }
  return {
    schema_version: "edger_v2_cadence_seed_plan_v1",
    labels: CADENCE_SEED_LABELS,
    frozen_exclusion_count: frozen.size,
    development: developmentSeeds,
    probe: probeSeeds,
    training: trainingSeeds,
    training_opponents: trainingOpponentSchedule({ pairs: trainingSeeds.length }),
  };
}

export const CADENCE_REPLICATION_LABELS = Object.freeze({
  trainingPrefix: "edger-cadence-train-20260927",
  confirmation: "edger-cadence-confirm-20260927",
});

// Independent training replications of the cadence arms. Each replicate gets
// new training seeds (engine, sampler and opponent RNGs all derive from them)
// and its own opponent schedule, while development and probe seeds stay those
// of the base plan so every evaluation remains paired with earlier results.
// Confirmation seeds are reserved, never used for training or development.
export function buildReplicationSeedPlans(basePlan, { replicates = ["r1", "r2"], training = 192, confirmation = 200 } = {}) {
  const regenerated = buildCadenceSeedPlan({
    development: basePlan.development.length,
    probe: basePlan.probe.length,
    training: basePlan.training.length,
  });
  for (const key of ["development", "probe", "training", "training_opponents"]) {
    if (JSON.stringify(regenerated[key]) !== JSON.stringify(basePlan[key])) {
      throw new Error(`base seed plan ${key} does not match its labelled derivation`);
    }
  }
  const exclude = new Set([
    ...frozenSuiteSeeds(), ...basePlan.development, ...basePlan.probe, ...basePlan.training,
  ]);
  const confirmationSeeds = deriveLabelledSeeds({
    label: CADENCE_REPLICATION_LABELS.confirmation, count: confirmation, exclude,
  });
  confirmationSeeds.forEach((seed) => exclude.add(seed));
  const plans = {};
  replicates.forEach((replicate, index) => {
    const label = `${CADENCE_REPLICATION_LABELS.trainingPrefix}-${replicate}`;
    const seeds = deriveLabelledSeeds({ label, count: training, exclude });
    seeds.forEach((seed) => exclude.add(seed));
    const opponentScheduleSeed = 20260927 + 1000 * (index + 1);
    plans[replicate] = {
      schema_version: "edger_v2_cadence_seed_plan_v1",
      replicate,
      labels: { ...basePlan.labels, training: label },
      frozen_exclusion_count: basePlan.frozen_exclusion_count,
      development: basePlan.development,
      probe: basePlan.probe,
      training: seeds,
      opponent_schedule_seed: opponentScheduleSeed,
      training_opponents: trainingOpponentSchedule({ pairs: seeds.length, seed: opponentScheduleSeed }),
    };
  });
  return {
    schema_version: "edger_v2_cadence_replication_seed_plan_v1",
    labels: CADENCE_REPLICATION_LABELS,
    base_training_seeds: basePlan.training.length,
    confirmation: confirmationSeeds,
    confirmation_note: "reserved; not used for training, development or model selection in this experiment",
    replicates: plans,
  };
}

export const CANDIDATE_SELECTION_SEED_PLAN_SCHEMA = "edger_v2_candidate_selection_seed_plan_v1";
// The final evaluation of a candidate campaign: the full profile without
// anchors, and the live-v1 reference at the same seed (production driver).
export const CANDIDATE_FINAL_EVALUATION = Object.freeze({ profile: "full", anchors: 0, reference_games_per_opponent: 200 });

// The match seeds a candidate campaign's final evaluation plays: its full
// schedule and the live-v1 reference run at the same evaluator seed.
export function candidateFinalEvaluationSeeds(seed) {
  return {
    schedule: edgerV2EvaluationScheduleSeeds({
      seed, profileName: CANDIDATE_FINAL_EVALUATION.profile, anchorCount: CANDIDATE_FINAL_EVALUATION.anchors,
    }),
    reference: edgerV2ReferenceMatchSeeds({
      seed, gamesPerOpponent: CANDIDATE_FINAL_EVALUATION.reference_games_per_opponent,
    }),
  };
}

// Selection seeds of a candidate campaign (docs/EDGER_CANDIDATE_CAMPAIGN.md):
// one labelled set, disjoint from the frozen suites, from every seed set in
// the excluded plans (earlier training, development, probe and confirmation
// sets, and the campaign's own training plans), from every extra named list
// (for example archived evaluation seeds) and from the match seeds of the
// campaign's frozen final evaluation, so selection never plays an evaluator
// seed.
export function buildCandidateSelectionSeedPlan({
  label, count = 100, finalEvaluationSeed, excludePlans = [], extraExclusions = {},
}) {
  if (typeof label !== "string" || label.length === 0) {
    throw new Error("a selection seed plan needs a label");
  }
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`count must be a positive integer; got ${count}`);
  }
  if (!Number.isInteger(finalEvaluationSeed)) {
    throw new Error("a selection seed plan needs the campaign's final evaluation seed");
  }
  const frozen = frozenSuiteSeeds();
  const final = candidateFinalEvaluationSeeds(finalEvaluationSeed);
  const exclude = new Set([...frozen, ...final.schedule, ...final.reference]);
  let planSeeds = 0;
  for (const plan of excludePlans) {
    for (const seeds of Object.values(collectPlanSeedSets(plan))) {
      seeds.forEach((seed) => exclude.add(seed));
      planSeeds += seeds.length;
    }
  }
  const extra = {};
  for (const [name, seeds] of Object.entries(extraExclusions)) {
    if (!Array.isArray(seeds) || !seeds.every(Number.isInteger)) {
      throw new Error(`extra exclusion ${name} must be a list of integer seeds`);
    }
    seeds.forEach((seed) => exclude.add(seed));
    extra[name] = seeds.length;
  }
  return {
    schema_version: CANDIDATE_SELECTION_SEED_PLAN_SCHEMA,
    label,
    selection: deriveLabelledSeeds({ label, count, exclude }),
    final_evaluation: {
      seed: finalEvaluationSeed,
      ...CANDIDATE_FINAL_EVALUATION,
      schedule_match_seeds: final.schedule.length,
      reference_match_seeds: final.reference.length,
    },
    exclusions: {
      frozen_suite_seeds: frozen.size,
      excluded_plans: excludePlans.length,
      excluded_plan_seeds: planSeeds,
      extra,
      distinct_excluded_seeds: exclude.size,
    },
  };
}

export const EXPLOITABILITY_SEED_PLAN_SCHEMA = "edger_v2_exploitability_seed_plan_v1";
export const LANE_ROBUSTNESS_SEED_PLAN_SCHEMA = "edger_v2_lane_robustness_seed_plan_v1";

// Evaluation seed sets and the plan schema that carries each: development
// seeds live in base and per-run plans, reserved confirmation seeds only in
// the replication plan, and a candidate campaign's selection seeds in their
// own plan. The exploitability evaluation's fresh deals have theirs too, and
// so do each stage's deals of the lane-robustness comparison.
export const CADENCE_EVALUATION_SEED_SETS = Object.freeze({
  development: "edger_v2_cadence_seed_plan_v1",
  confirmation: "edger_v2_cadence_replication_seed_plan_v1",
  selection: CANDIDATE_SELECTION_SEED_PLAN_SCHEMA,
  exploitability: EXPLOITABILITY_SEED_PLAN_SCHEMA,
  lane_robustness: LANE_ROBUSTNESS_SEED_PLAN_SCHEMA,
});

// Every seed array in a plan, keyed by its path (nested replicate plans
// included). Opponent schedules are strings, not seeds.
export function collectPlanSeedSets(plan, prefix = "") {
  const sets = {};
  for (const [key, value] of Object.entries(plan ?? {})) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (Array.isArray(value)) {
      if (value.length > 0 && value.every(Number.isInteger)) {
        sets[name] = value;
      }
    } else if (value && typeof value === "object") {
      Object.assign(sets, collectPlanSeedSets(value, name));
    }
  }
  return sets;
}

// The evaluation set is always named, so passing the replication plan for
// development or a per-run plan for confirmation fails instead of silently
// replaying development seeds. The whole named set must be duplicate-free and
// disjoint from the frozen suites, every other seed set in the plan and every
// plan in `excludePlans` (e.g. the base plan whose training seeds made r0).
export function selectEvaluationSeeds(plan, { set, pairs, excludePlans = [] }) {
  const schema = CADENCE_EVALUATION_SEED_SETS[set];
  if (!schema) {
    throw new Error(`seed set must be one of ${Object.keys(CADENCE_EVALUATION_SEED_SETS).join(", ")}; got ${set}`);
  }
  if (plan?.schema_version !== schema) {
    throw new Error(`${set} seeds come from a ${schema} plan; got ${plan?.schema_version ?? "an unversioned plan"}`);
  }
  const available = plan[set];
  if (!Array.isArray(available) || available.length === 0) {
    throw new Error(`seed plan has no ${set} seed set`);
  }
  if (!Number.isInteger(pairs) || pairs < 1) {
    throw new Error(`pairs must be a positive integer; got ${pairs}`);
  }
  if (pairs > available.length) {
    throw new Error(`requested ${pairs} ${set} pairs but the plan holds ${available.length}`);
  }
  const chosen = new Set(available);
  if (chosen.size !== available.length || !available.every(Number.isInteger)) {
    throw new Error(`${set} seed set must hold distinct integer seeds`);
  }
  const frozen = frozenSuiteSeeds();
  const frozenSeed = available.find((seed) => frozen.has(seed));
  if (frozenSeed !== undefined) {
    throw new Error(`${set} seed ${frozenSeed} belongs to a frozen evaluation suite`);
  }
  const others = [
    ...Object.entries(collectPlanSeedSets(plan)).filter(([name]) => name !== set),
    ...excludePlans.flatMap((other, index) => Object.entries(collectPlanSeedSets(other))
      .map(([name, seeds]) => [`excluded plan ${index} ${name}`, seeds])),
  ];
  if (set === "selection") {
    // Re-derived from the plan's evaluator seed, never trusted from the file.
    const finalSeed = plan.final_evaluation?.seed;
    if (!Number.isInteger(finalSeed)) {
      throw new Error("a selection seed plan must name its final evaluation seed");
    }
    const final = candidateFinalEvaluationSeeds(finalSeed);
    others.push(
      [`the final evaluation schedule of seed ${finalSeed}`, final.schedule],
      [`the final evaluation reference of seed ${finalSeed}`, final.reference],
    );
  }
  for (const [name, seeds] of others) {
    const shared = seeds.find((seed) => chosen.has(seed));
    if (shared !== undefined) {
      throw new Error(`${set} seed ${shared} also appears in ${name}`);
    }
  }
  return available.slice(0, pairs);
}

// ---------------------------------------------------------------------------
// Worker pool with dynamic scheduling

export async function runCadenceSpecs(specs, { workers = Math.max(1, os.cpus().length - 1), onResult } = {}) {
  const queue = [...specs];
  const results = [];
  const poolSize = Math.min(workers, specs.length);
  await Promise.all(Array.from({ length: poolSize }, () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./edger-v2-cadence-worker.mjs", import.meta.url));
    const next = () => {
      const spec = queue.shift();
      if (!spec) {
        worker.postMessage({ type: "stop" });
        return;
      }
      worker.postMessage({ type: "run", spec });
    };
    worker.on("message", (message) => {
      if (!message.ok) {
        worker.terminate();
        reject(new Error(`cadence spec ${message.spec_id} failed: ${message.error}`));
        return;
      }
      results.push(message.result);
      onResult?.(message.result, results.length, specs.length);
      next();
    });
    worker.once("error", reject);
    worker.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`worker exited ${code}`))));
    next();
  })));
  return results.sort((left, right) => left.spec_id - right.spec_id);
}

function pairedSpecs({ seeds, kind, modelPath, cadence, opponentFor, extra = () => ({}) }) {
  const specs = [];
  seeds.forEach((seed, pairIndex) => {
    for (const candidateActor of ["blue", "red"]) {
      specs.push({
        spec_id: specs.length,
        match_index: specs.length,
        pair_id: `pair-${pairIndex}`,
        kind,
        seed,
        candidate_actor: candidateActor,
        model_path: path.resolve(modelPath),
        cadence,
        opponent: opponentFor(pairIndex),
        ...extra(pairIndex, candidateActor, specs.length),
      });
    }
  });
  return specs;
}

function progress(label) {
  let last = 0;
  return (_, done, total) => {
    const now = Date.now();
    if (done === total || now - last > 15_000) {
      last = now;
      console.error(`[${new Date().toISOString()}] ${label}: ${done}/${total}`);
    }
  };
}

// ---------------------------------------------------------------------------
// Statistics

export function wilsonInterval(successes, trials, z = 1.959963984540054) {
  if (trials === 0) {
    return [0, 1];
  }
  const p = successes / trials;
  const denominator = 1 + (z * z) / trials;
  const center = (p + (z * z) / (2 * trials)) / denominator;
  const half = (z * Math.sqrt((p * (1 - p)) / trials + (z * z) / (4 * trials * trials))) / denominator;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

export function pairScores(results) {
  const pairs = new Map();
  for (const result of results) {
    const list = pairs.get(result.pair_id) ?? [];
    list.push(result.candidate_point);
    pairs.set(result.pair_id, list);
  }
  return new Map([...pairs].map(([pairId, points]) => [
    pairId,
    points.reduce((sum, value) => sum + value, 0) / points.length,
  ]));
}

function percentile(sorted, fraction) {
  if (sorted.length === 0) {
    return null;
  }
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * fraction)))];
}

export function bootstrapMeanInterval(values, { seed = 20260926, resamples = 10_000 } = {}) {
  if (values.length === 0) {
    return { mean: null, lower: null, upper: null, n: 0 };
  }
  const rng = createRng(seed);
  const means = new Float64Array(resamples);
  for (let sample = 0; sample < resamples; sample += 1) {
    let total = 0;
    for (let index = 0; index < values.length; index += 1) {
      total += values[Math.floor(rng() * values.length)];
    }
    means[sample] = total / values.length;
  }
  const sorted = Array.from(means).sort((left, right) => left - right);
  return {
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
    lower: percentile(sorted, 0.025),
    upper: percentile(sorted, 0.975),
    n: values.length,
  };
}

function logChoose(n, k) {
  let total = 0;
  for (let index = 1; index <= k; index += 1) {
    total += Math.log(n - k + index) - Math.log(index);
  }
  return total;
}

export function exactSignTest(positive, negative) {
  const n = positive + negative;
  if (n === 0) {
    return 1;
  }
  const k = Math.min(positive, negative);
  let tail = 0;
  for (let index = 0; index <= k; index += 1) {
    tail += Math.exp(logChoose(n, index) - n * Math.LN2);
  }
  return Math.min(1, 2 * tail);
}

export function pairedContrast(treatment, control, options = {}) {
  const treated = pairScores(treatment);
  const baseline = pairScores(control);
  const differences = [];
  for (const [pairId, score] of treated) {
    if (!baseline.has(pairId)) {
      throw new Error(`pair ${pairId} missing from the control condition`);
    }
    differences.push(score - baseline.get(pairId));
  }
  if (differences.length !== baseline.size) {
    throw new Error("paired contrast requires identical seed pairs");
  }
  const positive = differences.filter((value) => value > 0).length;
  const negative = differences.filter((value) => value < 0).length;
  return {
    ...bootstrapMeanInterval(differences, options),
    pairs_better: positive,
    pairs_worse: negative,
    pairs_tied: differences.length - positive - negative,
    sign_test_p: exactSignTest(positive, negative),
  };
}

function mergeHistogram(target, source) {
  for (const [key, value] of Object.entries(source ?? {})) {
    target[key] = (target[key] ?? 0) + value;
  }
  return target;
}

function histogramQuantiles(histogram) {
  const entries = Object.entries(histogram).map(([key, count]) => [Number(key), count]).sort((a, b) => a[0] - b[0]);
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  const at = (fraction) => {
    if (total === 0) {
      return null;
    }
    const target = fraction * (total - 1);
    let cumulative = 0;
    for (const [value, count] of entries) {
      cumulative += count;
      if (cumulative - 1 >= target) {
        return value;
      }
    }
    return entries.at(-1)[0];
  };
  const mean = total === 0 ? null : entries.reduce((sum, [value, count]) => sum + value * count, 0) / total;
  return { count: total, mean, p05: at(0.05), p25: at(0.25), p50: at(0.5), p75: at(0.75), p95: at(0.95), max: entries.at(-1)?.[0] ?? null };
}

function mean(values) {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

// Pool the per-game policy diagnostics (definitions in edger-v2-cadence-core.mjs).
// Every decision of every game counts once; per-game means give the spread
// across games. Descriptive only: no threshold reads these values.
export function summarizePolicyDiagnostics(results) {
  if (results.some((result) => !result.stats?.policy_diagnostics)) {
    throw new Error("results have no policy diagnostics; re-evaluate the model with this code");
  }
  const perGame = results.map((result) => result.stats.policy_diagnostics);
  const total = (key) => perGame.reduce((sum, game) => sum + game[key], 0);
  const spread = (sumKey, countKey) => {
    const means = perGame
      .filter((game) => game[countKey] > 0)
      .map((game) => game[sumKey] / game[countKey])
      .sort((a, b) => a - b);
    return { games: means.length, p05: percentile(means, 0.05), p50: percentile(means, 0.5), p95: percentile(means, 0.95) };
  };
  const maximum = (head) => perGame.reduce((best, game) => {
    const value = game.max_abs_legal_logit[head];
    return value === null ? best : best === null ? value : Math.max(best, value);
  }, null);
  const decisions = total("decisions");
  const choice = total("choice_decisions");
  const delayDecisions = total("delay_entropy_decisions");
  const chosenDelay = histogramQuantiles(results.reduce(
    (histogram, result) => mergeHistogram(histogram, result.stats.chosen_delay_histogram),
    {},
  ));
  const heads = { card: maximum("card"), placement: maximum("placement"), delay: maximum("delay") };
  const present = Object.values(heads).filter((value) => value !== null);
  return {
    schema_version: EDGER_V2_POLICY_DIAGNOSTICS_SCHEMA,
    entropy_units: "nats",
    games: results.length,
    decisions,
    decisions_per_game: results.length === 0 ? null : decisions / results.length,
    choice_decisions: choice,
    forced_pass_decisions: decisions - choice,
    pass_fraction_of_decisions: decisions === 0 ? null : total("pass_decisions") / decisions,
    pass_fraction_of_choice_decisions: choice === 0 ? null : total("pass_choice_decisions") / choice,
    card_entropy_given_choice: choice === 0
      ? null
      : { mean: total("card_entropy_sum_given_choice") / choice, per_game_mean: spread("card_entropy_sum_given_choice", "choice_decisions") },
    delay_entropy: delayDecisions === 0
      ? null
      : { mean: total("delay_entropy_sum") / delayDecisions, per_game_mean: spread("delay_entropy_sum", "delay_entropy_decisions") },
    chosen_delay_ticks_mean: chosenDelay.mean,
    minimum_delay_fraction: decisions === 0 ? null : total("minimum_delay_decisions") / decisions,
    max_abs_legal_logit: { ...heads, any_head: present.length === 0 ? null : Math.max(...present) },
  };
}

function spreadOf(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return { mean: mean(sorted), p05: percentile(sorted, 0.05), p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95) };
}

function responseShares(counts) {
  return {
    threats: counts.threats,
    shares: Object.fromEntries(PLAYSTYLE_RESPONSE_CLASSES.map((kind) => [
      kind,
      counts.threats === 0 ? null : counts[kind] / counts.threats,
    ])),
  };
}

function addResponseCounts(target, source) {
  for (const key of ["threats", ...PLAYSTYLE_RESPONSE_CLASSES]) {
    target[key] += source[key];
  }
  return target;
}

const ratio = (numerator, denominator) => (denominator === 0 ? null : numerator / denominator);

function modalSummary(keys) {
  const counts = new Map();
  for (const key of keys) {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const [modal = null, modalCount = 0] = [...counts.entries()]
    .sort(([left, a], [right, b]) => b - a || left.localeCompare(right))[0] ?? [];
  return { distinct: counts.size, modal, modal_share: ratio(modalCount, keys.length) };
}

function entropyBits(keys) {
  const counts = new Map();
  for (const key of keys) {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.values()].reduce((total, count) => {
    const share = count / keys.length;
    return total - share * Math.log2(share);
  }, 0);
}

function playstyleSideSummary(perGame, side, samples, { v3 }) {
  const sum = (read) => perGame.reduce((total, game) => total + read(game.sides[side]), 0);
  return {
    hand_share: Object.fromEntries(DEFAULT_DECK.map((cardId) => [cardId, ratio(sum((s) => s.hand_samples[cardId]), samples)])),
    exposure: Object.fromEntries(PLAYSTYLE_SPELLS.map((spellId) => [spellId, {
      mean_best_value: ratio(sum((s) => s.exposure[spellId].value_sum), samples),
      mean_max_troops: ratio(sum((s) => s.exposure[spellId].max_troops_sum), samples),
      profitable_share: ratio(sum((s) => s.exposure[spellId].profitable_samples), samples),
      profitable_share_per_game: spreadOf(perGame.filter((game) => game.samples > 0)
        .map((game) => game.sides[side].exposure[spellId].profitable_samples / game.samples)),
    }])),
    opportunities: Object.fromEntries(PLAYSTYLE_OPPORTUNITY_CARDS.map((cardId) => {
      const total = (key) => sum((s) => s.opportunities[cardId][key] ?? 0);
      return [cardId, {
        opportunities: total("opportunities"),
        share_of_samples: ratio(total("opportunities"), samples),
        taken_share: ratio(total("taken"), total("opportunities")),
        censored: total("censored"),
        ...(cardId === "giant" ? {} : { lethal: total("lethal"), lethal_taken_share: ratio(total("lethal_taken"), total("lethal")) }),
      }];
    })),
    casts: Object.fromEntries(PLAYSTYLE_SPELLS.map((spellId) => {
      const total = (key) => sum((s) => s.casts[spellId][key]);
      const casts = total("casts");
      return [spellId, {
        casts,
        casts_per_game: ratio(casts, perGame.length),
        troops_hit_per_cast: ratio(total("troops_hit"), casts),
        troops_killed_per_cast: ratio(total("troops_killed"), casts),
        troop_value_per_cast: ratio(total("troop_value"), casts),
        tower_damage_per_cast: ratio(total("tower_damage"), casts),
        ...(v3
          ? {
              good_casts: total("good_casts"),
              good_casts_per_game: ratio(total("good_casts"), perGame.length),
              lethal_casts: total("lethal_casts"),
              lethal_casts_per_game: ratio(total("lethal_casts"), perGame.length),
            }
          : {}),
      }];
    })),
  };
}

// Candidate plays in the canonical frame; west is x < half the board width.
function playstyleDiversity(perGame) {
  const key = ([, cardId, x, y]) => `${cardId}@${x},${y}`;
  const allPlays = perGame.flatMap((game) => game.plays);
  const troopPlays = (plays) => plays.filter(([, cardId]) => CARD_STATS[cardId].type === "troop");
  const west = (plays) => plays.filter(([, , x]) => x < EDGER_V2_BOARD_WIDTH / 2).length;
  const gamesWithTroops = perGame.filter((game) => troopPlays(game.plays).length > 0);
  return {
    first_play: modalSummary(perGame.map((game) => (game.plays[0] ? key(game.plays[0]) : "none"))),
    first_three_cards: modalSummary(perGame.map((game) => game.plays.slice(0, 3).map(([, cardId]) => cardId).join(">") || "none")),
    first_three_plays: modalSummary(perGame.map((game) => game.plays.slice(0, 3).map(key).join(">") || "none")),
    placements: Object.fromEntries(DEFAULT_DECK.map((cardId) => {
      const tiles = allPlays.filter(([, played]) => played === cardId).map(([, , x, y]) => `${x},${y}`);
      const modal = modalSummary(tiles);
      return [cardId, {
        plays: tiles.length,
        distinct_tiles: modal.distinct,
        entropy_bits: tiles.length === 0 ? null : entropyBits(tiles),
        modal_tile_share: modal.modal_share,
      }];
    })),
    troop_lanes: {
      west_share: ratio(west(troopPlays(allPlays)), troopPlays(allPlays).length),
      first_troop_play_west_share: ratio(gamesWithTroops.filter((game) => west(troopPlays(game.plays).slice(0, 1)) === 1).length, gamesWithTroops.length),
      west_share_per_game: spreadOf(gamesWithTroops.map((game) => west(troopPlays(game.plays)) / troopPlays(game.plays).length)),
    },
  };
}

function playstyleV2Summary(perGame, { v3 }) {
  const samples = perGame.reduce((total, game) => total + game.samples, 0);
  return {
    samples,
    sides: Object.fromEntries(PLAYSTYLE_SIDES.map((side) => [side, playstyleSideSummary(perGame, side, samples, { v3 })])),
    diversity: playstyleDiversity(perGame),
  };
}

// Pool the per-game playstyle diagnostics (definitions in
// edger-playstyle-core.mjs). Counts are pooled over every game; per-game
// values give the spread across games. Descriptive only: no threshold reads
// these values.
export function summarizePlaystyleDiagnostics(results) {
  if (results.some((result) => !result.stats?.playstyle_diagnostics)) {
    throw new Error("results have no playstyle diagnostics; re-evaluate the model with this code");
  }
  const perGame = results.map((result) => result.stats.playstyle_diagnostics);
  const minutes = results.reduce((total, result) => total + result.tick, 0) / (60 * TICK_RATE);
  const wasted = perGame.map((game) => game.wasted_elixir);
  const totalWasted = wasted.reduce((total, value) => total + value, 0);

  const responses = { ...emptyResponseCounts(), censored: 0, counter_delay_ticks_sum: 0 };
  const inHand = emptyResponseCounts();
  const byCard = {};
  for (const game of perGame) {
    const counts = game.counter_responses;
    addResponseCounts(responses, counts);
    responses.censored += counts.censored;
    responses.counter_delay_ticks_sum += counts.counter_delay_ticks_sum;
    addResponseCounts(inHand, counts.strong_counter_in_hand);
    for (const [card, cardCounts] of Object.entries(counts.by_threat_card)) {
      byCard[card] ??= emptyResponseCounts();
      addResponseCounts(byCard[card], cardCounts);
    }
  }
  const counterResponses = responses.strong + responses.partial;

  // Games of one schema only: v2 and v3 add fields, so a mixture would pool
  // fields some games do not have.
  const versions = [...new Set(perGame.map((game) => game.schema_version ?? EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA_V1))];
  if (versions.length > 1) {
    throw new Error(`results mix playstyle diagnostics ${versions.join(" and ")}; re-evaluate every result with this code`);
  }
  const version = versions[0] ?? EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA;
  const v3 = version === EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA;
  const isV2 = v3 || version === EDGER_V2_PLAYSTYLE_DIAGNOSTICS_SCHEMA_V2;

  const giant = {
    plays: 0, into_affordable_strong_answer: 0, into_affordable_answer: 0, opponent_counter_credit_sum: 0,
    ...(v3 ? { tower_damage: 0 } : {}),
  };
  for (const game of perGame) {
    for (const key of Object.keys(giant)) {
      giant[key] += game.giant_plays[key];
    }
  }

  const checkpoints = Object.fromEntries(Object.entries(PLAYSTYLE_CHECKPOINT_TICKS).map(([label, tick]) => {
    const reached = perGame.map((game) => game.checkpoints[label]).filter((parts) => parts !== null);
    return [label, {
      tick,
      games: reached.length,
      terms: reached.length === 0
        ? null
        : Object.fromEntries(["v1", "material", "threat", "readiness", "support", "position"].map((term) => [
            term,
            spreadOf(reached.map((parts) => parts[term])),
          ])),
    }];
  }));

  return {
    schema_version: version,
    games: results.length,
    ...(isV2 ? playstyleV2Summary(perGame, { v3 }) : { samples: null, sides: null, diversity: null }),
    wasted_elixir: {
      per_game: results.length === 0 ? null : spreadOf(wasted),
      per_minute: minutes === 0 ? null : totalWasted / minutes,
    },
    counter_responses: {
      window_ticks: PLAYSTYLE_RESPONSE_WINDOW_TICKS,
      ...responseShares(responses),
      censored: responses.censored,
      counter_response_delay_ticks_mean: counterResponses === 0 ? null : responses.counter_delay_ticks_sum / counterResponses,
      given_strong_counter_in_hand: responseShares(inHand),
      by_threat_card: Object.fromEntries(Object.keys(byCard).sort().map((card) => [card, responseShares(byCard[card])])),
    },
    giant_plays: {
      plays: giant.plays,
      plays_per_game: results.length === 0 ? null : giant.plays / results.length,
      into_affordable_strong_answer_fraction: giant.plays === 0 ? null : giant.into_affordable_strong_answer / giant.plays,
      into_affordable_answer_fraction: giant.plays === 0 ? null : giant.into_affordable_answer / giant.plays,
      opponent_counter_credit_mean: giant.plays === 0 ? null : giant.opponent_counter_credit_sum / giant.plays,
      ...(v3
        ? { tower_damage: giant.tower_damage, tower_damage_per_play: giant.plays === 0 ? null : giant.tower_damage / giant.plays }
        : {}),
    },
    checkpoints,
  };
}

export function summarizeCondition(results, { bootstrapSeed = 20260926 } = {}) {
  const games = results.length;
  const wins = results.filter((result) => result.candidate_point === 1).length;
  const draws = results.filter((result) => result.candidate_point === 0.5).length;
  const score = mean(results.map((result) => result.candidate_point));
  const pairInterval = bootstrapMeanInterval([...pairScores(results).values()], { seed: bootstrapSeed });
  const sum = (key) => results.reduce((total, result) => total + result.stats[key], 0);
  const decisions = sum("decisions");
  const histograms = { chosen: {}, chosenAfterPlay: {}, realized: {}, deployment: {} };
  for (const result of results) {
    mergeHistogram(histograms.chosen, result.stats.chosen_delay_histogram);
    mergeHistogram(histograms.chosenAfterPlay, result.stats.chosen_delay_after_play_histogram);
    mergeHistogram(histograms.realized, result.stats.realized_interval_histogram);
    mergeHistogram(histograms.deployment, result.stats.deployment_interval_histogram);
  }
  const ticks = results.map((result) => result.tick).sort((a, b) => a - b);
  const byReason = {};
  for (const result of results) {
    byReason[result.reason] = (byReason[result.reason] ?? 0) + 1;
  }
  const deploymentsByCard = {};
  for (const result of results) {
    mergeHistogram(deploymentsByCard, result.stats.deployments_by_card);
  }
  return {
    games,
    paired_seeds: pairScores(results).size,
    wins,
    draws,
    losses: games - wins - draws,
    score,
    score_wilson_95: wilsonInterval(score * games, games),
    score_paired_bootstrap_95: [pairInterval.lower, pairInterval.upper],
    match_ticks: { mean: mean(ticks), p50: percentile(ticks, 0.5), p05: percentile(ticks, 0.05), p95: percentile(ticks, 0.95) },
    end_reasons: byReason,
    decisions_per_game: decisions / games,
    pass_fraction_of_decisions: sum("pass_decisions") / Math.max(1, decisions),
    play_attempts_per_game: sum("play_attempts") / games,
    successful_deployments_per_game: sum("successful_deployments") / games,
    rejected_attempts: sum("play_attempts") - sum("successful_deployments"),
    illegal_attempts: sum("illegal_attempts"),
    opponent_deployments_per_game: sum("opponent_deployments") / games,
    first_deployment_tick_mean: mean(results.map((result) => result.stats.first_deployment_tick).filter((value) => value !== null)),
    full_elixir_ticks_per_game: sum("full_elixir_ticks") / games,
    full_elixir_fraction_of_ticks: sum("full_elixir_ticks") / Math.max(1, results.reduce((total, result) => total + result.tick, 0)),
    chosen_delay_ticks: histogramQuantiles(histograms.chosen),
    chosen_delay_after_play_ticks: histogramQuantiles(histograms.chosenAfterPlay),
    realized_decision_interval_ticks: histogramQuantiles(histograms.realized),
    deployment_interval_ticks: histogramQuantiles(histograms.deployment),
    chosen_delay_histogram: histograms.chosen,
    deployments_by_card: deploymentsByCard,
    inference_ms_per_game: sum("inference_ms") / games,
    inference_ms_per_decision: sum("inference_ms") / Math.max(1, decisions),
    wall_seconds_per_game: mean(results.map((result) => result.wall_seconds)),
    wall_seconds_total: results.reduce((total, result) => total + result.wall_seconds, 0),
    policy_diagnostics: summarizePolicyDiagnostics(results),
    playstyle_diagnostics: summarizePlaystyleDiagnostics(results),
    ...(results.some((result) => result.stats.punisher) ? { punisher: summarizeStackPunisher(results) } : {}),
  };
}

// The stack punisher's own casts, pooled (eleventh comparison). Every result
// must come from a punisher with the same margin and variant. One base gives
// `base`; a training collection, which mixes the plan's opponents, gives the
// pooled totals with `bases` and the same summary for each base in `by_base`.
export function summarizeStackPunisher(results) {
  const records = results.map((result) => result.stats.punisher);
  if (records.some((record) => !record)) {
    throw new Error("a stack punisher summary needs every game against a punisher");
  }
  const keys = new Set(records.map((record) => JSON.stringify([record.punish_margin, record.variant ?? null])));
  if (keys.size !== 1) {
    throw new Error("a stack punisher summary pools one margin and variant");
  }
  const bases = [...new Set(records.map((record) => record.base))].sort();
  const games = records.length;
  const total = (pick) => records.reduce((sum, record) => sum + pick(record), 0);
  const ratio = (numerator, denominator) => (denominator === 0 ? null : numerator / denominator);
  const variant = records[0].variant ?? null;
  return {
    ...(bases.length === 1
      ? { base: bases[0] }
      : {
          bases,
          by_base: Object.fromEntries(bases.map((base) =>
            [base, summarizeStackPunisher(results.filter((result) => result.stats.punisher.base === base))])),
        }),
    punish_margin: records[0].punish_margin,
    ...(variant === null ? {} : { variant }),
    games,
    decisions_per_game: total((record) => record.decisions) / games,
    illegal_attempts: total((record) => record.illegal_attempts),
    spells: Object.fromEntries(STACK_PUNISHER_SPELLS.map((spellId) => {
      const casts = total((record) => record.casts[spellId].casts);
      const landed = total((record) => record.impacts[spellId].casts);
      return [spellId, {
        casts,
        casts_per_game: casts / games,
        value_at_decision_per_cast: ratio(total((record) => record.casts[spellId].value_at_decision), casts),
        landed_casts: landed,
        troops_hit_per_landed_cast: ratio(total((record) => record.impacts[spellId].troops_hit), landed),
        troops_killed_per_landed_cast: ratio(total((record) => record.impacts[spellId].troops_killed), landed),
        troop_value_per_landed_cast: ratio(total((record) => record.impacts[spellId].troop_value), landed),
        tower_damage_per_landed_cast: ratio(total((record) => record.impacts[spellId].tower_damage), landed),
        ...(variant === null
          ? {}
          : { forecast_exact_landed_casts: total((record) => record.impacts[spellId].forecast_exact) }),
      }];
    })),
  };
}

// ---------------------------------------------------------------------------
// Commands

async function commandSeeds(args) {
  const plan = buildCadenceSeedPlan({
    development: Number(args.development ?? 200),
    probe: Number(args.probe ?? 8),
    training: Number(args.training ?? 192),
  });
  writeJson(required(args, "out"), plan);
  console.log(JSON.stringify({ out: path.resolve(args.out), sha256: sha256File(args.out) }));
}

async function commandReplicateSeeds(args) {
  const basePath = required(args, "base");
  const outDir = path.resolve(required(args, "out-dir"));
  const replication = buildReplicationSeedPlans(JSON.parse(fs.readFileSync(basePath, "utf8")), {
    replicates: asList(args.replicates ?? ["r1", "r2"]),
    training: Number(args.training ?? 192),
    confirmation: Number(args.confirmation ?? 200),
  });
  const files = {};
  for (const [replicate, plan] of Object.entries(replication.replicates)) {
    const file = path.join(outDir, `seed-plan-${replicate}.json`);
    writeJson(file, plan);
    files[replicate] = { path: file, sha256: sha256File(file) };
  }
  const master = path.join(outDir, "replication-seed-plan.json");
  writeJson(master, { ...replication, base_plan_sha256: sha256File(basePath), replicate_files: files });
  console.log(JSON.stringify({ master, sha256: sha256File(master), replicate_files: files }));
}

async function commandSelectionSeeds(args) {
  const excludeFiles = asList(args["exclude-seed-plans"]).map((file) => path.resolve(file));
  const extraFiles = asList(args["exclude-seed-lists"]).map((file) => path.resolve(file));
  const extraExclusions = {};
  for (const file of extraFiles) {
    for (const [name, seeds] of Object.entries(JSON.parse(fs.readFileSync(file, "utf8")))) {
      const key = `${path.basename(file)}:${name}`;
      if (extraExclusions[key]) {
        throw new Error(`extra exclusion ${key} is given twice`);
      }
      extraExclusions[key] = seeds;
    }
  }
  const plan = buildCandidateSelectionSeedPlan({
    label: String(required(args, "label")),
    count: Number(args.count ?? 100),
    finalEvaluationSeed: Number(required(args, "final-evaluation-seed")),
    excludePlans: excludeFiles.map((file) => JSON.parse(fs.readFileSync(file, "utf8"))),
    extraExclusions,
  });
  const out = required(args, "out");
  if (fs.existsSync(out)) {
    throw new Error(`selection seed plan already exists: ${out}`);
  }
  writeJson(out, {
    ...plan,
    exclusion_files: {
      seed_plans: excludeFiles.map((file) => ({ path: file, sha256: sha256File(file) })),
      seed_lists: extraFiles.map((file) => ({ path: file, sha256: sha256File(file) })),
    },
  });
  console.log(JSON.stringify({ out: path.resolve(out), sha256: sha256File(out), selection: plan.selection.length }));
}

// The recorded margin of an evaluation against a punish:<base> opponent, or
// null for any other opponent; a margin without a punisher is refused.
export function evaluationPunishMargin({ opponent, opponentModelPath = null, margin }) {
  const base = opponentModelPath ? null : stackPunisherBase(opponent);
  if (base === null) {
    if (margin !== undefined) {
      throw new Error("--punish-margin needs --opponent punish:<base>");
    }
    return null;
  }
  if (margin === undefined || margin === true) {
    throw new Error(`--opponent ${opponent} needs --punish-margin`);
  }
  return punishMarginRecord(parsePunishMargin(margin));
}

// The variant of an evaluation against a punish:<base> opponent: null for the
// December 8 punisher (the default, recorded by omission) or for any other
// opponent, else the variant; a variant without a punisher is refused.
export function evaluationPunishVariant({ punishMargin, variant }) {
  if (variant === undefined) {
    return null;
  }
  if (punishMargin === null) {
    throw new Error("--punish-variant needs --opponent punish:<base>");
  }
  if (variant === true) {
    throw new Error("--punish-variant needs a value");
  }
  const parsed = parsePunishVariant(variant);
  return parsed === DEFAULT_STACK_PUNISHER_VARIANT ? null : parsed;
}

async function commandEvaluate(args) {
  const seedsFile = required(args, "seeds");
  const plan = JSON.parse(fs.readFileSync(seedsFile, "utf8"));
  const pairs = Number(required(args, "pairs"));
  const seedSet = required(args, "seed-set");
  const excludeFiles = asList(args["exclude-seed-plans"]);
  const seeds = selectEvaluationSeeds(plan, {
    set: seedSet,
    pairs,
    excludePlans: excludeFiles.map((file) => JSON.parse(fs.readFileSync(file, "utf8"))),
  });
  const cadence = required(args, "cadence");
  const modelPath = required(args, "model");
  // Head-to-head: a v2 model file as the opponent, played deterministically
  // as the league worker plays models; --opponent is then only its label.
  const opponentModelPath = args["opponent-model"] ? path.resolve(required(args, "opponent-model")) : null;
  const opponentModelSha256 = opponentModelPath ? sha256File(opponentModelPath) : null;
  const opponent = opponentModelPath
    ? String(args.opponent ?? `model:${opponentModelSha256.slice(0, 16)}`)
    : required(args, "opponent");
  // Eleventh comparison: a punish:<base> opponent and its margin.
  const punishMargin = evaluationPunishMargin({ opponent, opponentModelPath, margin: args["punish-margin"] });
  const punishVariant = evaluationPunishVariant({ punishMargin, variant: args["punish-variant"] });
  // Exploitability evaluation: a mirror:<base> opponent (an unknown base is
  // refused here) and the read-only opponent log.
  const mirrorOpponent = opponentModelPath ? null : parseMirrorOpponent(opponent);
  const opponentLog = args["opponent-log"] === true;
  // Sixteenth comparison: a lane-pressure opponent (another base is refused
  // here), its log, and play sampled as in training.
  const lanePressure = opponentModelPath ? null : parseLanePressureOpponent(opponent);
  const lanePressureLog = args["lane-pressure-log"] === true;
  const sampled = args.sampled === true;
  const specs = pairedSpecs({
    seeds,
    kind: "evaluate",
    modelPath,
    cadence,
    opponentFor: () => opponent,
    extra: () => ({
      ...(opponentLog ? { opponent_log: true } : {}),
      ...(lanePressureLog ? { lane_pressure_log: true } : {}),
      ...(sampled ? { sampled: true } : {}),
      ...(opponentModelPath
        ? { opponent_model_path: opponentModelPath, opponent_model_sha256: opponentModelSha256 }
        : punishMargin === null
          ? {}
          : { punish_margin: punishMargin, ...(punishVariant === null ? {} : { punish_variant: punishVariant }) }),
    }),
  });
  const started = Date.now();
  const results = await runCadenceSpecs(specs, {
    workers: Number(args.workers ?? 7),
    onResult: progress(`${args.label ?? "evaluate"} ${cadence} vs ${opponent}`),
  });
  // Repeating a spec must reproduce its action stream: choices are
  // deterministic, or sampled from a stream seeded by the match.
  const repeats = await runCadenceSpecs(specs.slice(0, 2), { workers: 2 });
  const repeatFailures = repeats.filter((repeat) =>
    repeat.action_stream_hash !== results[repeat.spec_id].action_stream_hash ||
    repeat.final_state_hash !== results[repeat.spec_id].final_state_hash);
  if (repeatFailures.length > 0 || results.some((result) =>
    result.stats.illegal_attempts > 0 || (result.stats.opponent_illegal_attempts ?? 0) > 0 ||
    (result.stats.punisher?.illegal_attempts ?? 0) > 0 ||
    (result.stats.mirror_opponent?.illegal_attempts ?? 0) > 0 ||
    (result.stats.lane_pressure_opponent?.illegal_attempts ?? 0) > 0)) {
    throw new Error("cadence evaluation failed its repeatability or legality check");
  }
  writeJson(required(args, "out"), {
    schema_version: "edger_v2_cadence_evaluation_v1",
    label: args.label ?? null,
    model: path.resolve(modelPath),
    model_sha256: sha256File(modelPath),
    cadence,
    opponent,
    ...(opponentModelPath ? { opponent_model: opponentModelPath, opponent_model_sha256: opponentModelSha256 } : {}),
    ...(punishMargin === null ? {} : { punish_margin: punishMargin }),
    ...(punishVariant === null ? {} : { punish_variant: punishVariant }),
    ...(mirrorOpponent === null ? {} : { mirror_opponent: mirrorOpponent }),
    ...(opponentLog ? { opponent_log: true } : {}),
    ...(lanePressure === null ? {} : { lane_pressure_opponent: lanePressure }),
    ...(lanePressureLog ? { lane_pressure_log: true } : {}),
    ...(sampled ? { sampled: true, sampling_temperature: 1 } : {}),
    seeds_file_sha256: sha256File(seedsFile),
    seed_selection: {
      set: seedSet,
      plan_schema_version: plan.schema_version,
      excluded_seed_plans: excludeFiles.map((file) => ({ path: path.resolve(file), sha256: sha256File(file) })),
      seeds,
    },
    pairs,
    deterministic_choices: !sampled,
    repeat_checked_specs: repeats.length,
    wall_seconds: (Date.now() - started) / 1000,
    summary: summarizeCondition(results),
    results,
  });
}

// ---------------------------------------------------------------------------
// Fireball capture-value branches (tactical review, ninth comparison, Stage 1)
//
// Replays a model's own deterministic learned-cadence evaluation games. Each
// unforced game must reproduce its recorded action-stream and final-state
// hashes and point; then, per opportunity class, the first decision of that
// class that did not already capture is replaced by a forced capturing
// Fireball (decideForcedFireballCapture) and the game is replayed from the
// start. Evaluation only: no learner, no promotion use.
export const FIREBALL_BRANCH_SCHEMA = "edger_v2_fireball_branch_v1";

export function fireballBranchSpecs({ evaluations, modelPath, kind = "fireball-branch", extra = {} }) {
  const specs = [];
  for (const evaluation of evaluations) {
    for (const result of [...evaluation.results].sort((left, right) => left.spec_id - right.spec_id)) {
      specs.push({
        spec_id: specs.length,
        match_index: specs.length,
        pair_id: `${evaluation.opponent}-${result.pair_id}`,
        kind,
        seed: result.seed,
        candidate_actor: result.candidate_actor,
        model_path: path.resolve(modelPath),
        cadence: evaluation.cadence,
        opponent: result.opponent,
        expected_action_stream_hash: result.action_stream_hash,
        expected_final_state_hash: result.final_state_hash,
        expected_candidate_point: result.candidate_point,
        ...extra,
      });
    }
  }
  return specs;
}

export function summarizeFireballBranches(games) {
  const classes = {};
  for (const category of ["lethal", "cluster"]) {
    const records = games.map((game) => game.classes[category]).filter((record) => record?.opportunity);
    const branched = records.filter((record) => record.branched);
    const deltas = branched.map((record) => record.forced.delta);
    const landed = branched.filter((record) => record.forced.cast.landed);
    classes[category] = {
      games: games.length,
      games_with_opportunity: records.length,
      own_captures: records.length - branched.length,
      branched: branched.length,
      casts_played: branched.filter((record) => record.forced.cast.cast_played).length,
      impacts: branched.filter((record) => record.forced.cast.impact !== null).length,
      landed: landed.length,
      delta_sum: deltas.reduce((sum, value) => sum + value, 0),
      delta_mean_given_branch: deltas.length ? deltas.reduce((sum, value) => sum + value, 0) / deltas.length : null,
      // Every game counts; games without a branch of this class add 0.
      delta_mean_full_suite: games.length ? deltas.reduce((sum, value) => sum + value, 0) / games.length : null,
      replaced_own_cards: branched.reduce((counts, record) => {
        counts[record.first.own_card] = (counts[record.first.own_card] ?? 0) + 1;
        return counts;
      }, {}),
    };
  }
  return classes;
}

async function commandFireballBranch(args) {
  const modelPath = path.resolve(required(args, "model"));
  const modelSha256 = sha256File(modelPath);
  const files = asList(required(args, "evaluations")).map((file) => path.resolve(file));
  const evaluations = files.map((file) => JSON.parse(fs.readFileSync(file, "utf8")));
  evaluations.forEach((evaluation, index) => {
    if (evaluation.schema_version !== "edger_v2_cadence_evaluation_v1" || evaluation.model_sha256 !== modelSha256 ||
        evaluation.cadence !== EDGER_V2_CADENCES.LEARNED || evaluation.deterministic_choices !== true ||
        evaluation.opponent_model) {
      throw new Error(`${files[index]} is not a deterministic learned-cadence bot evaluation of this model`);
    }
  });
  const specs = fireballBranchSpecs({ evaluations, modelPath });
  const started = Date.now();
  const games = await runCadenceSpecs(specs, {
    workers: Number(args.workers ?? 7),
    onResult: progress(`${args.label ?? "fireball-branch"}`),
  });
  const identityFailures = games.filter((game) => !game.identity).map((game) => game.spec_id);
  const report = {
    schema_version: FIREBALL_BRANCH_SCHEMA,
    label: args.label ?? null,
    model: modelPath,
    model_sha256: modelSha256,
    evaluations: files.map((file, index) => ({
      path: file, sha256: sha256File(file), opponent: evaluations[index].opponent, games: evaluations[index].results.length,
    })),
    identity: { games: games.length, reproduced: games.length - identityFailures.length, failures: identityFailures },
    wall_seconds: (Date.now() - started) / 1000,
    classes: identityFailures.length === 0 ? summarizeFireballBranches(games) : null,
    games,
  };
  writeJson(required(args, "out"), report);
  if (identityFailures.length > 0) {
    throw new Error(`${identityFailures.length} unforced games did not reproduce their recorded hashes`);
  }
}

// Arrows trade-value branches (thirteenth comparison,
// docs/EDGER_ARROWS_BRANCH_EVALUATION.md). The same replay as
// fireball-branch: each unforced game must reproduce its recorded hashes and
// point; then the first decision where the model's own Arrows tile is
// forecast at 4 elixir or more, unless the model cast Arrows there itself,
// is replaced by Arrows at that tile with the model's own delay, and the game
// is replayed from the start. --own-only logs the opportunities without any
// forced game. Evaluation only: no learner, no promotion use.
export const ARROWS_BRANCH_SCHEMA = "edger_v2_arrows_branch_v1";

function meanOrNull(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

export function summarizeArrowsBranches(games) {
  const opportunities = games.filter((game) => game.opportunity !== null);
  const branched = games.filter((game) => game.branched);
  const deltas = branched.map((game) => game.forced.delta);
  const replaced = (filter) => branched.filter((game) => filter(game.opportunity.own_card));
  return {
    games: games.length,
    games_with_opportunity: opportunities.length,
    own_casts: opportunities.filter((game) => game.opportunity.own_cast).length,
    branched: branched.length,
    resolved: branched.filter((game) => game.forced.cast.resolved).length,
    good: branched.filter((game) => game.forced.cast.good).length,
    illegal_attempts: games.reduce((sum, game) =>
      sum + game.own.illegal_attempts + (game.forced?.illegal_attempts ?? 0), 0),
    delta_sum: deltas.reduce((sum, value) => sum + value, 0),
    delta_mean_given_branch: meanOrNull(deltas),
    // Every game counts; games without a branch add 0.
    delta_mean_full_suite: games.length ? deltas.reduce((sum, value) => sum + value, 0) / games.length : null,
    delta_mean_replaced_pass: meanOrNull(replaced((card) => card === "PASS").map((game) => game.forced.delta)),
    delta_mean_replaced_troop: meanOrNull(replaced((card) => card !== "PASS").map((game) => game.forced.delta)),
    replaced_own_cards: branched.reduce((counts, game) => {
      counts[game.opportunity.own_card] = (counts[game.opportunity.own_card] ?? 0) + 1;
      return counts;
    }, {}),
  };
}

// The empty-tile Arrows placebo (fourteenth comparison, Stage 1,
// docs/EDGER_ARROWS_TRAINING_COMPARISON.md): `arrows-branch --placebo
// --branch-report <the thirteenth comparison's report for this model>`.
// Every own game and every recorded cast game must reproduce; each branch
// then gets one placebo game. trade = cast − placebo, placebo_effect =
// placebo − own, and their sum must equal the recorded Δ.
export const ARROWS_PLACEBO_SCHEMA = "edger_v2_arrows_placebo_v1";

export function arrowsPlaceboSpecs({ evaluations, evaluationFiles, modelPath, modelSha256, report }) {
  if (report.schema_version !== ARROWS_BRANCH_SCHEMA || report.own_only !== false || report.summary === null ||
      report.identity?.failures?.length !== 0) {
    throw new Error("the branch report is not a complete thirteenth-comparison branch report");
  }
  if (report.model_sha256 !== modelSha256) {
    throw new Error("the branch report is for another model");
  }
  if (report.evaluations.length !== evaluationFiles.length ||
      report.evaluations.some((entry, index) => entry.sha256 !== sha256File(evaluationFiles[index]))) {
    throw new Error("the branch report was made from other evaluations");
  }
  const specs = fireballBranchSpecs({ evaluations, modelPath, kind: "arrows-placebo" });
  if (report.games.length !== specs.length) {
    throw new Error(`the branch report has ${report.games.length} games, the evaluations ${specs.length}`);
  }
  return specs.map((spec, index) => {
    const game = report.games[index];
    if (game.spec_id !== spec.spec_id || game.seed !== spec.seed || game.candidate_actor !== spec.candidate_actor ||
        game.opponent !== spec.opponent || game.pair_id !== spec.pair_id) {
      throw new Error(`branch report game ${index} does not match evaluation game ${spec.spec_id}`);
    }
    return {
      ...spec,
      recorded: {
        opportunity: game.opportunity,
        branched: game.branched,
        delta: game.branched ? game.forced.delta : null,
        cast: game.branched
          ? {
              action_stream_hash: game.forced.action_stream_hash,
              final_state_hash: game.forced.final_state_hash,
              candidate_point: game.forced.candidate_point,
              delay_ticks: game.forced.cast.delay_ticks,
            }
          : null,
      },
    };
  });
}

export function summarizeArrowsPlacebos(games) {
  const branched = games.filter((game) => game.branched);
  const sum = (values) => values.reduce((total, value) => total + value, 0);
  const replaced = (filter) => branched.filter((game) => filter(game.opportunity.own_card));
  return {
    games: games.length,
    games_with_opportunity: games.filter((game) => game.opportunity !== null).length,
    own_casts: games.filter((game) => game.opportunity?.own_cast === true).length,
    branched: branched.length,
    placebo_resolved: branched.filter((game) => game.placebo.cast.resolved).length,
    placebo_hits: branched.filter((game) => game.placebo.cast.hit).length,
    illegal_attempts: sum(games.map((game) =>
      game.own.illegal_attempts + (game.cast?.illegal_attempts ?? 0) + (game.placebo?.illegal_attempts ?? 0))),
    trade_sum: sum(branched.map((game) => game.trade)),
    trade_mean: meanOrNull(branched.map((game) => game.trade)),
    placebo_effect_mean: meanOrNull(branched.map((game) => game.placebo_effect)),
    delta_mean: meanOrNull(branched.map((game) => game.delta)),
    trade_mean_replaced_pass: meanOrNull(replaced((card) => card === "PASS").map((game) => game.trade)),
    trade_mean_replaced_troop: meanOrNull(replaced((card) => card !== "PASS").map((game) => game.trade)),
  };
}

async function commandArrowsPlacebo(args, { modelPath, modelSha256, files, evaluations }) {
  const reportPath = path.resolve(required(args, "branch-report"));
  const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
  const specs = arrowsPlaceboSpecs({ evaluations, evaluationFiles: files, modelPath, modelSha256, report });
  const started = Date.now();
  const games = await runCadenceSpecs(specs, {
    workers: Number(args.workers ?? 7),
    onResult: progress(`${args.label ?? "arrows-placebo"}`),
  });
  const failures = {
    own: games.filter((game) => !game.identity).map((game) => game.spec_id),
    opportunity: games.filter((game) => game.identity && !game.opportunity_identity).map((game) => game.spec_id),
    cast: games.filter((game) => game.cast_identity === false).map((game) => game.spec_id),
    delta: games.filter((game) => game.branched && !game.delta_identity).map((game) => game.spec_id),
  };
  const failed = Object.values(failures).some((list) => list.length > 0);
  const output = {
    schema_version: ARROWS_PLACEBO_SCHEMA,
    label: args.label ?? null,
    model: modelPath,
    model_sha256: modelSha256,
    branch_report: { path: reportPath, sha256: sha256File(reportPath) },
    evaluations: files.map((file, index) => ({
      path: file, sha256: sha256File(file), opponent: evaluations[index].opponent, games: evaluations[index].results.length,
    })),
    identity: { games: games.length, failures },
    wall_seconds: (Date.now() - started) / 1000,
    summary: failed ? null : summarizeArrowsPlacebos(games),
    games,
  };
  writeJson(required(args, "out"), output);
  if (failed) {
    throw new Error(`placebo replays did not reproduce the thirteenth comparison: ${JSON.stringify(
      Object.fromEntries(Object.entries(failures).map(([key, list]) => [key, list.length])))}`);
  }
}

async function commandArrowsBranch(args) {
  const modelPath = path.resolve(required(args, "model"));
  const modelSha256 = sha256File(modelPath);
  const files = asList(required(args, "evaluations")).map((file) => path.resolve(file));
  const evaluations = files.map((file) => JSON.parse(fs.readFileSync(file, "utf8")));
  evaluations.forEach((evaluation, index) => {
    if (evaluation.schema_version !== "edger_v2_cadence_evaluation_v1" || evaluation.model_sha256 !== modelSha256 ||
        evaluation.cadence !== EDGER_V2_CADENCES.LEARNED || evaluation.deterministic_choices !== true ||
        evaluation.opponent_model || evaluation.punish_margin !== undefined) {
      throw new Error(`${files[index]} is not a deterministic learned-cadence bot evaluation of this model`);
    }
  });
  if (args.placebo === true) {
    if (args["own-only"] === true) {
      throw new Error("--placebo and --own-only do not combine");
    }
    await commandArrowsPlacebo(args, { modelPath, modelSha256, files, evaluations });
    return;
  }
  if (args["branch-report"] !== undefined) {
    throw new Error("--branch-report needs --placebo");
  }
  const ownOnly = args["own-only"] === true;
  const specs = fireballBranchSpecs({
    evaluations, modelPath, kind: "arrows-branch", extra: ownOnly ? { own_only: true } : {},
  });
  const started = Date.now();
  const games = await runCadenceSpecs(specs, {
    workers: Number(args.workers ?? 7),
    onResult: progress(`${args.label ?? "arrows-branch"}`),
  });
  const identityFailures = games.filter((game) => !game.identity).map((game) => game.spec_id);
  const report = {
    schema_version: ARROWS_BRANCH_SCHEMA,
    label: args.label ?? null,
    own_only: ownOnly,
    model: modelPath,
    model_sha256: modelSha256,
    evaluations: files.map((file, index) => ({
      path: file, sha256: sha256File(file), opponent: evaluations[index].opponent, games: evaluations[index].results.length,
    })),
    identity: { games: games.length, reproduced: games.length - identityFailures.length, failures: identityFailures },
    wall_seconds: (Date.now() - started) / 1000,
    summary: identityFailures.length === 0 ? summarizeArrowsBranches(games) : null,
    games,
  };
  writeJson(required(args, "out"), report);
  if (identityFailures.length > 0) {
    throw new Error(`${identityFailures.length} unforced games did not reproduce their recorded hashes`);
  }
}

// The lane mirror test and the reached-state lane-value comparison
// (fifteenth comparison, Stage 1, docs/EDGER_LANE_VARIETY_COMPARISON.md;
// scripts/edger-lane-mirror.mjs). Every game is replayed with the mirror
// probe and must reproduce its recorded hashes and point; then the mirrored
// whole-game replay and the lane-swap branch games (runLaneMirrorSpec). The
// opener's opponent-hand read uses the opening hand and queue of the next
// game of the same evaluation with the model on the same side. The report
// keeps every game's record; the frozen analysis reads them. Evaluation
// only: no learner, no promotion use.
export const LANE_MIRROR_REPORT_SCHEMA = "edger_v2_lane_mirror_v1";

export function laneMirrorSpecs({ evaluations, modelPath }) {
  const specs = fireballBranchSpecs({ evaluations, modelPath, kind: "lane-mirror" });
  let offset = 0;
  for (const evaluation of evaluations) {
    const games = specs.slice(offset, offset + evaluation.results.length);
    offset += evaluation.results.length;
    for (const actor of ["blue", "red"]) {
      const side = games.filter((spec) => spec.candidate_actor === actor);
      side.forEach((spec, index) => {
        spec.opponent_card_seed = side[(index + 1) % side.length].seed;
      });
    }
  }
  return specs;
}

export function laneMirrorInstrumentProblems(games) {
  return {
    identity: games.filter((game) => !game.identity).map((game) => game.spec_id),
    observation_contract: games.filter((game) =>
      game.mirror.contract.global_mismatches > 0 || game.mirror.contract.cells_outside > 0).map((game) => game.spec_id),
    legal_contract: games.filter((game) => game.mirror.contract.legal_mismatches > 0).map((game) => game.spec_id),
    illegal_attempts: games.filter((game) => game.own.illegal_attempts > 0 ||
      game.branches.some((branch) => branch.swap.illegal_attempts > 0)).map((game) => game.spec_id),
  };
}

async function commandLaneMirror(args) {
  const modelPath = path.resolve(required(args, "model"));
  const modelSha256 = sha256File(modelPath);
  const files = asList(required(args, "evaluations")).map((file) => path.resolve(file));
  const evaluations = files.map((file) => JSON.parse(fs.readFileSync(file, "utf8")));
  evaluations.forEach((evaluation, index) => {
    if (evaluation.schema_version !== "edger_v2_cadence_evaluation_v1" || evaluation.model_sha256 !== modelSha256 ||
        evaluation.cadence !== EDGER_V2_CADENCES.LEARNED || evaluation.deterministic_choices !== true ||
        evaluation.opponent_model || evaluation.punish_margin !== undefined) {
      throw new Error(`${files[index]} is not a deterministic learned-cadence bot evaluation of this model`);
    }
  });
  const specs = laneMirrorSpecs({ evaluations, modelPath });
  const started = Date.now();
  const games = await runCadenceSpecs(specs, {
    workers: Number(args.workers ?? 7),
    onResult: progress(`${args.label ?? "lane-mirror"}`),
  });
  const problems = laneMirrorInstrumentProblems(games);
  const failed = Object.values(problems).some((list) => list.length > 0);
  writeJson(required(args, "out"), {
    schema_version: LANE_MIRROR_REPORT_SCHEMA,
    label: args.label ?? null,
    model: modelPath,
    model_sha256: modelSha256,
    evaluations: files.map((file, index) => ({
      path: file, sha256: sha256File(file), opponent: evaluations[index].opponent, games: evaluations[index].results.length,
    })),
    instrument: { games: games.length, failed, problems },
    wall_seconds: (Date.now() - started) / 1000,
    games,
  });
  if (failed) {
    throw new Error(`lane mirror instrument failure: ${JSON.stringify(
      Object.fromEntries(Object.entries(problems).map(([key, list]) => [key, list.length])))}`);
  }
}

// One model's routine diagnostics over its evaluation files (one per
// opponent): pooled over every game once, and per opponent.
export function policyDiagnosticsReport(evaluations, { label = null } = {}) {
  if (evaluations.length === 0) {
    throw new Error("--evaluations needs at least one evaluation file");
  }
  const [first] = evaluations.map(({ report }) => report);
  const opponents = new Set();
  for (const { file, report } of evaluations) {
    if (report.schema_version !== "edger_v2_cadence_evaluation_v1" || report.deterministic_choices !== true) {
      throw new Error(`${file} is not a deterministic cadence evaluation`);
    }
    if (report.model_sha256 !== first.model_sha256 || report.cadence !== first.cadence) {
      throw new Error(`${file} evaluates a different model or cadence`);
    }
    if (opponents.has(report.opponent)) {
      throw new Error(`${file} repeats opponent ${report.opponent}`);
    }
    opponents.add(report.opponent);
  }
  return {
    schema_version: "edger_v2_policy_diagnostics_report_v1",
    label,
    model: first.model,
    model_sha256: first.model_sha256,
    cadence: first.cadence,
    population: "every candidate decision in the listed evaluation games, each counted once",
    inputs: evaluations.map(({ file, sha256, report }) => ({
      path: file,
      sha256,
      opponent: report.opponent,
      seed_set: report.seed_selection?.set ?? null,
      pairs: report.pairs,
      games: report.results.length,
    })),
    pooled: summarizePolicyDiagnostics(evaluations.flatMap(({ report }) => report.results)),
    by_opponent: Object.fromEntries(evaluations.map(({ report }) => [
      report.opponent,
      summarizePolicyDiagnostics(report.results),
    ])),
    playstyle: playstyleReport(evaluations),
  };
}

// Playstyle diagnostics came after the policy diagnostics. Evaluations that
// predate them still pool their policy diagnostics, with playstyle null; a
// mixture of older and newer files is refused.
function playstyleReport(evaluations) {
  const hasPlaystyle = evaluations.map(({ report }) =>
    report.results.length > 0 && report.results.every((result) => result.stats?.playstyle_diagnostics));
  if (hasPlaystyle.every((value) => !value)) {
    return null;
  }
  const missing = evaluations.filter((_, index) => !hasPlaystyle[index]).map(({ file }) => file);
  if (missing.length > 0) {
    throw new Error(`${missing.join(", ")} predate the playstyle diagnostics; re-evaluate every opponent with this code`);
  }
  return {
    pooled: summarizePlaystyleDiagnostics(evaluations.flatMap(({ report }) => report.results)),
    by_opponent: Object.fromEntries(evaluations.map(({ report }) => [
      report.opponent,
      summarizePlaystyleDiagnostics(report.results),
    ])),
  };
}

async function commandDiagnostics(args) {
  const evaluations = asList(required(args, "evaluations")).map((file) => ({
    file: path.resolve(file),
    sha256: sha256File(file),
    report: JSON.parse(fs.readFileSync(file, "utf8")),
  }));
  writeJson(required(args, "out"), policyDiagnosticsReport(evaluations, { label: args.label ?? null }));
}

async function commandProbe(args) {
  const plan = JSON.parse(fs.readFileSync(required(args, "seeds"), "utf8"));
  const cadence = required(args, "cadence");
  const modelPath = required(args, "model");
  const specs = pairedSpecs({
    seeds: plan.probe,
    kind: "probe",
    modelPath,
    cadence,
    opponentFor: () => "edger",
    extra: () => ({ probe_stride: Number(args.stride ?? 1) }),
  });
  const results = await runCadenceSpecs(specs, { workers: Number(args.workers ?? 7), onResult: progress(`probe ${cadence}`) });
  writeJson(required(args, "out"), {
    schema_version: "edger_v2_cadence_probe_v1",
    model: path.resolve(modelPath),
    model_sha256: sha256File(modelPath),
    cadence,
    stride: Number(args.stride ?? 1),
    probes: results.flatMap((result) => result.probes),
    games: results.map(({ probes, ...rest }) => rest),
  });
}

export function collectionSpecs({
  plan,
  iteration,
  pairsPerIteration,
  modelPath,
  modelSha256,
  cadence,
  outDir,
  rewardVersion = EDGER_V2_CADENCE_REWARD_VERSION,
  // Snapshot league only: one record per pair (snapshotLeagueSelections) and
  // the eligible pool, which supplies each snapshot's model file.
  selections = null,
  pool = [],
  // Ninth comparison: per-class Fireball aim counts in a separate file.
  fireballAim = false,
  // Eleventh comparison: the recorded margin of a stack-punish arm (a number
  // or "inf"); each pair then plays its plan opponent as punish:<base>, and
  // the base names the critic stratum. `punishVariant` is null for the
  // December 8 punisher, else the variant (impact-sole).
  punishMargin = null,
  punishVariant = null,
  // Twelfth comparison: the arm's spell trade weight (null = none; a recorded
  // weight is > 0). Each episode then records the weight and its casts.
  spellTradeWeight = null,
  // Fourteenth comparison: counterfactual Arrows rows. Each episode then
  // records its Arrows branch.
  arrowsBranchRows = false,
}) {
  assertRewardVersion(rewardVersion);
  if (arrowsBranchRows && (selections || punishMargin !== null || spellTradeWeight !== null)) {
    throw new Error("counterfactual Arrows rows take plan opponents and no spell trade term");
  }
  if (spellTradeWeight !== null && !(assertSpellTradeWeight(spellTradeWeight) > 0)) {
    throw new Error("a recorded spell trade weight is > 0; weight 0 is recorded by omission");
  }
  if (punishMargin !== null && selections) {
    throw new Error("a stack-punish collection has no snapshot league selections");
  }
  if (punishVariant !== null && (punishMargin === null || parsePunishVariant(punishVariant) === DEFAULT_STACK_PUNISHER_VARIANT)) {
    throw new Error("a punish variant goes with a stack-punish margin, and the default variant is recorded by omission");
  }
  const start = iteration * pairsPerIteration;
  const seeds = plan.training.slice(start, start + pairsPerIteration);
  if (seeds.length !== pairsPerIteration) {
    throw new Error(`seed plan has too few training pairs for iteration ${iteration}`);
  }
  if (selections && selections.length !== pairsPerIteration) {
    throw new Error("snapshot league selections do not cover the refresh");
  }
  const snapshots = new Map(pool.map((snapshot) => [snapshot.id, snapshot]));
  return pairedSpecs({
    seeds,
    kind: "collect",
    modelPath,
    cadence,
    opponentFor: (pairIndex) => (selections
      ? selections[pairIndex].opponent
      : punishMargin !== null
        ? stackPunisherId(plan.training_opponents[start + pairIndex])
        : plan.training_opponents[start + pairIndex]),
    extra: (pairIndex, actor) => {
      const snapshot = selections?.[pairIndex].opponent_model_sha256
        ? snapshots.get(selections[pairIndex].opponent)
        : null;
      if (selections && selections[pairIndex].opponent_model_sha256 && snapshot?.model_sha256 !== selections[pairIndex].opponent_model_sha256) {
        throw new Error(`snapshot ${selections[pairIndex].opponent} is not in the eligible pool`);
      }
      return {
        episode_id: `it${iteration}-pair${start + pairIndex}-${actor}`,
        out_dir: outDir,
        model_sha256: modelSha256,
        reward_version: rewardVersion,
        ...(fireballAim ? { fireball_aim: true } : {}),
        ...(spellTradeWeight !== null ? { spell_trade_weight: spellTradeWeight } : {}),
        ...(arrowsBranchRows ? { arrows_branch_rows: true } : {}),
        ...(punishMargin !== null
          ? {
              punish_margin: punishMargin,
              ...(punishVariant !== null ? { punish_variant: punishVariant } : {}),
              opponent_stratum: plan.training_opponents[start + pairIndex],
            }
          : {}),
        ...(snapshot
          ? {
              opponent_model_path: path.resolve(snapshot.model),
              opponent_model_sha256: snapshot.model_sha256,
              opponent_stratum: SNAPSHOT_LEAGUE_STRATUM,
            }
          : {}),
      };
    },
  });
}

async function collect({
  plan,
  iteration,
  pairsPerIteration,
  modelPath,
  cadence,
  outDir,
  workers,
  out,
  rewardVersion = EDGER_V2_CADENCE_REWARD_VERSION,
  snapshotLeague = null,
  fireballAimOut = null,
  punishMargin = null,
  punishVariant = null,
  spellTradeWeight = null,
  arrowsBranchRows = false,
}) {
  const specs = collectionSpecs({
    plan, iteration, pairsPerIteration, modelPath, modelSha256: sha256File(modelPath), cadence, outDir, rewardVersion,
    selections: snapshotLeague?.selections ?? null,
    pool: snapshotLeague?.pool ?? [],
    fireballAim: fireballAimOut !== null,
    punishMargin,
    punishVariant,
    spellTradeWeight,
    arrowsBranchRows,
  });
  const started = Date.now();
  const results = await runCadenceSpecs(specs, { workers, onResult: progress(`collect it${iteration} ${cadence}`) });
  const actionSpaceVersion = JSON.parse(fs.readFileSync(modelPath, "utf8")).action_space_version;
  const collection = {
    schema_version: "edger_v2_cadence_collection_v1",
    ...(actionSpaceVersion === EDGER_FULL_GRID_ACTION_SPACE_VERSION
      ? { action_space_version: actionSpaceVersion }
      : {}),
    iteration,
    cadence,
    reward_version: rewardVersion,
    model: path.resolve(modelPath),
    model_sha256: sha256File(modelPath),
    sampling_temperature: 1,
    wall_seconds: (Date.now() - started) / 1000,
    rollout_worker_seconds: results.reduce((sum, result) => sum + result.wall_seconds, 0),
    environment_ticks: results.reduce((sum, result) => sum + result.tick, 0),
    rows: results.reduce((sum, result) => sum + result.rows, 0),
    play_rows: results.reduce((sum, result) => sum + result.play_rows, 0),
    bytes: results.reduce((sum, result) => sum + result.bytes, 0),
    sampled_play_summary: summarizeCondition(results),
    episodes: results.map((result) => ({
      match_index: result.match_index,
      episode_id: path.basename(result.header, ".json"),
      header: result.header,
      seed: result.seed,
      candidate_actor: result.candidate_actor,
      opponent: result.opponent,
      rows: result.rows,
      play_rows: result.play_rows,
      tick: result.tick,
      candidate_point: result.candidate_point,
      successful_deployments: result.stats.successful_deployments,
      // Identify the game itself, independent of the reward fields the body
      // also stores, so collections under different rewards can be compared.
      action_stream_hash: result.action_stream_hash,
      final_state_hash: result.final_state_hash,
      ...(result.opponent_model_sha256
        ? {
            opponent_model_sha256: result.opponent_model_sha256,
            opponent_stratum: SNAPSHOT_LEAGUE_STRATUM,
            opponent_decisions: result.stats.opponent_decisions,
            opponent_illegal_attempts: result.stats.opponent_illegal_attempts,
          }
        : {}),
      ...(result.stats.punisher
        ? {
            opponent_stratum: result.stats.punisher.base,
            punish_margin: result.punish_margin,
            ...(result.punish_variant ? { punish_variant: result.punish_variant } : {}),
            punisher_casts: Object.fromEntries(STACK_PUNISHER_SPELLS.map((spellId) =>
              [spellId, result.stats.punisher.casts[spellId].casts])),
            punisher_illegal_attempts: result.stats.punisher.illegal_attempts,
          }
        : {}),
      ...(arrowsBranchRows
        ? {
            arrows_branch: result.arrows_branch === null
              ? null
              : {
                  decision_index: result.arrows_branch.decision_index,
                  own_card: result.arrows_branch.own_card,
                  branched: result.arrows_branch.branched,
                  ...(result.arrows_branch.branched ? { delta_g: result.arrows_branch.delta_g } : {}),
                },
            sampled_arrows_plays: result.sampled_arrows_plays,
          }
        : {}),
      ...(result.spell_trade
        ? {
            spell_trade: {
              term_sum: result.spell_trade.term_sum,
              ...Object.fromEntries(["casts", "landed", "good"].map((key) => [key, Object.fromEntries(
                SPELL_TRADE_SPELLS.map((spellId) => [spellId, result.spell_trade.by_spell[spellId][key]]))])),
            },
          }
        : {}),
    })),
    ...(snapshotLeague
      ? {
          opponent_mix: "snapshot-league",
          snapshot_league: {
            schema_version: SNAPSHOT_LEAGUE_SCHEMA,
            opponent_schedule_seed: plan.opponent_schedule_seed,
            pool: snapshotLeague.pool,
            selections: snapshotLeague.selections,
          },
        }
      : {}),
    ...(punishMargin !== null ? { opponent_mix: STACK_PUNISH_MIX, punish_margin: punishMargin } : {}),
    ...(punishVariant !== null ? { punish_variant: punishVariant } : {}),
    ...(spellTradeWeight !== null
      ? { spell_trade_weight: spellTradeWeight, spell_trade_summary: summarizeSpellTrade(results) }
      : {}),
    ...(arrowsBranchRows ? { arrows_branch_rows: true, arrows_branch_summary: summarizeArrowsBranchRows(results) } : {}),
  };
  writeJson(out, collection);
  if (fireballAimOut !== null) {
    // Outside collection.json and the episode files, which stay byte for byte.
    writeJson(fireballAimOut, fireballAimReport(results, { iteration, modelSha256: collection.model_sha256 }));
  }
  return collection;
}

// Fourteenth comparison, Stage 2: one iteration's counterfactual Arrows rows.
export function summarizeArrowsBranchRows(results) {
  const records = results.map((result) => result.arrows_branch).filter((record) => record !== null);
  const branched = records.filter((record) => record.branched);
  const deltas = branched.map((record) => record.delta_g);
  return {
    games: results.length,
    opportunities: records.length,
    sampled_arrows_at_opportunity: records.filter((record) => record.own_card === "arrows").length,
    branches: branched.length,
    branches_per_game: results.length ? branched.length / results.length : null,
    delta_g_mean: meanOrNull(deltas),
    delta_g_positive_share: branched.length ? deltas.filter((value) => value > 0).length / branched.length : null,
    delta_g_negative_share: branched.length ? deltas.filter((value) => value < 0).length / branched.length : null,
    branch_point_mean: meanOrNull(branched.map((record) => record.branch.candidate_point)),
    cast_resolved: branched.filter((record) => record.cast.resolved).length,
    cast_good: branched.filter((record) => record.cast.good).length,
    illegal_attempts: branched.reduce((sum, record) => sum + record.branch.illegal_attempts, 0),
    sampled_arrows_plays: results.reduce((sum, result) => sum + result.sampled_arrows_plays, 0),
  };
}

// Twelfth comparison: the CLI's --spell-trade-weight. Absent or 0 is null
// (nothing recorded, today's collections exactly); otherwise the weight.
export function spellTradeWeightRecord(value) {
  if (value === undefined) {
    return null;
  }
  if (value === true || Array.isArray(value)) {
    throw new Error("--spell-trade-weight needs one value");
  }
  const weight = Number(value);
  if (String(value).trim() === "" || !Number.isFinite(weight) || weight < 0) {
    throw new Error("--spell-trade-weight must be a non-negative number");
  }
  return weight === 0 ? null : weight;
}

// The spell trade term over sampled games, per spell: casts, landed casts,
// good casts (landed, troop value >= cost) and the term. Descriptive; the
// pre-screen check reads it from iteration-0 collections.
export function summarizeSpellTrade(results) {
  if (results.length === 0 || results.some((result) => !result.spell_trade)) {
    throw new Error("every result needs a spell trade record");
  }
  const weights = new Set(results.map((result) => result.spell_trade.weight));
  if (weights.size !== 1) {
    throw new Error("results mix spell trade weights");
  }
  const games = results.length;
  const bySpell = Object.fromEntries(SPELL_TRADE_SPELLS.map((spellId) => {
    const total = (key) => results.reduce((sum, result) => sum + result.spell_trade.by_spell[spellId][key], 0);
    const casts = total("casts");
    const landed = total("landed");
    return [spellId, {
      casts,
      casts_per_game: casts / games,
      landed,
      good: total("good"),
      good_per_game: total("good") / games,
      good_share_of_casts: casts === 0 ? null : total("good") / casts,
      troop_value_per_landed_cast: landed === 0 ? null : total("troop_value") / landed,
      tower_damage_per_landed_cast: landed === 0 ? null : total("tower_damage") / landed,
      term_sum: total("term"),
      term_per_game: total("term") / games,
    }];
  }));
  const termSum = results.reduce((sum, result) => sum + result.spell_trade.term_sum, 0);
  return {
    weight: [...weights][0],
    games,
    term_sum: termSum,
    term_per_game: termSum / games,
    casts_per_game: SPELL_TRADE_SPELLS.reduce((sum, spellId) => sum + bySpell[spellId].casts, 0) / games,
    good_per_game: SPELL_TRADE_SPELLS.reduce((sum, spellId) => sum + bySpell[spellId].good, 0) / games,
    by_spell: bySpell,
  };
}

export const FIREBALL_AIM_SCHEMA = "edger_v2_fireball_aim_v1";

// Per class, the candidate's opportunity decisions in sampled rollouts, those
// that sampled Fireball and those whose Fireball captured (bank rule), per
// episode and in total. Descriptive (ninth comparison).
export function fireballAimReport(results, { iteration, modelSha256 }) {
  const totals = { lethal: { rows: 0, fireball_rows: 0, capture_rows: 0 }, cluster: { rows: 0, fireball_rows: 0, capture_rows: 0 } };
  let mismatches = 0;
  const episodes = results.map((result) => {
    if (!result.fireball_aim) {
      throw new Error(`episode ${result.header} has no Fireball aim record`);
    }
    for (const [category, counts] of Object.entries(result.fireball_aim.classes)) {
      for (const key of Object.keys(counts)) {
        totals[category][key] += counts[key];
      }
    }
    mismatches += result.fireball_aim.global_class_mismatches;
    return {
      match_index: result.match_index,
      episode_id: path.basename(result.header, ".json"),
      rows: result.rows,
      classes: result.fireball_aim.classes,
      global_class_mismatches: result.fireball_aim.global_class_mismatches,
    };
  });
  return {
    schema_version: FIREBALL_AIM_SCHEMA,
    iteration,
    model_sha256: modelSha256,
    totals,
    global_class_mismatches: mismatches,
    episodes,
  };
}

async function commandCollect(args) {
  const plan = JSON.parse(fs.readFileSync(required(args, "seeds"), "utf8"));
  if (args["arrows-branch-rows"] !== undefined && args["arrows-branch-rows"] !== true) {
    throw new Error("--arrows-branch-rows takes no value");
  }
  const cadence = required(args, "cadence");
  const arrowsBranchRows = args["arrows-branch-rows"] === true;
  if (arrowsBranchRows && cadence !== EDGER_V2_CADENCES.LEARNED) {
    throw new Error("--arrows-branch-rows needs the learned cadence");
  }
  await collect({
    plan,
    iteration: Number(required(args, "iteration")),
    pairsPerIteration: Number(args["pairs-per-iteration"] ?? 32),
    modelPath: required(args, "model"),
    cadence,
    outDir: required(args, "out-dir"),
    workers: Number(args.workers ?? 7),
    out: required(args, "out"),
    rewardVersion: assertRewardVersion(String(args.reward ?? EDGER_V2_CADENCE_REWARD_VERSION)),
    spellTradeWeight: spellTradeWeightRecord(args["spell-trade-weight"]),
    arrowsBranchRows,
  });
}

function python(argv, logPath) {
  const result = spawnNativePython([PYTHON_SCRIPT, ...argv], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
  });
  if (logPath) {
    fs.appendFileSync(logPath, `$ python ${argv.join(" ")}\n${result.stdout ?? ""}${result.stderr ?? ""}\n`);
  }
  return result;
}

// Keep every episode header (it records the body SHA-256) and delete the
// bodies; sampled trajectories are reproducible from model, seed and side.
export function pruneEpisodeBodies(episodesDir, headersDir) {
  fs.mkdirSync(headersDir, { recursive: true });
  let headers = 0;
  let bytes = 0;
  for (const name of fs.readdirSync(episodesDir)) {
    const source = path.join(episodesDir, name);
    if (name.endsWith(".json")) {
      fs.copyFileSync(source, path.join(headersDir, name));
      headers += 1;
    } else if (name.endsWith(".bin")) {
      bytes += fs.statSync(source).size;
    }
  }
  fs.rmSync(episodesDir, { recursive: true, force: true });
  return { headers, body_bytes_deleted: bytes, headers_dir: headersDir };
}

export function heldoutCaptureRecord(report) {
  const capture = report.opportunity_capture;
  return {
    rows: capture.model.opportunity.rows,
    capture_rate: capture.model.opportunity.capture_rate,
    mean_p_fireball: capture.model.opportunity.mean_p_fireball,
    parent_capture_rate: capture.parent.opportunity.capture_rate,
    parent_mean_p_fireball: capture.parent.opportunity.mean_p_fireball,
    capture_rate_below_parent: capture.capture_rate_below_parent,
    mean_p_fireball_below_parent: capture.mean_p_fireball_below_parent,
  };
}

// The learner command for one train-arm iteration. A warm start (the first
// iteration of an arm given --initial-checkpoint) restarts Adam and lets the
// learner check that only the critic head differs from the parent.
export function trainIterationArguments({
  checkpoint, parentCheckpoint, collection, cadence, arm, iteration, out, metricsOut,
  learningRate, lossMode, cardKlCoefficient, cardKlRows, decomposeEvery, torchSeed, rewardVersion,
  warmStart = false, opportunityCardWeight = "1", opportunityCardWeightClasses = "both",
  cardEntropyBonus = "0",
}) {
  return [
    "train-iteration",
    "--checkpoint", checkpoint,
    "--parent", parentCheckpoint,
    "--collection", collection,
    "--delay-mode", cadence,
    "--arm", arm,
    "--iteration", String(iteration),
    "--out", out,
    "--metrics-out", metricsOut,
    "--learning-rate", learningRate,
    "--loss-mode", lossMode,
    "--card-kl-coefficient", cardKlCoefficient,
    "--card-kl-rows", cardKlRows,
    "--decompose-every", decomposeEvery,
    "--seed", torchSeed,
    "--reward-version", rewardVersion,
    ...(warmStart ? ["--start-from-warmup"] : []),
    // Only a non-default weight changes the command, so default arms run
    // exactly the earlier learner command.
    ...(Number(opportunityCardWeight) !== 1
      ? ["--opportunity-card-weight", opportunityCardWeight, "--opportunity-card-weight-classes", opportunityCardWeightClasses]
      : []),
    // Tenth comparison: likewise only a non-zero card entropy bonus.
    ...(Number(cardEntropyBonus) !== 0 ? ["--card-entropy-bonus", cardEntropyBonus] : []),
  ];
}

export const OPPORTUNITY_CARD_WEIGHT_CLASSES = Object.freeze(["lethal", "cluster", "both"]);

// The eligible pool at the start of `iteration`: actors captured at earlier
// iterations, in capture order, each bound to its recorded SHA-256. Snapshot 0
// is the arm's parent model; snapshot k > 0 is the model exported after
// iteration k − 1, which collected iteration k.
export function snapshotLeaguePool({ iteration, captures, parentModel, parentModelSha256, records }) {
  return captures.filter((capture) => capture < iteration).map((capture) => {
    const record = capture === 0 ? null : records.find((item) => item.iteration === capture - 1);
    const model = capture === 0 ? parentModel : record?.model;
    const modelSha256 = capture === 0 ? parentModelSha256 : record?.model_sha256;
    if (!model || !modelSha256 || sha256File(model) !== modelSha256) {
      throw new Error(`snapshot_iter${capture} is missing or does not match its recorded SHA-256`);
    }
    return { id: `snapshot_iter${capture}`, capture_iteration: capture, model, model_sha256: modelSha256 };
  });
}

// Pool, frozen PFSP weights and every pick of one refresh, re-derived from the
// seed plan and the hash-verified collections of the completed iterations.
export function deriveSnapshotLeagueRefresh({
  plan, iteration, pairsPerIteration, captures, parentModel, parentModelSha256, records, workDir,
}) {
  const prior = [];
  for (let index = 0; index < iteration; index += 1) {
    const record = records.find((item) => item.iteration === index);
    const file = path.join(workDir, `iter${index}`, "collection.json");
    if (!record?.collection_sha256 || !fs.existsSync(file) || sha256File(file) !== record.collection_sha256) {
      throw new Error(`iteration ${index}'s collection is missing or does not match its recorded SHA-256`);
    }
    prior.push(JSON.parse(fs.readFileSync(file, "utf8")));
  }
  const pool = snapshotLeagueScores(
    snapshotLeaguePool({ iteration, captures, parentModel, parentModelSha256, records }),
    prior,
  );
  return { pool, selections: snapshotLeagueSelections({ plan, iteration, pairsPerIteration, pool }) };
}

// Before a refresh is accepted: the collection's recorded pool and picks equal
// the re-derivation, every game played its pair's pick (the right actor for a
// snapshot), and snapshot opponents made no illegal attempt.
export function snapshotLeagueCollectionProblems(collection, refresh) {
  const problems = [];
  const recorded = collection.snapshot_league;
  if (!recorded) {
    return ["the collection has no snapshot league record"];
  }
  if (JSON.stringify(recorded.pool) !== JSON.stringify(refresh.pool)) {
    problems.push("recorded pool or PFSP weights differ from the re-derivation");
  }
  if (JSON.stringify(recorded.selections) !== JSON.stringify(refresh.selections)) {
    problems.push("recorded picks differ from the re-derivation");
  }
  const byPair = new Map(refresh.selections.map((selection) => [selection.pair_index, selection]));
  for (const episode of collection.episodes) {
    const pairIndex = Number(/-pair(\d+)-/.exec(episode.episode_id)?.[1]);
    const selection = byPair.get(pairIndex);
    if (!selection || episode.opponent !== selection.opponent) {
      problems.push(`${episode.episode_id} played ${episode.opponent}, not its pick`);
    } else if ((episode.opponent_model_sha256 ?? null) !== (selection.opponent_model_sha256 ?? null)) {
      problems.push(`${episode.episode_id} played a different actor than its pick`);
    } else if ((episode.opponent_illegal_attempts ?? 0) > 0) {
      problems.push(`${episode.episode_id}: the snapshot opponent made an illegal attempt`);
    }
  }
  if (collection.episodes.length !== 2 * refresh.selections.length) {
    problems.push("the collection does not hold both sides of every pair");
  }
  return problems;
}

function snapshotLeagueRecord(refresh) {
  const counts = {};
  for (const selection of refresh.selections) {
    const key = selection.opponent_model_sha256 ? "snapshot" : selection.fallback ? "fallback" : selection.bucket;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return {
    pool: refresh.pool.map(({ id, capture_iteration, model_sha256, games, score, weight }) => ({
      id, capture_iteration, model_sha256, games, score, weight,
    })),
    pair_counts: counts,
  };
}

async function commandTrainArm(args) {
  const arm = required(args, "arm");
  const cadence = required(args, "cadence");
  if (!Object.values(EDGER_V2_CADENCES).includes(cadence)) {
    throw new Error(`unknown cadence ${cadence}`);
  }
  const plan = JSON.parse(fs.readFileSync(required(args, "seeds"), "utf8"));
  const workDir = path.resolve(required(args, "work-dir"));
  const parentCheckpoint = path.resolve(required(args, "parent-checkpoint"));
  const parentModel = path.resolve(required(args, "parent-model"));
  // Weights for iteration 0 from a finished critic_head warm-up arm. The
  // parent stays the reference and plays iteration 0: the learner refuses a
  // warm-up whose actor differs from the parent's.
  const initialCheckpoint = args["initial-checkpoint"] ? path.resolve(args["initial-checkpoint"]) : null;
  const iterations = Number(args.iterations ?? 6);
  const pairsPerIteration = Number(args["pairs-per-iteration"] ?? 32);
  const workers = Number(args.workers ?? 7);
  const learningRate = String(args["learning-rate"] ?? "0.001");
  const probes = asList(args.probes).map((value) => path.resolve(value));
  const heldout = args.heldout ? path.resolve(args.heldout) : null;
  const budgetMinutes = Number(args["budget-minutes"] ?? 150);
  const lossMode = String(args["loss-mode"] ?? "full");
  const cardKlCoefficient = String(args["card-kl-coefficient"] ?? "0");
  const cardKlRows = String(args["card-kl-rows"] ?? "all");
  const decomposeEvery = String(args["decompose-every"] ?? "0");
  const torchSeed = String(args["torch-seed"] ?? "20260926");
  const rewardVersion = assertRewardVersion(String(args.reward ?? EDGER_V2_CADENCE_REWARD_VERSION));
  // Ninth comparison: the card head's policy term on Fireball opportunity rows
  // of the chosen classes is multiplied by this weight (1 = the earlier
  // update), and per-class Fireball aim counts are written per iteration.
  const opportunityCardWeight = String(args["opportunity-card-weight"] ?? "1");
  const opportunityCardWeightClasses = String(args["opportunity-card-weight-classes"] ?? "both");
  if (!(Number(opportunityCardWeight) > 0) || !Number.isFinite(Number(opportunityCardWeight))) {
    throw new Error("--opportunity-card-weight must be a positive number");
  }
  if (!OPPORTUNITY_CARD_WEIGHT_CLASSES.includes(opportunityCardWeightClasses)) {
    throw new Error(`--opportunity-card-weight-classes must be one of ${OPPORTUNITY_CARD_WEIGHT_CLASSES.join(", ")}`);
  }
  // Tenth comparison: a bonus on H(card | play), PASS excluded, beside the
  // learner's all-head entropy bonus (0 = the earlier update). Fixed per arm.
  const cardEntropyBonus = String(args["card-entropy-bonus"] ?? "0");
  if (!(Number(cardEntropyBonus) >= 0) || !Number.isFinite(Number(cardEntropyBonus))) {
    throw new Error("--card-entropy-bonus must be a non-negative number");
  }
  if (Number(cardEntropyBonus) > 0 && ["critic_only", "critic_head"].includes(lossMode)) {
    throw new Error(`--loss-mode ${lossMode} has no actor loss to add a card entropy bonus to`);
  }
  const fireballAimDiagnostics = args["fireball-aim-diagnostics"] === true;
  // Twelfth comparison: the spell trade weight (null = none), fixed per arm.
  const spellTradeWeight = spellTradeWeightRecord(args["spell-trade-weight"]);
  // Fourteenth comparison: counterfactual Arrows rows, fixed per arm; off is
  // recorded by omission.
  if (args["arrows-branch-rows"] !== undefined && args["arrows-branch-rows"] !== true) {
    throw new Error("--arrows-branch-rows takes no value");
  }
  const arrowsBranchRows = args["arrows-branch-rows"] === true;
  if (arrowsBranchRows && cadence !== EDGER_V2_CADENCES.LEARNED) {
    throw new Error("--arrows-branch-rows needs the learned cadence");
  }
  if (arrowsBranchRows && ["critic_only", "critic_head"].includes(lossMode)) {
    throw new Error(`--loss-mode ${lossMode} has no actor loss to add counterfactual Arrows rows to`);
  }
  // Episodes may live outside the work directory (e.g. off a synced or nearly
  // full volume); pruning deletes bodies after a successful update and keeps
  // the headers, whose body checksums pin what the learner consumed.
  const episodesRoot = args["episodes-root"] ? path.resolve(args["episodes-root"]) : null;
  const pruneEpisodes = args["prune-episodes"] === true;
  const opponentMix = String(args["opponent-mix"] ?? "plan");
  if (!OPPONENT_MIXES.includes(opponentMix)) {
    throw new Error(`--opponent-mix must be one of ${OPPONENT_MIXES.join(", ")}`);
  }
  if (opponentMix !== "snapshot-league" && args["snapshot-every"] !== undefined) {
    throw new Error("--snapshot-every needs --opponent-mix snapshot-league");
  }
  const snapshotLeague = opponentMix === "snapshot-league";
  // Eleventh comparison: the stack punisher's margin and variant, fixed per
  // arm. The default variant (December 8) is recorded by omission, so its
  // arms write what they wrote before.
  if ((opponentMix === STACK_PUNISH_MIX) !== (args["punish-margin"] !== undefined)) {
    throw new Error(`--punish-margin goes with --opponent-mix ${STACK_PUNISH_MIX}, and only with it`);
  }
  const punishMargin = opponentMix === STACK_PUNISH_MIX
    ? punishMarginRecord(parsePunishMargin(args["punish-margin"]))
    : null;
  if (args["punish-variant"] !== undefined && punishMargin === null) {
    throw new Error(`--punish-variant goes with --opponent-mix ${STACK_PUNISH_MIX}`);
  }
  const punishVariant = evaluationPunishVariant({ punishMargin, variant: args["punish-variant"] });
  if (punishMargin !== null) {
    for (const opponent of plan.training_opponents ?? []) {
      stackPunisherId(opponent);
    }
  }
  const snapshotEvery = snapshotLeague ? Number(args["snapshot-every"] ?? 4) : null;
  const captures = snapshotLeague ? snapshotCaptureIterations({ iterations, every: snapshotEvery }) : [];
  if (arrowsBranchRows && (opponentMix !== "plan" || spellTradeWeight !== null)) {
    throw new Error("--arrows-branch-rows takes the plan opponent mix and no spell trade weight");
  }
  const logPath = path.join(workDir, "train-arm.log");
  fs.mkdirSync(workDir, { recursive: true });
  const statusPath = path.join(workDir, "arm-status.json");
  const status = {
    schema_version: "edger_v2_cadence_arm_status_v1",
    arm,
    cadence,
    loss_mode: lossMode,
    card_kl_coefficient: Number(cardKlCoefficient),
    card_kl_rows: cardKlRows,
    opportunity_card_weight: Number(opportunityCardWeight),
    opportunity_card_weight_classes: opportunityCardWeightClasses,
    card_entropy_bonus: Number(cardEntropyBonus),
    fireball_aim_diagnostics: fireballAimDiagnostics,
    decompose_every: Number(decomposeEvery),
    torch_seed: Number(torchSeed),
    reward_version: rewardVersion,
    seeds_file: path.resolve(args.seeds),
    seeds_file_sha256: sha256File(args.seeds),
    episodes_root: episodesRoot,
    prune_episodes: pruneEpisodes,
    learning_rate: Number(learningRate),
    parent_checkpoint: parentCheckpoint,
    parent_checkpoint_sha256: sha256File(parentCheckpoint),
    parent_model: parentModel,
    parent_model_sha256: sha256File(parentModel),
    iterations_planned: iterations,
    pairs_per_iteration: pairsPerIteration,
    ...(snapshotLeague
      ? {
          opponent_mix: opponentMix,
          snapshot_league: {
            schema_version: SNAPSHOT_LEAGUE_SCHEMA,
            snapshot_every: snapshotEvery,
            capture_iterations: captures,
            stratum: SNAPSHOT_LEAGUE_STRATUM,
            opponent_schedule_seed: plan.opponent_schedule_seed,
          },
        }
      : {}),
    ...(punishMargin !== null ? { opponent_mix: opponentMix, punish_margin: punishMargin } : {}),
    ...(punishVariant !== null ? { punish_variant: punishVariant } : {}),
    ...(spellTradeWeight !== null ? { spell_trade_weight: spellTradeWeight } : {}),
    ...(arrowsBranchRows ? { arrows_branch_rows: true } : {}),
    started_at: new Date().toISOString(),
    iterations: [],
    stop_reason: null,
  };
  if (initialCheckpoint) {
    status.initial_checkpoint = initialCheckpoint;
    status.initial_checkpoint_sha256 = sha256File(initialCheckpoint);
  }
  const armStarted = Date.now();
  let checkpoint = initialCheckpoint ?? parentCheckpoint;
  let model = parentModel;
  const firstIteration = Number(args["start-iteration"] ?? 0);
  if (firstIteration > 0) {
    // Resume after an interrupted run from the last completed iteration.
    const previous = JSON.parse(fs.readFileSync(statusPath, "utf8"));
    const completed = previous.iterations.find((record) => record.iteration === firstIteration - 1);
    if (!completed?.checkpoint || sha256File(completed.checkpoint) !== completed.checkpoint_sha256) {
      throw new Error(`cannot resume: iteration ${firstIteration - 1} is not complete and verified`);
    }
    if ((previous.opponent_mix ?? "plan") !== opponentMix ||
        (previous.punish_margin ?? null) !== punishMargin ||
        (previous.punish_variant ?? null) !== punishVariant ||
        JSON.stringify(previous.snapshot_league ?? null) !== JSON.stringify(status.snapshot_league ?? null)) {
      throw new Error("cannot resume: the opponent mix or snapshot settings differ from the interrupted run");
    }
    if ((previous.opportunity_card_weight ?? 1) !== status.opportunity_card_weight ||
        (previous.opportunity_card_weight_classes ?? "both") !== opportunityCardWeightClasses ||
        (previous.fireball_aim_diagnostics ?? false) !== fireballAimDiagnostics) {
      throw new Error("cannot resume: the opportunity weight or aim settings differ from the interrupted run");
    }
    if ((previous.card_entropy_bonus ?? 0) !== status.card_entropy_bonus) {
      throw new Error("cannot resume: the card entropy bonus differs from the interrupted run");
    }
    if ((previous.spell_trade_weight ?? null) !== spellTradeWeight) {
      throw new Error("cannot resume: the spell trade weight differs from the interrupted run");
    }
    if ((previous.arrows_branch_rows ?? false) !== arrowsBranchRows) {
      throw new Error("cannot resume: the counterfactual Arrows rows setting differs from the interrupted run");
    }
    status.iterations = previous.iterations.filter((record) => record.iteration < firstIteration);
    status.resumed_at_iteration = firstIteration;
    checkpoint = completed.checkpoint;
    model = completed.model;
    // Outputs of the interrupted iteration are incomplete by definition (the
    // status never accepted them); keep them aside rather than mixing them in.
    for (let iteration = firstIteration; iteration < iterations; iteration += 1) {
      const stale = path.join(workDir, `iter${iteration}`);
      if (fs.existsSync(stale)) {
        let suffix = 1;
        while (fs.existsSync(`${stale}.interrupted-${suffix}`)) {
          suffix += 1;
        }
        fs.renameSync(stale, `${stale}.interrupted-${suffix}`);
      }
    }
  }
  // Test and smoke hook: stop like an interrupted run once this iteration is
  // accepted, leaving the status without a stop reason.
  const interruptAfter = args["interrupt-after-iteration"] === undefined
    ? null
    : Number(args["interrupt-after-iteration"]);
  for (let iteration = firstIteration; iteration < iterations; iteration += 1) {
    const iterationDir = path.join(workDir, `iter${iteration}`);
    const episodesDir = episodesRoot
      ? path.join(episodesRoot, arm, `iter${iteration}`)
      : path.join(iterationDir, "episodes");
    const refreshArgs = {
      plan, iteration, pairsPerIteration, captures, parentModel,
      parentModelSha256: status.parent_model_sha256, records: status.iterations, workDir,
    };
    const refresh = snapshotLeague ? deriveSnapshotLeagueRefresh(refreshArgs) : null;
    const collection = await collect({
      plan,
      iteration,
      pairsPerIteration,
      modelPath: model,
      cadence,
      outDir: episodesDir,
      workers,
      out: path.join(iterationDir, "collection.json"),
      rewardVersion,
      snapshotLeague: refresh,
      fireballAimOut: fireballAimDiagnostics ? path.join(iterationDir, "fireball-aim.json") : null,
      punishMargin,
      punishVariant,
      spellTradeWeight,
      arrowsBranchRows,
    });
    const record = {
      iteration,
      input_model_sha256: sha256File(model),
      collection_wall_seconds: collection.wall_seconds,
      rollout_worker_seconds: collection.rollout_worker_seconds,
      environment_ticks: collection.environment_ticks,
      rows: collection.rows,
      play_rows: collection.play_rows,
      sampled_score: collection.sampled_play_summary.score,
      sampled_successful_deployments_per_game: collection.sampled_play_summary.successful_deployments_per_game,
    };
    if (fireballAimDiagnostics) {
      const aimPath = path.join(iterationDir, "fireball-aim.json");
      const aim = JSON.parse(fs.readFileSync(aimPath, "utf8"));
      record.fireball_aim = { totals: aim.totals, global_class_mismatches: aim.global_class_mismatches, sha256: sha256File(aimPath) };
    }
    if (snapshotLeague) {
      // Accept the refresh only if its recorded picks re-derive from disk.
      const problems = snapshotLeagueCollectionProblems(collection, deriveSnapshotLeagueRefresh(refreshArgs));
      record.collection_sha256 = sha256File(path.join(iterationDir, "collection.json"));
      record.snapshot_league = snapshotLeagueRecord(refresh);
      if (problems.length > 0) {
        status.stop_reason = `instrument: snapshot league check failed in iteration ${iteration}: ${problems[0]}`;
        status.iterations.push(record);
        break;
      }
    }
    if (spellTradeWeight !== null) {
      const trade = collection.spell_trade_summary;
      record.spell_trade = {
        term_per_game: trade.term_per_game,
        casts_per_game: trade.casts_per_game,
        good_per_game: trade.good_per_game,
        casts: Object.fromEntries(SPELL_TRADE_SPELLS.map((spellId) => [spellId, trade.by_spell[spellId].casts])),
        good: Object.fromEntries(SPELL_TRADE_SPELLS.map((spellId) => [spellId, trade.by_spell[spellId].good])),
      };
    }
    if (arrowsBranchRows) {
      record.arrows_branch = collection.arrows_branch_summary;
      if (collection.arrows_branch_summary.illegal_attempts > 0) {
        status.stop_reason = `instrument: ${collection.arrows_branch_summary.illegal_attempts} illegal attempts in ` +
          `Arrows branch games in iteration ${iteration}`;
        status.iterations.push(record);
        break;
      }
    }
    if (punishMargin !== null) {
      record.punisher_casts = Object.fromEntries(STACK_PUNISHER_SPELLS.map((spellId) =>
        [spellId, collection.episodes.reduce((sum, episode) => sum + episode.punisher_casts[spellId], 0)]));
      const illegal = collection.episodes.reduce((sum, episode) => sum + episode.punisher_illegal_attempts, 0);
      if (illegal > 0) {
        status.stop_reason = `instrument: ${illegal} illegal stack punisher casts in iteration ${iteration}`;
        status.iterations.push(record);
        break;
      }
    }
    const deployments = collection.episodes.reduce((sum, episode) => sum + episode.successful_deployments, 0);
    if (deployments === 0) {
      status.stop_reason = `collapse: zero successful deployments in iteration ${iteration}`;
      status.iterations.push(record);
      break;
    }
    const nextCheckpoint = path.join(iterationDir, "checkpoint.pt");
    const learnerStarted = Date.now();
    const train = python(trainIterationArguments({
      checkpoint,
      parentCheckpoint,
      collection: path.join(iterationDir, "collection.json"),
      cadence,
      arm,
      iteration,
      out: nextCheckpoint,
      metricsOut: path.join(iterationDir, "learner-metrics.json"),
      learningRate,
      lossMode,
      cardKlCoefficient,
      cardKlRows,
      decomposeEvery,
      torchSeed,
      rewardVersion,
      warmStart: Boolean(initialCheckpoint) && iteration === 0,
      opportunityCardWeight,
      opportunityCardWeightClasses,
      cardEntropyBonus,
    }), logPath);
    record.learner_wall_seconds = (Date.now() - learnerStarted) / 1000;
    if (train.status !== 0) {
      status.stop_reason = `learner failed in iteration ${iteration}: ${(train.stderr ?? "").split("\n").filter(Boolean).at(-1)}`;
      status.iterations.push(record);
      break;
    }
    if (pruneEpisodes) {
      record.episodes_pruned = pruneEpisodeBodies(episodesDir, path.join(iterationDir, "episode-headers"));
    }
    const nextModel = path.join(iterationDir, "model.json");
    const exported = python([
      "export", "--checkpoint", nextCheckpoint, "--out", nextModel,
      "--model-id", `edger_v2_cadence_diagnostic_${arm}_iter${iteration}`,
    ], logPath);
    if (exported.status !== 0) {
      throw new Error(`export failed: ${exported.stderr}`);
    }
    if (probes.length > 0) {
      const probe = python([
        "probe", "--checkpoint", nextCheckpoint, "--parent", parentCheckpoint,
        "--probes", ...probes, "--out", path.join(iterationDir, "probe-drift.json"),
      ], logPath);
      if (probe.status !== 0) {
        throw new Error(`probe failed: ${probe.stderr}`);
      }
    }
    if (heldout) {
      const held = python([
        "heldout", "--checkpoint", nextCheckpoint, "--parent", parentCheckpoint,
        "--dataset", heldout, "--out", path.join(iterationDir, "heldout.json"),
      ], logPath);
      if (held.status !== 0) {
        throw new Error(`held-out evaluation failed: ${held.stderr}`);
      }
      record.opportunity_capture = heldoutCaptureRecord(
        JSON.parse(fs.readFileSync(path.join(iterationDir, "heldout.json"), "utf8")),
      );
    }
    record.checkpoint = nextCheckpoint;
    record.checkpoint_sha256 = sha256File(nextCheckpoint);
    record.model = nextModel;
    record.model_sha256 = sha256File(nextModel);
    record.iteration_wall_seconds = (Date.now() - armStarted) / 1000;
    status.iterations.push(record);
    writeJson(statusPath, status);
    checkpoint = nextCheckpoint;
    model = nextModel;
    if (interruptAfter === iteration) {
      console.log(JSON.stringify({ arm, interrupted_after_iteration: iteration }));
      process.exitCode = 75;
      return;
    }
    if (iteration === firstIteration) {
      const projectedMinutes = ((Date.now() - armStarted) / 60_000) * (iterations - firstIteration);
      status.projected_minutes_after_first_iteration = projectedMinutes;
      if (projectedMinutes > budgetMinutes) {
        status.stop_reason = `budget: projected ${projectedMinutes.toFixed(1)} minutes exceeds ${budgetMinutes}`;
        break;
      }
    }
  }
  if (heldout) {
    // Held-out Fireball capture below the parent's is a diagnostic failure,
    // reported rather than stopping the arm.
    status.capture_below_parent_iterations = status.iterations
      .filter((record) => record.opportunity_capture?.capture_rate_below_parent === true)
      .map((record) => record.iteration);
    status.capture_diagnostic = status.capture_below_parent_iterations.length > 0 ? "failed" : "passed";
  }
  status.finished_at = new Date().toISOString();
  status.wall_seconds = (Date.now() - armStarted) / 1000;
  status.final_checkpoint = checkpoint;
  status.final_model = model;
  status.stop_reason ??= "completed";
  writeJson(statusPath, status);
  console.log(JSON.stringify({ arm, stop_reason: status.stop_reason, final_model: model }));
}

// ---------------------------------------------------------------------------
// Conversion of a train-arm collection to production training episodes
//
// The production learner (edger-dataset.mjs cache, edger-v2-training.py
// vtrace) reads edger_training_episode_v1 episodes, while train-arm keeps
// compact cadence trajectories whose bodies may be pruned. Conversion
// regenerates every game from the collection's recorded model, seed, side and
// opponent, refuses any game whose body differs from the recorded header, and
// requires the production derivation to reproduce every cadence row exactly.
// Episode IDs hash the whole episode, policy and collector labels included,
// and the IDs fix the production split and order; the labels are therefore
// constants here, never arguments.

export const CADENCE_CONVERSION_SCHEMA = "edger_v2_cadence_conversion_v1";
export const CADENCE_CONVERSION_COLLECTOR = "edger_v2_cadence_conversion_v1";

function sameValues(left, right) {
  if (!left || !right || left.length !== right.length) {
    return false;
  }
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }
  return true;
}

export function denseCadenceBoard(row, size) {
  const board = new Array(size).fill(0);
  row.board_indices.forEach((cell, index) => {
    board[cell] = row.board_values[index];
  });
  return board;
}

// Names of the fields in which a production decision sample differs from the
// cadence row it must reproduce; empty when they agree exactly.
export function cadenceRowMismatches(sample, row, { actor, opponent }) {
  const fields = [];
  const check = (name, same) => {
    if (!same) {
      fields.push(name);
    }
  };
  check("tick", sample.tick === row.tick);
  check("actor", sample.actor === actor);
  check("opponent_stratum", sample.opponent_stratum === opponent);
  check("delay_ticks", sample.delay_ticks === row.delay_ticks);
  check("card_index", sample.selected.card_index === row.card_index);
  check("placement_index", sample.selected.placement_index === row.placement_index);
  check("delay_index", sample.selected.delay_index === row.delay_index);
  check("behavior_log_probability", sample.behavior_log_probability === row.behavior_log_probability);
  check("vtrace_eligible", sample.vtrace_eligible === true);
  check("reward", sample.reward === row.reward);
  check("discounted_return", sample.discounted_return === row.discounted_return);
  check("board", sameValues(sample.board, denseCadenceBoard(row, sample.board.length)));
  check("global", sameValues(sample.global, row.global));
  check("card_mask", sameValues(sample.legal_masks.card, row.card_mask));
  check("placement_mask", sameValues(
    sample.legal_masks.placement.flatMap((value, cell) => (value ? [cell] : [])),
    row.placement_legal,
  ));
  // Cadence trajectories carry no delay mask: every delay bin is legal.
  check("delay_mask", sample.legal_masks.delay.every((value) => value === 1));
  return fields;
}

export function cadenceTrainingEpisode({ item, match, model }) {
  const opponentActor = item.candidate_actor === "blue" ? "red" : "blue";
  return createTrainingEpisode({
    seed: item.seed,
    initialCardState: match.replay.initial_card_state,
    actions: match.replay.actions,
    events: match.replay.events,
    result: match.replay.result,
    finalStateHash: match.final_state_hash,
    actionSpaceVersion: model.action_space_version,
    policies: {
      [item.candidate_actor]: {
        policy_id: model.model_id,
        checkpoint_id: model.training?.checkpoint_id ?? null,
        behavior_probabilities: "known",
      },
      [opponentActor]: { policy_id: item.opponent, behavior_probabilities: "unknown" },
    },
    source: { kind: "simulator", collector: CADENCE_CONVERSION_COLLECTOR },
    decisions: match.rows.map((row) => ({
      tick: row.tick,
      actor: item.candidate_actor,
      action: row.action,
      delay_ticks: row.delay_ticks,
      behavior_log_probability: row.behavior_log_probability,
      opponent_stratum: item.opponent,
    })),
  });
}

function conversionFailure(message, report) {
  const error = new Error(message);
  error.report = report;
  return error;
}

export function convertCadenceCollection({ collectionPath, headersDir = null, store, manifestOut }) {
  const started = performance.now();
  const collection = JSON.parse(fs.readFileSync(collectionPath, "utf8"));
  if (collection.schema_version !== "edger_v2_cadence_collection_v1") {
    throw new Error(`${collectionPath} is not a cadence collection`);
  }
  // Snapshot league games replay a model opponent the production derivation
  // does not know, and carry metadata it does not keep.
  if (collection.opponent_mix || collection.episodes.some((episode) => episode.opponent_model_sha256)) {
    throw new Error(`${collectionPath} holds snapshot league games; convert-collection does not support them`);
  }
  // The production derivation knows no spell trade term.
  if ("spell_trade_weight" in collection) {
    throw new Error(`${collectionPath} holds spell trade rewards; convert-collection does not support them`);
  }
  // Nor counterfactual Arrows rows, which only the cadence learner reads.
  if ("arrows_branch_rows" in collection) {
    throw new Error(`${collectionPath} holds counterfactual Arrows rows; convert-collection does not support them`);
  }
  // The production derivation computes reward v1 only.
  const collectionReward = collection.reward_version ?? EDGER_V2_CADENCE_REWARD_VERSION;
  if (collectionReward !== EDGER_V2_CADENCE_REWARD_VERSION) {
    throw new Error(`${collectionPath} uses ${collectionReward}; convert-collection supports ${EDGER_V2_CADENCE_REWARD_VERSION} only`);
  }
  const modelSha256 = sha256File(collection.model);
  const report = {
    schema_version: CADENCE_CONVERSION_SCHEMA,
    collector: CADENCE_CONVERSION_COLLECTOR,
    collection: path.resolve(collectionPath),
    collection_sha256: sha256File(collectionPath),
    iteration: collection.iteration,
    cadence: collection.cadence,
    model: collection.model,
    model_sha256: modelSha256,
    recorded_model_sha256: collection.model_sha256,
    headers_dir: headersDir ? path.resolve(headersDir) : null,
    store: path.resolve(store),
    passed: false,
    episodes: [],
  };
  if (modelSha256 !== collection.model_sha256) {
    throw conversionFailure(`collecting model ${collection.model} differs from the collection's recorded SHA-256`, report);
  }
  const model = validateEdgerV2PolicyModel(JSON.parse(fs.readFileSync(collection.model, "utf8")));
  if ((collection.action_space_version ?? EDGER_V2_ACTION_SPACE_VERSION) !== model.action_space_version) {
    throw conversionFailure("model and collection action spaces differ", report);
  }
  const uris = [];
  for (const item of [...collection.episodes].sort((left, right) => left.match_index - right.match_index)) {
    const headerPath = headersDir ? path.join(headersDir, `${item.episode_id}.json`) : item.header;
    const header = JSON.parse(fs.readFileSync(headerPath, "utf8"));
    const recorded = {
      episode_id: item.episode_id,
      seed: item.seed,
      candidate_actor: item.candidate_actor,
      opponent: item.opponent,
      cadence: collection.cadence,
      mode: "sample",
      model_sha256: collection.model_sha256,
    };
    const headerProblems = Object.entries(recorded).filter(([key, value]) => header[key] !== value).map(([key]) => key);
    if ((header.action_space_version ?? EDGER_V2_ACTION_SPACE_VERSION) !== model.action_space_version) {
      headerProblems.push("action_space_version");
    }
    if (headerProblems.length > 0) {
      throw conversionFailure(`${item.episode_id}: header disagrees with the collection on ${headerProblems.join(", ")}`, report);
    }
    const match = runEdgerV2CadenceMatch({
      seed: item.seed,
      candidateActor: item.candidate_actor,
      model,
      cadence: collection.cadence,
      opponentBotId: item.opponent,
      edgerBotModel: EDGER_RETIRED_V1_MODEL,
      mode: "sample",
      recordRows: true,
      returnReplay: true,
    });
    const bodySha256 = encodeCadenceEpisode({ rows: match.rows, meta: {} }).header.body_sha256;
    if (bodySha256 !== header.body_sha256 || match.rows.length !== header.rows) {
      throw conversionFailure(`${item.episode_id}: regenerated body differs from the recorded header`, report);
    }
    const episode = cadenceTrainingEpisode({ item, match, model });
    const stored = storeTrainingEpisode({ episode, store, verifyReplay: true });
    uris.push(stored.uri);
    const samples = deriveDecisionSequence(episode).samples;
    const mismatchedRows = [];
    const fieldCounts = {};
    match.rows.forEach((row, index) => {
      const fields = index < samples.length
        ? cadenceRowMismatches(samples[index], row, { actor: item.candidate_actor, opponent: item.opponent })
        : ["missing"];
      if (fields.length > 0) {
        mismatchedRows.push(index);
        fields.forEach((field) => {
          fieldCounts[field] = (fieldCounts[field] ?? 0) + 1;
        });
      }
    });
    report.episodes.push({
      match_index: item.match_index,
      cadence_episode: item.episode_id,
      body_sha256: bodySha256,
      episode_id: episode.episode_id,
      split: splitForEpisodeId(episode.episode_id),
      rows: match.rows.length,
      derived_samples: samples.length,
      row_mismatches: mismatchedRows.length + Math.max(0, samples.length - match.rows.length),
      mismatched_fields: fieldCounts,
    });
  }
  report.rows = report.episodes.reduce((sum, episode) => sum + episode.rows, 0);
  report.row_mismatches = report.episodes.reduce((sum, episode) => sum + episode.row_mismatches, 0);
  report.splits = { train: 0, validation: 0, test: 0 };
  report.split_rows = { train: 0, validation: 0, test: 0 };
  for (const episode of report.episodes) {
    report.splits[episode.split] += 1;
    report.split_rows[episode.split] += episode.rows;
  }
  report.wall_seconds = (performance.now() - started) / 1000;
  if (report.row_mismatches > 0) {
    throw conversionFailure(`${report.row_mismatches} derived rows differ from the cadence rows`, report);
  }
  const manifest = buildDatasetManifest({ episodeUris: uris });
  const converted = report.episodes.map((episode) => episode.episode_id).sort();
  if (!sameValues(manifest.shards.map((shard) => shard.episode_id), converted)) {
    throw conversionFailure("manifest shards differ from the converted episodes", report);
  }
  writeDatasetManifest(manifestOut, manifest);
  report.passed = true;
  report.manifest = path.resolve(manifestOut);
  report.manifest_sha256 = sha256File(manifestOut);
  report.manifest_hash = manifest.manifest_hash;
  report.wall_seconds = (performance.now() - started) / 1000;
  return report;
}

async function commandConvertCollection(args) {
  const manifestOut = required(args, "manifest-out");
  const reportOut = args["report-out"] ?? `${manifestOut}.conversion.json`;
  if (fs.existsSync(manifestOut) || fs.existsSync(reportOut)) {
    throw new Error(`conversion output already exists: ${fs.existsSync(manifestOut) ? manifestOut : reportOut}`);
  }
  let report;
  try {
    report = convertCadenceCollection({
      collectionPath: required(args, "collection"),
      headersDir: args.headers ?? null,
      store: required(args, "store"),
      manifestOut,
    });
  } catch (error) {
    if (error.report) {
      // A failed check leaves no manifest, only the report that explains it.
      writeJson(`${reportOut}.failed`, { ...error.report, error: error.message });
    }
    throw error;
  }
  writeJson(reportOut, report);
  console.log(JSON.stringify({
    episodes: report.episodes.length,
    rows: report.rows,
    row_mismatches: report.row_mismatches,
    splits: report.splits,
    manifest_hash: report.manifest_hash,
    wall_seconds: report.wall_seconds,
  }));
}

async function commandSummarize(args) {
  const inputs = Object.fromEntries(asList(required(args, "condition")).map((entry) => {
    const [label, filePath] = entry.split("=");
    return [label, JSON.parse(fs.readFileSync(filePath, "utf8"))];
  }));
  const contrasts = {};
  for (const entry of asList(args.contrast)) {
    const [name, pair] = entry.split("=");
    const [treatment, control] = pair.split(",");
    contrasts[name] = {
      treatment,
      control,
      ...pairedContrast(inputs[treatment].results, inputs[control].results),
    };
  }
  writeJson(required(args, "out"), {
    schema_version: "edger_v2_cadence_summary_v1",
    conditions: Object.fromEntries(Object.entries(inputs).map(([label, input]) => [label, {
      model: input.model,
      model_sha256: input.model_sha256,
      cadence: input.cadence,
      opponent: input.opponent,
      ...input.summary,
    }])),
    contrasts,
  });
}

// ---------------------------------------------------------------------------
// Spell trade iteration-0 check (twelfth comparison)

const EPISODE_ARRAY_TYPES = Object.freeze({ Int32Array, Int16Array, Uint16Array, Uint8Array, Float32Array, Float64Array });
export const SPELL_TRADE_CHECK_SCHEMA = "edger_v2_spell_trade_iteration_zero_check_v1";
export const SPELL_TRADE_CHECK_TOLERANCE = 1e-9;
const SPELL_TRADE_HEADER_KEYS = new Set(["body_sha256", "spell_trade_weight", "spell_trade"]);
const SPELL_TRADE_EPISODE_KEYS = ["seed", "candidate_actor", "opponent", "rows", "play_rows", "tick", "candidate_point",
  "successful_deployments", "action_stream_hash", "final_state_hash"];

// A cadence episode (encodeCadenceEpisode): its header, and each array as its
// raw bytes and typed values. The body must match the header's checksum.
export function readCadenceEpisode(headerPath) {
  const header = JSON.parse(fs.readFileSync(headerPath, "utf8"));
  const bodyPath = headerPath.replace(/\.json$/, ".bin");
  if (!fs.existsSync(bodyPath)) {
    throw new Error(`${bodyPath} is missing; the check needs unpruned episode bodies`);
  }
  const body = fs.readFileSync(bodyPath);
  if (createHash("sha256").update(body).digest("hex") !== header.body_sha256) {
    throw new Error(`${bodyPath} does not match its header's checksum`);
  }
  const arrays = {};
  for (const [name, spec] of Object.entries(header.arrays)) {
    const ArrayType = EPISODE_ARRAY_TYPES[spec.dtype];
    if (!ArrayType) {
      throw new Error(`${headerPath}: unknown array type ${spec.dtype}`);
    }
    const bytes = body.subarray(spec.offset, spec.offset + spec.length * ArrayType.BYTES_PER_ELEMENT);
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    arrays[name] = { bytes, values: new ArrayType(copy) };
  }
  return { header, arrays };
}

// The change a treatment's terms make to each row's discounted return:
// dG_j = tau_j + gamma^interval_j * dG_(j+1), with dG = 0 after the last row.
// A row's interval runs to the next row's tick, the last row's to the match's
// last tick + 1, and is at least 1 tick (assignDecisionRewards).
export function spellTradeReturnChanges({ terms, ticks, resultTick, perTickGamma }) {
  const changes = new Array(terms.length).fill(0);
  let next = 0;
  let nextTick = resultTick + 1;
  for (let index = terms.length - 1; index >= 0; index -= 1) {
    next = terms[index] + perTickGamma ** Math.max(1, nextTick - ticks[index]) * next;
    changes[index] = next;
    nextTick = ticks[index];
  }
  return changes;
}

// The design's built-in check on iteration 0 (owner-corrected December 15,
// 2026): arm B's games equal arm A's; B's collection equals A's in every field
// but rewards and discounted returns; B's reward is A's plus the term on each
// row that casts a spell and A's elsewhere; B's return is A's plus dG on every
// row (spellTradeReturnChanges), so earlier rows carry later terms. Rewards
// and returns are compared to SPELL_TRADE_CHECK_TOLERANCE; everything else
// byte for byte.
export function spellTradeIterationZeroCheck({ control, treatment, tolerance = SPELL_TRADE_CHECK_TOLERANCE }) {
  const a = JSON.parse(fs.readFileSync(control, "utf8"));
  const b = JSON.parse(fs.readFileSync(treatment, "utf8"));
  const problems = [];
  const problem = (message) => {
    problems.push(message);
  };
  const weight = b.spell_trade_weight;
  const weighted = typeof weight === "number" && weight > 0 && !("spell_trade_weight" in a);
  if ("spell_trade_weight" in a) {
    problem("the control collection records a spell trade weight");
  }
  if (!(typeof weight === "number" && weight > 0)) {
    problem("the treatment collection records no spell trade weight > 0");
  }
  for (const key of ["schema_version", "iteration", "cadence", "reward_version", "action_space_version", "model_sha256",
    "sampling_temperature", "rows", "play_rows", "environment_ticks"]) {
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) {
      problem(`collections differ in ${key}`);
    }
  }
  const byId = (collection) => new Map(collection.episodes.map((episode) => [episode.episode_id, episode]));
  const left = byId(a);
  const right = byId(b);
  if (left.size !== right.size || [...left.keys()].some((id) => !right.has(id))) {
    problem("collections hold different episodes");
  }
  const totals = {
    episodes: 0, rows: 0, cast_rows: 0, landed_casts: 0, good_casts: 0,
    earlier_rows_with_later_terms: 0, max_reward_error: 0, max_return_error: 0, term_sum: 0,
  };
  for (const [id, episodeA] of left) {
    const episodeB = right.get(id);
    if (!episodeB) {
      continue;
    }
    totals.episodes += 1;
    for (const key of SPELL_TRADE_EPISODE_KEYS) {
      if (JSON.stringify(episodeA[key]) !== JSON.stringify(episodeB[key])) {
        problem(`${id}: episodes differ in ${key}`);
      }
    }
    const readA = readCadenceEpisode(episodeA.header);
    const readB = readCadenceEpisode(episodeB.header);
    const headerKeys = new Set([...Object.keys(readA.header), ...Object.keys(readB.header)]);
    for (const key of headerKeys) {
      if (!SPELL_TRADE_HEADER_KEYS.has(key) && JSON.stringify(readA.header[key]) !== JSON.stringify(readB.header[key])) {
        problem(`${id}: headers differ in ${key}`);
      }
    }
    for (const name of Object.keys(readA.arrays)) {
      if (name !== "reward" && name !== "discounted_return" && !readA.arrays[name].bytes.equals(readB.arrays[name].bytes)) {
        problem(`${id}: bodies differ in ${name}`);
      }
    }
    if (!weighted) {
      continue;
    }
    if ("spell_trade_weight" in readA.header || readB.header.spell_trade_weight !== weight || !readB.header.spell_trade) {
      problem(`${id}: the episode headers do not record the collections' spell trade weights`);
      continue;
    }
    const rows = readA.header.rows;
    const cardIndex = readA.arrays.card_index.values;
    const terms = new Array(rows).fill(0);
    const casts = readB.header.spell_trade.casts;
    const spellRows = [];
    for (let index = 0; index < rows; index += 1) {
      if (SPELL_TRADE_SPELLS.includes(EDGER_V2_CARD_ACTIONS[cardIndex[index]])) {
        spellRows.push(index);
      }
    }
    if (JSON.stringify(casts.map((cast) => cast.row_index)) !== JSON.stringify(spellRows)) {
      problem(`${id}: the recorded casts are not the rows that cast a spell`);
    }
    for (const cast of casts) {
      if (EDGER_V2_CARD_ACTIONS[cardIndex[cast.row_index]] !== cast.card_id ||
          cast.term !== spellTradeTerm(weight, cast.landed ? cast.troop_value : 0, cast.card_id)) {
        problem(`${id}: cast at row ${cast.row_index} does not carry its term`);
      }
      terms[cast.row_index] = cast.term;
      totals.cast_rows += 1;
      totals.landed_casts += cast.landed ? 1 : 0;
      totals.good_casts += cast.landed && cast.troop_value >= CARD_STATS[cast.card_id].cost ? 1 : 0;
      totals.term_sum += cast.term;
    }
    const changes = spellTradeReturnChanges({
      terms,
      ticks: readA.arrays.tick.values,
      resultTick: readA.header.result.tick,
      perTickGamma: readA.header.per_tick_gamma,
    });
    const rewardA = readA.arrays.reward.values;
    const rewardB = readB.arrays.reward.values;
    const returnA = readA.arrays.discounted_return.values;
    const returnB = readB.arrays.discounted_return.values;
    for (let index = 0; index < rows; index += 1) {
      totals.max_reward_error = Math.max(totals.max_reward_error, Math.abs(rewardB[index] - (rewardA[index] + terms[index])));
      totals.max_return_error = Math.max(totals.max_return_error, Math.abs(returnB[index] - (returnA[index] + changes[index])));
      if (terms[index] === 0 && changes[index] !== 0) {
        totals.earlier_rows_with_later_terms += 1;
      }
      if (terms[index] === 0 && rewardB[index] !== rewardA[index]) {
        problem(`${id}: row ${index} casts no spell, but its reward changed`);
      }
    }
    totals.rows += rows;
  }
  if (!(totals.max_reward_error <= tolerance)) {
    problem(`rewards differ from control + term by up to ${totals.max_reward_error}`);
  }
  if (!(totals.max_return_error <= tolerance)) {
    problem(`returns differ from control + discounted terms by up to ${totals.max_return_error}`);
  }
  return {
    schema_version: SPELL_TRADE_CHECK_SCHEMA,
    control: path.resolve(control),
    control_sha256: sha256File(control),
    treatment: path.resolve(treatment),
    treatment_sha256: sha256File(treatment),
    spell_trade_weight: weight ?? null,
    tolerance,
    ...totals,
    problems: problems.slice(0, 50),
    problem_count: problems.length,
    passed: problems.length === 0,
  };
}

async function commandSpellTradeCheck(args) {
  const report = spellTradeIterationZeroCheck({ control: required(args, "control"), treatment: required(args, "treatment") });
  if (args.out) {
    writeJson(args.out, report);
  }
  console.log(JSON.stringify({ passed: report.passed, episodes: report.episodes, cast_rows: report.cast_rows,
    earlier_rows_with_later_terms: report.earlier_rows_with_later_terms, max_reward_error: report.max_reward_error,
    max_return_error: report.max_return_error, problems: report.problems.slice(0, 5) }));
  if (!report.passed) {
    process.exitCode = 1;
  }
}

const COMMANDS = {
  seeds: commandSeeds,
  "replicate-seeds": commandReplicateSeeds,
  "selection-seeds": commandSelectionSeeds,
  evaluate: commandEvaluate,
  "fireball-branch": commandFireballBranch,
  "arrows-branch": commandArrowsBranch,
  "lane-mirror": commandLaneMirror,
  probe: commandProbe,
  collect: commandCollect,
  "train-arm": commandTrainArm,
  summarize: commandSummarize,
  diagnostics: commandDiagnostics,
  "convert-collection": commandConvertCollection,
  "spell-trade-check": commandSpellTradeCheck,
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const command = COMMANDS[args._[0]];
  if (!command) {
    console.error(`usage: edger-v2-cadence-experiment.mjs <${Object.keys(COMMANDS).join("|")}> ...`);
    process.exit(2);
  }
  command(args).catch((error) => {
    console.error(error instanceof Error ? error.stack : error);
    process.exit(1);
  });
}
