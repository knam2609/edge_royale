import fs from "node:fs";
import { EDGER_FULL_GRID_ACTION_SPACE_VERSION } from "../src/ai/v2/observation.js";
import os from "node:os";
import path from "node:path";
import { parentPort } from "node:worker_threads";

import { validateEdgerV2PolicyModel } from "../src/ai/v2/policy.js";
import {
  EDGER_V2_CADENCE_REWARD_VERSION,
  encodeCadenceEpisode,
  runEdgerV2CadenceMatch,
} from "./edger-v2-cadence-core.mjs";
import { EDGER_RETIRED_V1_MODEL } from "./edger-harness-opponents.mjs";
import { punishMarginFromRecord } from "./edger-stack-punisher.mjs";

const models = new Map();

function loadModel(modelPath) {
  if (!models.has(modelPath)) {
    models.set(
      modelPath,
      validateEdgerV2PolicyModel(JSON.parse(fs.readFileSync(modelPath, "utf8"))),
    );
  }
  return models.get(modelPath);
}

// One game of a Fireball capture-value branch set (ninth comparison, Stage 1):
// the unforced game, which must reproduce its recorded hashes, then one
// forced game per opportunity class whose first decision did not capture.
function matchSummary(match) {
  return {
    candidate_point: match.candidate_point,
    winner: match.winner,
    reason: match.reason,
    tick: match.tick,
    score: match.score,
    action_stream_hash: match.action_stream_hash,
    final_state_hash: match.final_state_hash,
  };
}

export function runFireballBranchSpec(spec) {
  const wallStarted = performance.now();
  const model = loadModel(spec.model_path);
  const game = {
    seed: spec.seed,
    candidateActor: spec.candidate_actor,
    model,
    cadence: spec.cadence,
    opponentBotId: spec.opponent,
    edgerBotModel: EDGER_RETIRED_V1_MODEL,
  };
  const own = runEdgerV2CadenceMatch({ ...game, fireballOpportunityLog: true });
  const output = {
    spec_id: spec.spec_id,
    pair_id: spec.pair_id,
    match_index: spec.match_index ?? null,
    seed: spec.seed,
    candidate_actor: spec.candidate_actor,
    opponent: spec.opponent,
    own: matchSummary(own),
    identity: own.action_stream_hash === spec.expected_action_stream_hash &&
      own.final_state_hash === spec.expected_final_state_hash &&
      own.candidate_point === spec.expected_candidate_point,
    classes: {},
  };
  if (output.identity) {
    for (const [category, first] of Object.entries(own.fireball_opportunities)) {
      if (first === null) {
        output.classes[category] = { opportunity: false };
        continue;
      }
      output.classes[category] = { opportunity: true, first, branched: !first.own_captures };
      if (first.own_captures) {
        continue;
      }
      const branch = runEdgerV2CadenceMatch({
        ...game,
        forcedFireball: { decision_index: first.decision_index, category },
      });
      if (!branch.forced_fireball) {
        throw new Error(`forced ${category} decision ${first.decision_index} was never reached`);
      }
      output.classes[category].forced = {
        ...matchSummary(branch),
        cast: branch.forced_fireball,
        delta: branch.candidate_point - own.candidate_point,
      };
    }
  }
  output.wall_seconds = (performance.now() - wallStarted) / 1000;
  return output;
}

// One game of an Arrows branch set (thirteenth comparison,
// docs/EDGER_ARROWS_BRANCH_EVALUATION.md): the unforced game, which must
// reproduce its recorded hashes and point, then, unless the spec is own-only
// or the model already cast there, one forced game at the first decision
// where its own Arrows tile is forecast at 4 elixir or more.
export function runArrowsBranchSpec(spec) {
  const wallStarted = performance.now();
  const model = loadModel(spec.model_path);
  const game = {
    seed: spec.seed,
    candidateActor: spec.candidate_actor,
    model,
    cadence: spec.cadence,
    opponentBotId: spec.opponent,
    edgerBotModel: EDGER_RETIRED_V1_MODEL,
  };
  const own = runEdgerV2CadenceMatch({ ...game, arrowsOpportunityLog: true });
  const opportunity = own.arrows_opportunity;
  const output = {
    spec_id: spec.spec_id,
    pair_id: spec.pair_id,
    match_index: spec.match_index ?? null,
    seed: spec.seed,
    candidate_actor: spec.candidate_actor,
    opponent: spec.opponent,
    own: { ...matchSummary(own), illegal_attempts: own.stats.illegal_attempts },
    identity: own.action_stream_hash === spec.expected_action_stream_hash &&
      own.final_state_hash === spec.expected_final_state_hash &&
      own.candidate_point === spec.expected_candidate_point,
    opportunity,
    branched: false,
  };
  if (output.identity && opportunity !== null && !opportunity.own_cast && spec.own_only !== true) {
    const branch = runEdgerV2CadenceMatch({
      ...game,
      forcedArrows: {
        decision_index: opportunity.decision_index,
        tick: opportunity.tick,
        tile: opportunity.tile,
        forecast_value: opportunity.forecast_value,
      },
    });
    if (!branch.forced_arrows?.cast_played) {
      throw new Error(`forced Arrows decision ${opportunity.decision_index} was never played`);
    }
    output.branched = true;
    output.forced = {
      ...matchSummary(branch),
      illegal_attempts: branch.stats.illegal_attempts,
      cast: branch.forced_arrows,
      delta: branch.candidate_point - own.candidate_point,
    };
  }
  output.wall_seconds = (performance.now() - wallStarted) / 1000;
  return output;
}

// One game of an Arrows placebo set (fourteenth comparison, Stage 1,
// docs/EDGER_ARROWS_TRAINING_COMPARISON.md). `spec.recorded` is the
// thirteenth comparison's record of this game: its opportunity, whether it was
// branched, and the forced game's hashes, point and delay. The own game must
// reproduce the evaluation and the recorded opportunity; a branched game's
// cast game must reproduce the recorded forced game; then the placebo game
// plays Arrows at the empty tile with the cast's recorded delay.
export function runArrowsPlaceboSpec(spec) {
  const wallStarted = performance.now();
  const model = loadModel(spec.model_path);
  const recorded = spec.recorded;
  const game = {
    seed: spec.seed,
    candidateActor: spec.candidate_actor,
    model,
    cadence: spec.cadence,
    opponentBotId: spec.opponent,
    edgerBotModel: EDGER_RETIRED_V1_MODEL,
  };
  const own = runEdgerV2CadenceMatch({ ...game, arrowsOpportunityLog: true });
  const opportunity = own.arrows_opportunity;
  const output = {
    spec_id: spec.spec_id,
    pair_id: spec.pair_id,
    match_index: spec.match_index ?? null,
    seed: spec.seed,
    candidate_actor: spec.candidate_actor,
    opponent: spec.opponent,
    own: { ...matchSummary(own), illegal_attempts: own.stats.illegal_attempts },
    identity: own.action_stream_hash === spec.expected_action_stream_hash &&
      own.final_state_hash === spec.expected_final_state_hash &&
      own.candidate_point === spec.expected_candidate_point,
    opportunity,
    opportunity_identity: JSON.stringify(opportunity) === JSON.stringify(recorded.opportunity),
    recorded_branched: recorded.branched,
    branched: false,
  };
  if (output.identity && output.opportunity_identity && recorded.branched) {
    const forcedArrows = {
      decision_index: opportunity.decision_index,
      tick: opportunity.tick,
      tile: opportunity.tile,
      forecast_value: opportunity.forecast_value,
    };
    const cast = runEdgerV2CadenceMatch({ ...game, forcedArrows });
    output.cast = {
      ...matchSummary(cast),
      illegal_attempts: cast.stats.illegal_attempts,
      cast: cast.forced_arrows,
    };
    output.cast_identity = cast.forced_arrows?.cast_played === true &&
      cast.action_stream_hash === recorded.cast.action_stream_hash &&
      cast.final_state_hash === recorded.cast.final_state_hash &&
      cast.candidate_point === recorded.cast.candidate_point &&
      cast.forced_arrows.delay_ticks === recorded.cast.delay_ticks;
    if (output.cast_identity) {
      const placebo = runEdgerV2CadenceMatch({
        ...game,
        forcedArrows: { ...forcedArrows, placebo: { delay_ticks: recorded.cast.delay_ticks } },
      });
      if (!placebo.forced_arrows?.cast_played) {
        throw new Error(`placebo Arrows decision ${opportunity.decision_index} was never played`);
      }
      output.branched = true;
      output.placebo = {
        ...matchSummary(placebo),
        illegal_attempts: placebo.stats.illegal_attempts,
        cast: placebo.forced_arrows,
      };
      output.delta = cast.candidate_point - own.candidate_point;
      output.trade = cast.candidate_point - placebo.candidate_point;
      output.placebo_effect = placebo.candidate_point - own.candidate_point;
      output.delta_identity = output.delta === recorded.delta && output.trade + output.placebo_effect === output.delta;
    }
  }
  output.wall_seconds = (performance.now() - wallStarted) / 1000;
  return output;
}

export function runCadenceSpec(spec) {
  if (spec.kind === "fireball-branch") {
    return runFireballBranchSpec(spec);
  }
  if (spec.kind === "arrows-branch") {
    return runArrowsBranchSpec(spec);
  }
  if (spec.kind === "arrows-placebo") {
    return runArrowsPlaceboSpec(spec);
  }
  const wallStarted = performance.now();
  const model = loadModel(spec.model_path);
  // A model opponent (snapshot league or head-to-head); `opponent` is then
  // only its label.
  const opponentModel = spec.opponent_model_path ? loadModel(spec.opponent_model_path) : null;
  const match = runEdgerV2CadenceMatch({
    seed: spec.seed,
    candidateActor: spec.candidate_actor,
    model,
    cadence: spec.cadence,
    opponentBotId: spec.opponent,
    opponentModel,
    edgerBotModel: EDGER_RETIRED_V1_MODEL,
    // A punish:<base> opponent's margin, as JSON records it (a number or "inf").
    punishMargin: spec.punish_margin === undefined ? null : punishMarginFromRecord(spec.punish_margin),
    // Its variant when not the December 8 punisher.
    punishVariant: spec.punish_variant ?? null,
    mode: spec.kind === "collect" ? "sample" : "deterministic",
    recordRows: spec.kind === "collect",
    probeStride: spec.kind === "probe" ? spec.probe_stride : 0,
    rewardVersion: spec.reward_version ?? EDGER_V2_CADENCE_REWARD_VERSION,
    recordFireballAim: spec.kind === "collect" && spec.fireball_aim === true,
    // Twelfth comparison: the spell trade weight of a collect spec, if any.
    spellTradeWeight: spec.kind === "collect" ? spec.spell_trade_weight ?? 0 : 0,
  });
  const { rows, probes, ...summary } = match;
  const output = {
    ...summary,
    spec_id: spec.spec_id,
    pair_id: spec.pair_id,
    match_index: spec.match_index ?? null,
    ...(opponentModel ? { opponent_model_sha256: spec.opponent_model_sha256 } : {}),
  };
  if (spec.kind === "collect") {
    const { header, body } = encodeCadenceEpisode({
      rows,
      rewardVersion: spec.reward_version ?? EDGER_V2_CADENCE_REWARD_VERSION,
      meta: {
        episode_id: spec.episode_id,
        seed: spec.seed,
        candidate_actor: spec.candidate_actor,
        opponent: spec.opponent,
        // Snapshot games name the critic stratum explicitly and bind the
        // opponent actor; every other header is unchanged.
        ...(opponentModel
          ? { opponent_stratum: spec.opponent_stratum, opponent_model_sha256: spec.opponent_model_sha256 }
          : {}),
        // Stack-punisher games name their base bot as the critic stratum and
        // record the margin (and a variant other than the default) beside
        // the opponent label.
        ...(spec.punish_margin !== undefined
          ? {
              opponent_stratum: spec.opponent_stratum,
              punish_margin: spec.punish_margin,
              ...(spec.punish_variant !== undefined ? { punish_variant: spec.punish_variant } : {}),
            }
          : {}),
        // Spell trade games record the weight and every cast's term; every
        // other header is unchanged.
        ...(spec.spell_trade_weight !== undefined
          ? { spell_trade_weight: spec.spell_trade_weight, spell_trade: match.spell_trade }
          : {}),
        cadence: spec.cadence,
        mode: "sample",
        sampling_temperature: 1,
        model_sha256: spec.model_sha256,
        ...(model.action_space_version === EDGER_FULL_GRID_ACTION_SPACE_VERSION
          ? { action_space_version: model.action_space_version }
          : {}),
        result: { tick: match.tick, winner: match.winner, reason: match.reason, score: match.score },
      },
    });
    fs.mkdirSync(spec.out_dir, { recursive: true });
    const headerPath = path.join(spec.out_dir, `${spec.episode_id}.json`);
    fs.writeFileSync(path.join(spec.out_dir, `${spec.episode_id}.bin`), body);
    fs.writeFileSync(headerPath, `${JSON.stringify(header)}\n`);
    output.header = headerPath;
    output.rows = rows.length;
    output.play_rows = rows.filter((row) => row.card_index !== 0).length;
    output.bytes = body.length;
  }
  if (spec.kind === "probe") {
    output.probes = probes;
  }
  // Node 20 has no per-thread CPU clock; each worker owns one core, so wall
  // time per match is the compute-cost measure.
  output.wall_seconds = (performance.now() - wallStarted) / 1000;
  return output;
}

if (parentPort) {
  if (os.endianness() !== "LE") {
    throw new Error("cadence trajectories are written little-endian only");
  }
  parentPort.on("message", (message) => {
    if (message.type === "stop") {
      parentPort.close();
      return;
    }
    try {
      parentPort.postMessage({ ok: true, result: runCadenceSpec(message.spec) });
    } catch (error) {
      parentPort.postMessage({
        ok: false,
        spec_id: message.spec?.spec_id,
        error: error instanceof Error ? error.stack : String(error),
      });
    }
  });
}
