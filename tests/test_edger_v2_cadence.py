from __future__ import annotations

import copy
import importlib.util
import math
import random
import sys
import unittest
from pathlib import Path

import numpy as np
import torch

ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location(
    "edger_v2_cadence_experiment", ROOT / "scripts" / "edger-v2-cadence-experiment.py"
)
cadence = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = cadence
_spec.loader.exec_module(cadence)
training = cadence.training

VOCAB = {"aggressive": 0, "defender": 1, "edger": 2, "edger_heuristic": 3, "random": 4}
BOARD = training.BOARD_HEIGHT * training.BOARD_WIDTH * training.BOARD_INPUT_CHANNELS


def synthetic_episode(rows: int, *, mode: str, seed: int = 3) -> tuple[list[dict], dict]:
    """The same trajectory as production cache rows and as a cadence episode."""
    rng = random.Random(seed)
    production_rows = []
    columns: dict[str, list] = {key: [] for key in (
        "tick", "card_index", "placement_index", "delay_index", "delay_ticks", "reward",
        "discounted_return", "behavior_log_probability", "behavior_card_log_probability",
        "behavior_placement_log_probability", "behavior_delay_log_probability",
    )}
    board_offsets, board_indices, board_values = [0], [], []
    placement_offsets, placement_indices = [0], []
    globals_, card_masks = [], []
    tick = 1
    for _ in range(rows):
        cells = sorted(rng.sample(range(BOARD), 40))
        values = [float(np.float32(rng.uniform(-1, 1))) for _ in cells]
        board = [0.0] * BOARD
        for cell, value in zip(cells, values):
            board[cell] = value
        global_features = [float(np.float32(rng.uniform(-1, 1))) for _ in range(training.GLOBAL_FEATURES)]
        card_mask = [1] + [int(rng.random() < 0.6) for _ in range(training.CARD_ACTIONS - 1)]
        legal_cards = [index for index, value in enumerate(card_mask) if value]
        card = rng.choice(legal_cards)
        if card == 0:
            legal_cells = [0]
        else:
            legal_cells = sorted(rng.sample(range(training.PLACEMENTS), 30))
        placement = rng.choice(legal_cells)
        placement_mask = [0] * training.PLACEMENTS
        for cell in legal_cells:
            placement_mask[cell] = 1
        if mode == "fixed_one_tick":
            delay_index, delay_ticks, delay_lp = 0, 1, 0.0
        else:
            delay_index = rng.randrange(training.DELAY_BINS)
            delay_ticks, delay_lp = delay_index + 1, -rng.uniform(0, 3)
        card_lp = -rng.uniform(0, 2)
        placement_lp = 0.0 if card == 0 else -rng.uniform(0, 4)
        reward = rng.uniform(-0.05, 0.05)
        row = {
            "episode_id": "synthetic", "tick": tick, "actor": "red", "opponent_stratum": "edger",
            "board": board, "global": global_features,
            "legal_masks": {"card": card_mask, "placement": placement_mask, "delay": [1] * training.DELAY_BINS},
            "selected": {"card_index": card, "placement_index": placement, "delay_index": delay_index},
            "delay_ticks": delay_ticks, "reward": reward, "discounted_return": rng.uniform(-1, 1),
            "behavior_log_probability": card_lp + placement_lp + delay_lp, "vtrace_eligible": True,
            "per_tick_gamma": 0.9997, "sample_weight": 1.0,
        }
        production_rows.append(row)
        for key, value in (
            ("tick", tick), ("card_index", card), ("placement_index", placement),
            ("delay_index", delay_index), ("delay_ticks", delay_ticks), ("reward", reward),
            ("discounted_return", row["discounted_return"]),
            ("behavior_log_probability", row["behavior_log_probability"]),
            ("behavior_card_log_probability", card_lp),
            ("behavior_placement_log_probability", placement_lp),
            ("behavior_delay_log_probability", delay_lp),
        ):
            columns[key].append(value)
        board_indices.extend(cells)
        board_values.extend(values)
        board_offsets.append(len(board_indices))
        placement_indices.extend(legal_cells)
        placement_offsets.append(len(placement_indices))
        globals_.append(global_features)
        card_masks.append(card_mask)
        tick += delay_ticks
    episode = {
        "header": {
            "schema_version": cadence.EPISODE_SCHEMA, "board_size": BOARD, "per_tick_gamma": 0.9997,
            "cadence": mode, "opponent": "edger", "episode_id": "synthetic", "result": {"tick": tick},
        },
        "rows": rows,
        "tick": np.array(columns["tick"], dtype=np.int32),
        "card_index": np.array(columns["card_index"], dtype=np.int16),
        "placement_index": np.array(columns["placement_index"], dtype=np.int16),
        "delay_index": np.array(columns["delay_index"], dtype=np.int16),
        "delay_ticks": np.array(columns["delay_ticks"], dtype=np.int16),
        "reward": np.array(columns["reward"], dtype=np.float64),
        "discounted_return": np.array(columns["discounted_return"], dtype=np.float64),
        "behavior_log_probability": np.array(columns["behavior_log_probability"], dtype=np.float64),
        "behavior_card_log_probability": np.array(columns["behavior_card_log_probability"], dtype=np.float64),
        "behavior_placement_log_probability": np.array(columns["behavior_placement_log_probability"], dtype=np.float64),
        "behavior_delay_log_probability": np.array(columns["behavior_delay_log_probability"], dtype=np.float64),
        "global": np.array(globals_, dtype=np.float32),
        "card_mask": np.array(card_masks, dtype=np.uint8),
        "board_offsets": np.array(board_offsets, dtype=np.int32),
        "board_indices": np.array(board_indices, dtype=np.uint16),
        "board_values": np.array(board_values, dtype=np.float32),
        "placement_offsets": np.array(placement_offsets, dtype=np.int32),
        "placement_indices": np.array(placement_indices, dtype=np.uint16),
    }
    return production_rows, episode


def seeded_policy(seed: int = 20260926) -> "training.EdgerV2Policy":
    torch.manual_seed(seed)
    return training.EdgerV2Policy(len(VOCAB))


class CadenceLearnerTests(unittest.TestCase):
    def setUp(self) -> None:
        torch.use_deterministic_algorithms(True)

    def test_episode_batch_matches_production_dataset_rows(self) -> None:
        rows, episode = synthetic_episode(37, mode="learned")
        production = next(iter(training.loader_for(rows, VOCAB, 37, False, 1)))
        batch = cadence.episode_batch(episode, 0, 37, VOCAB["edger"])
        for field in ("board", "global_features", "card_mask", "placement_mask", "delay_mask",
                      "card", "placement", "delay", "stratum", "sample_weight"):
            self.assertTrue(torch.equal(getattr(batch, field), getattr(production, field)), field)

    def test_learned_mode_is_the_production_vtrace_update(self) -> None:
        rows, episode = synthetic_episode(70, mode="learned")
        production_model = seeded_policy()
        cadence_model = copy.deepcopy(production_model)

        targets = training.attach_vtrace_targets(production_model, rows, VOCAB, 32, torch.device("cpu"))
        with torch.no_grad():
            values, logp = [], []
            for start, end in cadence.microbatch_ranges(70, 32):
                batch = cadence.episode_batch(episode, start, end, VOCAB["edger"])
                logits = training.forward_batch(cadence_model, batch)
                values.extend(cadence_model.value(logits["fused"], batch.stratum).tolist())
                logp.extend(cadence.policy_log_probability(logits, batch, "learned").tolist())
        recursion = cadence.vtrace_recursion(
            values=values, target_log_probabilities=logp,
            behavior_log_probabilities=episode["behavior_log_probability"].tolist(),
            rewards=episode["reward"].tolist(), delay_ticks=episode["delay_ticks"].tolist(),
            per_tick_gamma=0.9997,
        )
        self.assertEqual([row["vtrace_target"] for row in targets], recursion["targets"])
        self.assertEqual([row["vtrace_advantage"] for row in targets], recursion["advantages"])
        self.assertEqual([row["importance_ratio_before_clip"] for row in targets], recursion["ratios"])

        production_optimizer = torch.optim.Adam(production_model.parameters(), lr=1e-3)
        cadence_optimizer = torch.optim.Adam(cadence_model.parameters(), lr=1e-3)
        production_update = training.train_vtrace_episode(
            production_model, rows, VOCAB, 32, torch.device("cpu"), production_optimizer,
            value_loss_weight=0.5, entropy_bonus=0.001,
        )
        cadence_update = cadence.train_cadence_episode(
            cadence_model, episode, cadence_optimizer, delay_mode="learned",
            stratum=VOCAB["edger"], batch_size=32, value_loss_weight=0.5, entropy_bonus=0.001,
        )
        self.assertGreater(production_update["gradient_norm"], 0.0)
        self.assertEqual(production_update["gradient_norm"], cadence_update["gradient_norm"])
        for (name, left), (_, right) in zip(
            production_model.named_parameters(), cadence_model.named_parameters()
        ):
            self.assertTrue(torch.equal(left, right), name)

    def test_fixed_mode_drops_delay_from_log_probability_and_entropy(self) -> None:
        _, episode = synthetic_episode(20, mode="fixed_one_tick")
        model = seeded_policy()
        batch = cadence.episode_batch(episode, 0, 20, VOCAB["edger"])
        logits = training.forward_batch(model, batch)
        heads = cadence.head_log_probabilities(logits, batch)
        joint = training.selected_joint_log_probability(logits, batch)
        fixed = cadence.policy_log_probability(logits, batch, "fixed_one_tick")
        self.assertTrue(torch.allclose(fixed, joint - heads["delay"], atol=1e-5))
        self.assertTrue(torch.equal(fixed, heads["card"] + heads["placement"]))
        self.assertTrue(torch.equal(heads["placement"][batch.card == 0], torch.zeros(int((batch.card == 0).sum()))))
        entropies = cadence.head_entropies(logits, batch)
        self.assertTrue(torch.allclose(
            cadence.policy_entropy(logits, batch, "fixed_one_tick"),
            training.actor_entropy(logits, batch) - entropies["delay"], atol=1e-4,
        ))
        self.assertTrue(torch.equal(
            cadence.policy_entropy(logits, batch, "fixed_one_tick"),
            entropies["card"] + entropies["placement"],
        ))

    def test_fixed_mode_update_leaves_the_unused_delay_head_untouched(self) -> None:
        _, fixed_episode = synthetic_episode(45, mode="fixed_one_tick", seed=5)
        _, learned_episode = synthetic_episode(45, mode="learned", seed=5)
        for mode, episode, expect_change in (
            ("fixed_one_tick", fixed_episode, False), ("learned", learned_episode, True),
        ):
            model = seeded_policy()
            before = copy.deepcopy(model.state_dict())
            optimizer = torch.optim.Adam(model.parameters(), lr=1e-3)
            update = cadence.train_cadence_episode(
                model, episode, optimizer, delay_mode=mode, stratum=VOCAB["edger"],
                batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001,
            )
            for name in ("delay_encoder.weight", "delay_encoder.bias", "delay_head.weight", "delay_head.bias"):
                unchanged = torch.equal(before[name], model.state_dict()[name])
                self.assertEqual(unchanged, not expect_change, f"{mode} {name}")
            self.assertEqual(update["group_gradient_norms"]["delay"] == 0.0, not expect_change)
            self.assertFalse(torch.equal(before["card_head.weight"], model.state_dict()["card_head.weight"]))

    def test_fixed_mode_rejects_trajectories_not_from_the_fixed_controller(self) -> None:
        _, episode = synthetic_episode(8, mode="fixed_one_tick")
        cadence.behavior_log_probability(episode, "fixed_one_tick")
        for field, value in (("behavior_delay_log_probability", -0.1), ("delay_ticks", 7), ("delay_index", 3)):
            corrupted = dict(episode)
            corrupted[field] = episode[field].copy()
            corrupted[field][2] = value
            with self.assertRaises(ValueError):
                cadence.behavior_log_probability(corrupted, "fixed_one_tick")
        with self.assertRaises(ValueError):
            cadence.behavior_log_probability(episode, "learned")

    def test_on_policy_fixed_behaviour_gives_unit_importance_ratios(self) -> None:
        _, episode = synthetic_episode(30, mode="fixed_one_tick", seed=9)
        model = seeded_policy()
        with torch.no_grad():
            batch = cadence.episode_batch(episode, 0, 30, VOCAB["edger"])
            heads = cadence.head_log_probabilities(training.forward_batch(model, batch), batch)
        episode["behavior_card_log_probability"] = heads["card"].double().numpy()
        episode["behavior_placement_log_probability"] = heads["placement"].double().numpy()
        episode["behavior_log_probability"] = (heads["card"] + heads["placement"]).double().numpy()
        update = cadence.train_cadence_episode(
            model, episode, torch.optim.Adam(model.parameters(), lr=1e-3), delay_mode="fixed_one_tick",
            stratum=VOCAB["edger"], batch_size=32, value_loss_weight=0.5, entropy_bonus=0.001,
        )
        self.assertTrue(all(abs(ratio - 1.0) < 1e-6 for ratio in update["_ratios"]))
        self.assertEqual(update["_log_ratio_per_head"]["delay"], [])

    def test_gradient_decomposition_leaves_the_update_unchanged(self) -> None:
        for mode in ("learned", "fixed_one_tick"):
            _, episode = synthetic_episode(50, mode=mode, seed=11)
            plain = seeded_policy()
            measured = copy.deepcopy(plain)
            plain_update = cadence.train_cadence_episode(
                plain, episode, torch.optim.Adam(plain.parameters(), lr=1e-3), delay_mode=mode,
                stratum=VOCAB["edger"], batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001,
            )
            measured_update = cadence.train_cadence_episode(
                measured, episode, torch.optim.Adam(measured.parameters(), lr=1e-3), delay_mode=mode,
                stratum=VOCAB["edger"], batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001,
                decompose=True,
            )
            self.assertEqual(plain_update["gradient_norm"], measured_update["gradient_norm"])
            for (name, left), (_, right) in zip(plain.named_parameters(), measured.named_parameters()):
                self.assertTrue(torch.equal(left, right), f"{mode} {name}")
            self.assertIsNone(plain_update["gradient_decomposition"])
            decomposition = measured_update["gradient_decomposition"]
            self.assertLess(decomposition["relative_residual"], 1e-5)
            norms = decomposition["group_norms"]
            self.assertEqual(set(norms), {"policy", "value", "entropy"})
            # Value loss never reaches actor heads; actor terms never reach the value head.
            for group in ("card", "placement", "delay"):
                self.assertEqual(norms["value"][group], 0.0)
            self.assertEqual(norms["policy"]["value"], 0.0)
            self.assertEqual(norms["entropy"]["value"], 0.0)
            self.assertGreater(norms["value"]["trunk"], 0.0)
            self.assertGreater(norms["policy"]["trunk"], 0.0)
            self.assertEqual(norms["policy"]["delay"] == 0.0, mode == "fixed_one_tick")
            self.assertIsNotNone(decomposition["trunk_cosine_policy_value"])
            for group, value in measured_update["effective_update_l2"].items():
                self.assertEqual(value == 0.0, mode == "fixed_one_tick" and group == "delay", group)

    def test_a_reference_without_card_kl_leaves_the_update_unchanged(self) -> None:
        _, episode = synthetic_episode(50, mode="learned", seed=23)
        plain = seeded_policy()
        measured = copy.deepcopy(plain)
        reference = seeded_policy(7)
        plain_update = cadence.train_cadence_episode(
            plain, episode, torch.optim.Adam(plain.parameters(), lr=1e-3), delay_mode="learned",
            stratum=VOCAB["edger"], batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001,
        )
        measured_update = cadence.train_cadence_episode(
            measured, episode, torch.optim.Adam(measured.parameters(), lr=1e-3), delay_mode="learned",
            stratum=VOCAB["edger"], batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001,
            reference=reference,
        )
        self.assertEqual(plain_update["gradient_norm"], measured_update["gradient_norm"])
        for (name, left), (_, right) in zip(plain.named_parameters(), measured.named_parameters()):
            self.assertTrue(torch.equal(left, right), name)
        self.assertIsNone(plain_update["card_kl_to_reference_given_choice"])
        # Measured on the pre-update weights, over rows with a real card choice.
        batch = cadence.episode_batch(episode, 0, 50, VOCAB["edger"])
        with torch.no_grad():
            kl = training.categorical_kl(
                training.forward_batch(reference, batch)["card"],
                training.forward_batch(seeded_policy(), batch)["card"],
                batch.card_mask,
            )
        choice = batch.card_mask[:, 1:].any(dim=1)
        self.assertTrue(math.isclose(
            measured_update["card_kl_to_reference_given_choice"], float(kl[choice].mean()), rel_tol=1e-5))

    def test_card_kl_pulls_the_card_head_toward_the_reference(self) -> None:
        _, episode = synthetic_episode(60, mode="learned", seed=29)
        reference = seeded_policy(7)
        batch = cadence.episode_batch(episode, 0, 60, VOCAB["edger"])

        def kl_after(coefficient: float) -> float:
            model = seeded_policy()
            optimizer = torch.optim.Adam(model.parameters(), lr=1e-2)
            for _ in range(3):
                cadence.train_cadence_episode(
                    model, episode, optimizer, delay_mode="learned", stratum=VOCAB["edger"],
                    batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001,
                    reference=reference, card_kl_coefficient=coefficient,
                )
            with torch.no_grad():
                return float(training.categorical_kl(
                    training.forward_batch(reference, batch)["card"],
                    training.forward_batch(model, batch)["card"],
                    batch.card_mask,
                ).sum())

        self.assertLess(kl_after(5.0), kl_after(0.0))

    def test_card_kl_is_a_separate_card_and_trunk_term(self) -> None:
        _, episode = synthetic_episode(50, mode="learned", seed=31)
        model = seeded_policy()
        update = cadence.train_cadence_episode(
            model, episode, torch.optim.Adam(model.parameters(), lr=1e-3), delay_mode="learned",
            stratum=VOCAB["edger"], batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001,
            reference=seeded_policy(7), card_kl_coefficient=0.05, decompose=True,
        )
        decomposition = update["gradient_decomposition"]
        self.assertLess(decomposition["relative_residual"], 1e-5)
        norms = decomposition["group_norms"]["card_kl"]
        self.assertGreater(norms["card"], 0.0)
        self.assertGreater(norms["trunk"], 0.0)
        for group in ("placement", "delay", "value"):
            self.assertEqual(norms[group], 0.0, group)
        for invalid in (
            {"card_kl_coefficient": 0.05},
            {"card_kl_coefficient": -1.0, "reference": seeded_policy(7)},
            {"card_kl_coefficient": 0.05, "reference": seeded_policy(7), "loss_mode": "critic_only"},
        ):
            with self.assertRaises(ValueError):
                cadence.train_cadence_episode(
                    model, episode, torch.optim.Adam(model.parameters()), delay_mode="learned",
                    stratum=0, batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001, **invalid,
                )

    def test_the_targeted_card_kl_covers_only_fireball_opportunity_rows(self) -> None:
        _, episode = synthetic_episode(50, mode="learned", seed=37)
        reference = seeded_policy(7)
        batch = cadence.episode_batch(episode, 0, 50, VOCAB["edger"])
        opportunity = training.fireball_opportunity(
            batch.global_features, batch.card_mask
        ) != training.OPPORTUNITY_NONE
        self.assertTrue(0 < int(opportunity.sum()) < 50, "fixture must mix opportunity rows")
        model = seeded_policy()
        update = cadence.train_cadence_episode(
            model, episode, torch.optim.Adam(model.parameters(), lr=1e-3), delay_mode="learned",
            stratum=VOCAB["edger"], batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001,
            reference=reference, card_kl_coefficient=0.05, card_kl_rows="opportunity", decompose=True,
        )
        # The penalty's gradient is that of the same per-row KL, opportunity rows only.
        fresh = seeded_policy()
        with torch.no_grad():
            reference_card = training.forward_batch(reference, batch)["card"]
        kl = training.categorical_kl(reference_card, training.forward_batch(fresh, batch)["card"], batch.card_mask)
        penalty = 0.05 * kl[opportunity].sum() / 50
        grads = torch.autograd.grad(penalty, list(fresh.parameters()), allow_unused=True)
        expected = cadence.grouped_l2([(name, grad) for (name, _), grad in zip(fresh.named_parameters(), grads)])
        measured = update["gradient_decomposition"]["group_norms"]["card_kl"]
        for group in ("card", "trunk"):
            self.assertGreater(expected[group], 0.0, group)
            self.assertTrue(math.isclose(measured[group], expected[group], rel_tol=1e-4), group)
        self.assertEqual(update["opportunity_rows"], int(opportunity.sum()))
        self.assertTrue(math.isclose(
            update["card_kl_to_reference_given_opportunity"], float(kl.detach()[opportunity].mean()), rel_tol=1e-5))
        with self.assertRaises(ValueError):
            cadence.train_cadence_episode(
                model, episode, torch.optim.Adam(model.parameters()), delay_mode="learned",
                stratum=0, batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001,
                reference=reference, card_kl_coefficient=0.05, card_kl_rows="choice",
            )

    def test_the_targeted_card_kl_without_opportunity_rows_is_the_production_update(self) -> None:
        _, episode = synthetic_episode(50, mode="learned", seed=41)
        episode["global"][:, list(training.FIREBALL_LETHAL_GLOBALS)] = 0.0
        episode["global"][:, training.FIREBALL_TROOP_HITS_GLOBAL] = 0.0
        plain = seeded_policy()
        targeted = copy.deepcopy(plain)
        reference = seeded_policy(7)
        plain_update = cadence.train_cadence_episode(
            plain, episode, torch.optim.Adam(plain.parameters(), lr=1e-3), delay_mode="learned",
            stratum=VOCAB["edger"], batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001,
            reference=reference,
        )
        targeted_update = cadence.train_cadence_episode(
            targeted, episode, torch.optim.Adam(targeted.parameters(), lr=1e-3), delay_mode="learned",
            stratum=VOCAB["edger"], batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001,
            reference=reference, card_kl_coefficient=0.05, card_kl_rows="opportunity",
        )
        self.assertEqual(plain_update["gradient_norm"], targeted_update["gradient_norm"])
        for (name, left), (_, right) in zip(plain.named_parameters(), targeted.named_parameters()):
            self.assertTrue(torch.equal(left, right), name)
        self.assertEqual(targeted_update["opportunity_rows"], 0)
        self.assertIsNone(targeted_update["card_kl_to_reference_given_opportunity"])

    def _opportunity_episode(self, seed: int, classes: list[str | None]) -> dict:
        """A learned-cadence episode whose rows have the given opportunity classes."""
        _, episode = synthetic_episode(len(classes), mode="learned", seed=seed)
        lethal = list(training.FIREBALL_LETHAL_GLOBALS)
        episode["global"][:, lethal] = 0.0
        episode["global"][:, training.FIREBALL_TROOP_HITS_GLOBAL] = 0.0
        for row, name in enumerate(classes):
            if name is None:
                continue
            episode["card_mask"][row, training.FIREBALL_CARD_INDEX] = 1
            if name == "lethal":
                episode["global"][row, lethal[row % 3]] = 1.0
            else:
                episode["global"][row, training.FIREBALL_TROOP_HITS_GLOBAL] = np.float32(4 / 8)
        batch = cadence.episode_batch(episode, 0, len(classes), VOCAB["edger"])
        codes = training.fireball_opportunity(batch.global_features, batch.card_mask).tolist()
        names = {0: None, **{code: name for name, code in training.OPPORTUNITY_CLASSES.items()}}
        self.assertEqual([names[code] for code in codes], classes)
        return episode

    def _update(self, episode: dict, **options) -> tuple[dict, "training.EdgerV2Policy"]:
        model = seeded_policy()
        update = cadence.train_cadence_episode(
            model, episode, torch.optim.Adam(model.parameters(), lr=1e-3), delay_mode="learned",
            stratum=VOCAB["edger"], batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001,
            reference=seeded_policy(7), decompose=True, **options,
        )
        return update, model

    def test_a_unit_opportunity_weight_and_absent_classes_leave_the_update_unchanged(self) -> None:
        episode = self._opportunity_episode(47, ["lethal"] * 20 + [None] * 20)
        plain, plain_model = self._update(episode)
        for options in (
            {"opportunity_card_weight": 1.0, "opportunity_card_weight_classes": "lethal"},
            {"opportunity_card_weight": 10.0, "opportunity_card_weight_classes": "cluster"},
        ):
            update, model = self._update(episode, **options)
            self.assertEqual(update["gradient_norm"], plain["gradient_norm"], options)
            for (name, left), (_, right) in zip(plain_model.named_parameters(), model.named_parameters()):
                self.assertTrue(torch.equal(left, right), (name, options))
            self.assertEqual(update["opportunity_by_class"]["lethal"]["weighted_rows"], 0)
        for invalid in (
            {"opportunity_card_weight": 0.0},
            {"opportunity_card_weight": float("nan")},
            {"opportunity_card_weight_classes": "all"},
            {"opportunity_card_weight": 10.0, "loss_mode": "critic_only"},
        ):
            with self.assertRaises(ValueError):
                self._update(episode, **invalid)

    def test_the_opportunity_weight_multiplies_only_the_chosen_rows_card_term(self) -> None:
        classes = ["lethal"] * 14 + ["cluster"] * 13 + [None] * 13
        episode = self._opportunity_episode(53, classes)
        update, _ = self._update(episode, opportunity_card_weight=10.0, opportunity_card_weight_classes="lethal")
        advantage = torch.tensor(update["_advantages"], dtype=torch.float32)
        fresh = seeded_policy()
        batch = cadence.episode_batch(episode, 0, len(classes), VOCAB["edger"])
        logits = training.forward_batch(fresh, batch)
        joint = cadence.policy_log_probability(logits, batch, "learned")
        card = cadence.card_log_probability(logits, batch)
        lethal = torch.tensor([name == "lethal" for name in classes])
        expected_loss = (-(joint * advantage).sum() - 9.0 * (card[lethal] * advantage[lethal]).sum()) / len(classes)
        grads = torch.autograd.grad(expected_loss, list(fresh.parameters()), allow_unused=True)
        expected = cadence.grouped_l2([(name, grad) for (name, _), grad in zip(fresh.named_parameters(), grads)])
        measured = update["gradient_decomposition"]["group_norms"]["policy"]
        for group in ("card", "trunk", "placement", "delay"):
            self.assertTrue(math.isclose(measured[group], expected[group], rel_tol=1e-4), group)
        plain, _ = self._update(episode)
        self.assertNotAlmostEqual(measured["card"], plain["gradient_decomposition"]["group_norms"]["policy"]["card"])
        self.assertTrue(math.isclose(
            measured["placement"], plain["gradient_decomposition"]["group_norms"]["policy"]["placement"], rel_tol=1e-6))
        cards = episode["card_index"]
        fireball = cards == training.FIREBALL_CARD_INDEX
        for name in ("lethal", "cluster"):
            rows = np.array([value == name for value in classes])
            counts = update["opportunity_by_class"][name]
            self.assertEqual(counts["rows"], int(rows.sum()))
            self.assertEqual(counts["fireball_rows"], int((rows & fireball).sum()))
            self.assertEqual(counts["weighted_rows"], int(rows.sum()) if name == "lethal" else 0)
            self.assertTrue(math.isclose(
                counts["advantage_sum_other"], float(advantage[torch.from_numpy(rows & ~fireball)].sum()), abs_tol=1e-5))

    def test_the_opportunity_weight_is_recorded_and_fixed_for_an_arm(self) -> None:
        import json
        import tempfile
        from types import SimpleNamespace
        from unittest import mock

        episodes = {
            f"ep{index}": self._opportunity_episode(60 + index, ["lethal"] * 6 + [None] * 6)
            for index in range(2)
        }
        for episode_id, episode in episodes.items():
            episode["header"] = {**episode["header"], "episode_id": episode_id}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            model = seeded_policy()
            torch.save({
                "schema_version": cadence.DIAGNOSTIC_CHECKPOINT_SCHEMA, "checkpoint_id": "parent",
                "delay_mode": "learned", "loss_mode": "full", "model_state": model.state_dict(),
                "optimizer_state": torch.optim.Adam(model.parameters(), lr=1e-3).state_dict(),
                "opponent_stratum_vocabulary": VOCAB,
            }, root / "parent.pt")
            (root / "collection.json").write_text(json.dumps({"episodes": [
                {"match_index": index, "header": str(root / f"{name}.json")} for index, name in enumerate(episodes)
            ]}))
            arguments = dict(
                checkpoint=str(root / "parent.pt"), parent=str(root / "parent.pt"),
                collection=str(root / "collection.json"), delay_mode="learned", arm="test", iteration=0,
                out=str(root / "out.pt"), metrics_out=str(root / "metrics.json"), learning_rate=1e-3,
                batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001, loss_mode="full",
                card_kl_coefficient=0.0, card_kl_rows="all", decompose_every=0, seed=1,
            )
            loader = lambda path: episodes[Path(path).stem]
            with mock.patch.object(cadence, "load_cadence_episode", loader), mock.patch("builtins.print"):
                cadence.run_train_iteration(SimpleNamespace(**arguments))
                saved = torch.load(root / "out.pt", weights_only=False)
                self.assertEqual(saved["opportunity_card_weight"], 1.0)
                self.assertEqual(saved["opportunity_card_weight_classes"], "both")
                metrics = json.loads((root / "metrics.json").read_text())
                self.assertEqual(metrics["conditional"]["opportunity_by_class"]["lethal"]["rows"], 12)
                self.assertEqual(metrics["conditional"]["opportunity_by_class"]["lethal"]["weighted_rows"], 0)
                self.assertEqual(metrics["conditional"]["opportunity_by_class"]["cluster"]["rows"], 0)
                self.assertIsNone(metrics["conditional"]["opportunity_by_class"]["cluster"]["mean_advantage_other"])
                after = dict(arguments, checkpoint=str(root / "out.pt"), iteration=1, out=str(root / "out1.pt"))
                with self.assertRaisesRegex(ValueError, "opportunity card weight changed within an arm"):
                    cadence.run_train_iteration(SimpleNamespace(**after, opportunity_card_weight=10.0))
                with self.assertRaisesRegex(ValueError, "opportunity card weight classes changed within an arm"):
                    cadence.run_train_iteration(SimpleNamespace(**after, opportunity_card_weight_classes="lethal"))
                cadence.run_train_iteration(SimpleNamespace(**after))

    def _card_choice_episode(self, seed: int) -> tuple[dict, list[str]]:
        """A learned-cadence episode mixing PASS-only, one-card and multi-card rows."""
        _, episode = synthetic_episode(48, mode="learned", seed=seed)
        kinds = []
        for row in range(episode["rows"]):
            selected = int(episode["card_index"][row])
            if row % 3 == 0:
                # PASS is the only legal action; the placement head is unused.
                episode["card_mask"][row, 1:] = 0
                episode["card_index"][row] = 0
            elif row % 3 == 1:
                episode["card_mask"][row, 1:] = 0
                episode["card_mask"][row, selected if selected != 0 else 1 + row % 8] = 1
            legal = int(episode["card_mask"][row, 1:].sum())
            kinds.append("pass_only" if legal == 0 else "one_card" if legal == 1 else "choice")
        for kind in ("pass_only", "one_card", "choice"):
            self.assertGreaterEqual(kinds.count(kind), 5, kind)
        return episode, kinds

    @staticmethod
    def _hand_card_entropy_given_play(card_logits: torch.Tensor, card_mask: torch.Tensor) -> list[float]:
        """H(card | play) row by row in float64, renormalizing over legal non-PASS cards."""
        entropies = []
        for logits, mask in zip(card_logits.detach().double().tolist(), card_mask.tolist()):
            legal = [value for value, allowed in zip(logits[1:], mask[1:]) if allowed]
            if len(legal) < 2:
                entropies.append(0.0)
                continue
            top = max(legal)
            weights = [math.exp(value - top) for value in legal]
            total = sum(weights)
            entropies.append(-sum((weight / total) * math.log(weight / total) for weight in weights))
        return entropies

    def test_card_entropy_given_play_excludes_pass_and_zeroes_rows_without_a_choice(self) -> None:
        episode, kinds = self._card_choice_episode(83)
        batch = cadence.episode_batch(episode, 0, episode["rows"], VOCAB["edger"])
        card = training.forward_batch(seeded_policy(), batch)["card"]
        entropy = cadence.card_entropy_given_play(card, batch.card_mask)
        expected = self._hand_card_entropy_given_play(card, batch.card_mask)
        for row, (measured, hand) in enumerate(zip(entropy.tolist(), expected)):
            if kinds[row] == "choice":
                self.assertGreater(hand, 0.0, row)
                self.assertTrue(math.isclose(measured, hand, rel_tol=1e-5), row)
            else:
                self.assertEqual(measured, 0.0, (row, kinds[row]))
        # The term moves no PASS logit, no illegal card and nothing on rows without a choice.
        gradient = torch.autograd.grad(entropy.sum(), card)[0]
        self.assertTrue(torch.equal(gradient[:, 0], torch.zeros(len(kinds))))
        self.assertTrue(torch.equal(gradient[~batch.card_mask], torch.zeros(int((~batch.card_mask).sum()))))
        no_choice = torch.tensor([kind != "choice" for kind in kinds])
        self.assertTrue(torch.equal(gradient[no_choice], torch.zeros_like(gradient[no_choice])))
        self.assertGreater(float(gradient[~no_choice].abs().sum()), 0.0)
        # Unlike the card head's entropy, a PASS-only row adds nothing even though PASS is legal.
        pass_only = cadence.card_entropy_given_play(
            torch.tensor([[0.3, 1.0, -2.0], [0.3, 1.0, -2.0]]), torch.tensor([[True, False, False], [False, False, False]]))
        self.assertEqual(pass_only.tolist(), [0.0, 0.0])

    def test_a_zero_card_entropy_bonus_is_the_earlier_update_and_still_reports_the_entropy(self) -> None:
        episode, kinds = self._card_choice_episode(89)
        plain, plain_model = self._update(episode)
        zero, zero_model = self._update(episode, card_entropy_bonus=0.0)
        self.assertEqual(zero["gradient_norm"], plain["gradient_norm"])
        for (name, left), (_, right) in zip(plain_model.named_parameters(), zero_model.named_parameters()):
            self.assertTrue(torch.equal(left, right), name)
        self.assertEqual(set(zero["gradient_decomposition"]["group_norms"]), {"policy", "value", "entropy"})
        # Reported on the pre-update weights at every β, over rows with a real card choice.
        batch = cadence.episode_batch(episode, 0, episode["rows"], VOCAB["edger"])
        with torch.no_grad():
            card = training.forward_batch(seeded_policy(), batch)["card"]
        hand = self._hand_card_entropy_given_play(card, batch.card_mask)
        choice_rows = sum(kind != "pass_only" for kind in kinds)
        self.assertEqual(plain["choice_rows"], choice_rows)
        self.assertTrue(math.isclose(plain["card_entropy_given_play"], sum(hand) / choice_rows, rel_tol=1e-5))
        for invalid in (
            {"card_entropy_bonus": -0.01},
            {"card_entropy_bonus": float("nan")},
            {"card_entropy_bonus": float("inf")},
            {"card_entropy_bonus": 0.03, "loss_mode": "critic_only"},
            {"card_entropy_bonus": 0.03, "loss_mode": "critic_head"},
        ):
            with self.assertRaises(ValueError):
                self._update(episode, **invalid)

    def test_the_card_entropy_bonus_adds_minus_beta_times_h_card_given_play(self) -> None:
        episode, _ = self._card_choice_episode(97)
        beta = 0.1
        update, _ = self._update(episode, card_entropy_bonus=beta)
        decomposition = update["gradient_decomposition"]
        self.assertLess(decomposition["relative_residual"], 1e-5)
        # The term's gradient is that of -β Σ H(card | play) / rows, computed by hand.
        fresh = seeded_policy()
        batch = cadence.episode_batch(episode, 0, episode["rows"], VOCAB["edger"])
        card = training.forward_batch(fresh, batch)["card"]
        hand = torch.tensor(self._hand_card_entropy_given_play(card, batch.card_mask), dtype=torch.float32)
        entropy = cadence.card_entropy_given_play(card, batch.card_mask)
        self.assertTrue(torch.allclose(entropy, hand, rtol=1e-5, atol=1e-7))
        term = -beta * entropy.sum() / episode["rows"]
        grads = torch.autograd.grad(term, list(fresh.parameters()), allow_unused=True)
        expected = cadence.grouped_l2([(name, grad) for (name, _), grad in zip(fresh.named_parameters(), grads)])
        measured = decomposition["group_norms"]["card_entropy"]
        for group in ("card", "trunk"):
            self.assertGreater(expected[group], 0.0, group)
            self.assertTrue(math.isclose(measured[group], expected[group], rel_tol=1e-4), group)
        for group in ("placement", "delay", "value"):
            self.assertEqual(measured[group], 0.0, group)
        # The other terms are those of the update without the bonus.
        plain, _ = self._update(episode)
        for component in ("policy", "value", "entropy"):
            for group, value in plain["gradient_decomposition"]["group_norms"][component].items():
                self.assertTrue(math.isclose(
                    decomposition["group_norms"][component][group], value, rel_tol=1e-6, abs_tol=1e-12),
                    (component, group))

    def test_the_card_entropy_bonus_raises_h_card_given_play(self) -> None:
        episode, _ = self._card_choice_episode(101)
        batch = cadence.episode_batch(episode, 0, episode["rows"], VOCAB["edger"])

        def entropy_after(beta: float) -> float:
            model = seeded_policy()
            optimizer = torch.optim.Adam(model.parameters(), lr=1e-2)
            for _ in range(3):
                cadence.train_cadence_episode(
                    model, episode, optimizer, delay_mode="learned", stratum=VOCAB["edger"],
                    batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001, card_entropy_bonus=beta,
                )
            with torch.no_grad():
                card = training.forward_batch(model, batch)["card"]
                return float(cadence.card_entropy_given_play(card, batch.card_mask).sum())

        self.assertGreater(entropy_after(5.0), entropy_after(0.0))

    def test_the_card_entropy_bonus_is_recorded_and_fixed_for_an_arm(self) -> None:
        import json
        import tempfile
        from types import SimpleNamespace
        from unittest import mock

        episodes = {f"ep{index}": self._card_choice_episode(110 + index)[0] for index in range(2)}
        for episode_id, episode in episodes.items():
            episode["header"] = {**episode["header"], "episode_id": episode_id}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            model = seeded_policy()
            # A training-phase parent, as an arm's initial.pt: iteration 0 starts a new arm.
            training.save_checkpoint(root / "parent.pt", training.checkpoint_payload(
                model=model, optimizer=torch.optim.Adam(model.parameters(), lr=1e-3), phase="bc", seed=7,
                manifest_hash="test", dataset_checksum="test", parent_checkpoint=None, vocab=VOCAB, metrics={},
            ))
            (root / "collection.json").write_text(json.dumps({"episodes": [
                {"match_index": index, "header": str(root / f"{name}.json")} for index, name in enumerate(episodes)
            ]}))
            arguments = dict(
                checkpoint=str(root / "parent.pt"), parent=str(root / "parent.pt"),
                collection=str(root / "collection.json"), delay_mode="learned", arm="test", iteration=0,
                out=str(root / "plain.pt"), metrics_out=str(root / "plain.json"), learning_rate=1e-3,
                batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001, loss_mode="full",
                card_kl_coefficient=0.0, card_kl_rows="all", decompose_every=0, seed=1,
            )
            loader = lambda path: episodes[Path(path).stem]
            with mock.patch.object(cadence, "load_cadence_episode", loader), mock.patch("builtins.print"):
                # Without the attribute (earlier callers) the bonus is 0 and still recorded.
                cadence.run_train_iteration(SimpleNamespace(**arguments))
                plain = torch.load(root / "plain.pt", weights_only=False)
                self.assertEqual(plain["card_entropy_bonus"], 0.0)
                cadence.run_train_iteration(SimpleNamespace(**dict(
                    arguments, out=str(root / "zero.pt"), metrics_out=str(root / "zero.json")), card_entropy_bonus=0.0))
                zero = torch.load(root / "zero.pt", weights_only=False)
                for name, tensor in plain["model_state"].items():
                    self.assertTrue(torch.equal(tensor, zero["model_state"][name]), name)
                bonus_arguments = dict(
                    arguments, out=str(root / "bonus.pt"), metrics_out=str(root / "bonus.json"), card_entropy_bonus=0.03)
                cadence.run_train_iteration(SimpleNamespace(**bonus_arguments))
                saved = torch.load(root / "bonus.pt", weights_only=False)
                self.assertEqual(saved["card_entropy_bonus"], 0.03)
                metrics = json.loads((root / "bonus.json").read_text())
                for recorded in (metrics, saved["metrics"]):
                    self.assertEqual(recorded["card_entropy_bonus"], 0.03)
                    self.assertGreater(recorded["conditional"]["card_entropy_given_play"], 0.0)
                    self.assertLessEqual(
                        recorded["conditional"]["card_entropy_given_play"], math.log(training.CARD_ACTIONS - 1))
                updates = metrics["updates"]
                self.assertTrue(math.isclose(
                    metrics["conditional"]["card_entropy_given_play"],
                    sum(item["card_entropy_given_play"] * item["choice_rows"] for item in updates)
                    / sum(item["choice_rows"] for item in updates), rel_tol=1e-12))
                # The earlier run, without the bonus, reports it too.
                self.assertGreater(
                    json.loads((root / "plain.json").read_text())["conditional"]["card_entropy_given_play"], 0.0)
                after = dict(bonus_arguments, checkpoint=str(root / "bonus.pt"), iteration=1, out=str(root / "out1.pt"))
                for changed in (0.0, 0.1):
                    with self.assertRaisesRegex(ValueError, "card entropy bonus changed within an arm"):
                        cadence.run_train_iteration(SimpleNamespace(**dict(after, card_entropy_bonus=changed)))
                cadence.run_train_iteration(SimpleNamespace(**after))
                self.assertEqual(torch.load(root / "out1.pt", weights_only=False)["card_entropy_bonus"], 0.03)

    def test_the_stack_punish_mix_is_recorded_and_fixed_for_an_arm(self) -> None:
        import json
        import tempfile
        from types import SimpleNamespace
        from unittest import mock

        episodes = {f"ep{index}": self._card_choice_episode(120 + index)[0] for index in range(2)}
        for episode_id, episode in episodes.items():
            # A wrapped plan opponent names its base as the critic stratum.
            episode["header"] = {**episode["header"], "episode_id": episode_id,
                                 "opponent": "punish:edger", "opponent_stratum": "edger", "punish_margin": 1}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            model = seeded_policy()
            training.save_checkpoint(root / "parent.pt", training.checkpoint_payload(
                model=model, optimizer=torch.optim.Adam(model.parameters(), lr=1e-3), phase="bc", seed=7,
                manifest_hash="test", dataset_checksum="test", parent_checkpoint=None, vocab=VOCAB, metrics={},
            ))

            def collection(name: str, **mix: object) -> str:
                path = root / f"collection-{name}.json"
                path.write_text(json.dumps({"episodes": [
                    {"match_index": index, "header": str(root / f"{episode}.json")}
                    for index, episode in enumerate(episodes)
                ], **mix}))
                return str(path)

            arguments = dict(
                checkpoint=str(root / "parent.pt"), parent=str(root / "parent.pt"),
                collection=collection("plan"), delay_mode="learned", arm="test", iteration=0,
                out=str(root / "plain.pt"), metrics_out=str(root / "plain.json"), learning_rate=1e-3,
                batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001, loss_mode="full",
                card_kl_coefficient=0.0, card_kl_rows="all", decompose_every=0, seed=1,
            )
            loader = lambda path: episodes[Path(path).stem]
            with mock.patch.object(cadence, "load_cadence_episode", loader), mock.patch("builtins.print"):
                cadence.run_train_iteration(SimpleNamespace(**arguments))
                plain = torch.load(root / "plain.pt", weights_only=False)
                for key in cadence.STACK_PUNISH_KEYS:
                    self.assertNotIn(key, plain)
                    self.assertNotIn(key, json.loads((root / "plain.json").read_text()))
                punish = dict(arguments, collection=collection("m1", opponent_mix="stack-punish", punish_margin=1),
                              out=str(root / "punish.pt"), metrics_out=str(root / "punish.json"))
                cadence.run_train_iteration(SimpleNamespace(**punish))
                saved = torch.load(root / "punish.pt", weights_only=False)
                for recorded in (saved, saved["metrics"], json.loads((root / "punish.json").read_text())):
                    self.assertEqual((recorded["opponent_mix"], recorded["punish_margin"]), ("stack-punish", 1))
                # The record changes nothing in the update itself.
                for name, tensor in plain["model_state"].items():
                    self.assertTrue(torch.equal(tensor, saved["model_state"][name]), name)
                after = dict(punish, checkpoint=str(root / "punish.pt"), iteration=1, out=str(root / "out1.pt"),
                             metrics_out=str(root / "out1.json"))
                for name, mix in (("plan2", {}), ("m2", {"opponent_mix": "stack-punish", "punish_margin": 2}),
                                  ("inf", {"opponent_mix": "stack-punish", "punish_margin": "inf"}),
                                  ("league", {"opponent_mix": "snapshot-league"})):
                    with self.assertRaisesRegex(ValueError, "opponent mix, punish margin or punish variant changed within an arm"):
                        cadence.run_train_iteration(SimpleNamespace(**dict(after, collection=collection(name, **mix))))
                cadence.run_train_iteration(SimpleNamespace(**after))
                self.assertEqual(torch.load(root / "out1.pt", weights_only=False)["punish_margin"], 1)
                # A plan arm cannot continue into a stack-punish collection either.
                with self.assertRaisesRegex(ValueError, "opponent mix, punish margin or punish variant changed within an arm"):
                    cadence.run_train_iteration(SimpleNamespace(**dict(
                        arguments, checkpoint=str(root / "plain.pt"), iteration=1, out=str(root / "x.pt"),
                        collection=collection("m1b", opponent_mix="stack-punish", punish_margin=1))))
                for mix, message in (({"punish_margin": 1}, "needs the stack-punish opponent mix"),
                                     ({"opponent_mix": "stack-punish", "punish_margin": -1}, "invalid punish margin"),
                                     ({"opponent_mix": "stack-punish", "punish_margin": True}, "invalid punish margin"),
                                     ({"opponent_mix": "stack-punish"}, "invalid punish margin"),
                                     ({"punish_variant": "impact-sole"}, "needs the stack-punish opponent mix"),
                                     ({"opponent_mix": "stack-punish", "punish_margin": 1, "punish_variant": "decision-shared"},
                                      "invalid punish variant"),
                                     ({"opponent_mix": "stack-punish", "punish_margin": 1, "punish_variant": "x"},
                                      "invalid punish variant")):
                    with self.assertRaisesRegex(ValueError, message):
                        cadence.run_train_iteration(SimpleNamespace(**dict(
                            arguments, out=str(root / "y.pt"), collection=collection("bad", **mix))))
                # The December 9 redesign records its variant; an arm keeps it,
                # and neither punisher's arm continues into the other's.
                sole_mix = {"opponent_mix": "stack-punish", "punish_margin": 1, "punish_variant": "impact-sole"}
                sole = dict(arguments, collection=collection("sole", **sole_mix),
                            out=str(root / "sole.pt"), metrics_out=str(root / "sole.json"))
                cadence.run_train_iteration(SimpleNamespace(**sole))
                saved = torch.load(root / "sole.pt", weights_only=False)
                for recorded in (saved, saved["metrics"], json.loads((root / "sole.json").read_text())):
                    self.assertEqual({key: recorded[key] for key in cadence.STACK_PUNISH_KEYS}, sole_mix)
                self.assertNotIn("punish_variant", torch.load(root / "punish.pt", weights_only=False))
                for checkpoint, mix in (("sole.pt", {"opponent_mix": "stack-punish", "punish_margin": 1}),
                                        ("punish.pt", sole_mix)):
                    with self.assertRaisesRegex(ValueError, "punish variant changed within an arm"):
                        cadence.run_train_iteration(SimpleNamespace(**dict(
                            arguments, checkpoint=str(root / checkpoint), iteration=1, out=str(root / "z.pt"),
                            collection=collection(f"switch-{checkpoint}", **mix))))
                cadence.run_train_iteration(SimpleNamespace(**dict(
                    sole, checkpoint=str(root / "sole.pt"), iteration=1, out=str(root / "sole1.pt"),
                    metrics_out=str(root / "sole1.json"))))
                self.assertEqual(torch.load(root / "sole1.pt", weights_only=False)["punish_variant"], "impact-sole")

    def test_the_spell_trade_weight_is_recorded_and_fixed_for_an_arm(self) -> None:
        import json
        import tempfile
        from types import SimpleNamespace
        from unittest import mock

        def episodes_with(weight: float | None) -> dict:
            built = {f"ep{index}": self._card_choice_episode(130 + index)[0] for index in range(2)}
            for episode_id, episode in built.items():
                header = {**episode["header"], "episode_id": episode_id}
                if weight is not None:
                    header["spell_trade_weight"] = weight
                episode["header"] = header
            return built

        sets = {"none": episodes_with(None), "w10": episodes_with(10), "w3": episodes_with(3)}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            model = seeded_policy()
            training.save_checkpoint(root / "parent.pt", training.checkpoint_payload(
                model=model, optimizer=torch.optim.Adam(model.parameters(), lr=1e-3), phase="bc", seed=7,
                manifest_hash="test", dataset_checksum="test", parent_checkpoint=None, vocab=VOCAB, metrics={},
            ))

            def collection(name: str, episode_set: str, **fields: object) -> str:
                path = root / f"collection-{name}.json"
                path.write_text(json.dumps({"episodes": [
                    {"match_index": index, "header": str(root / episode_set / f"{episode}.json")}
                    for index, episode in enumerate(sets[episode_set])
                ], **fields}))
                return str(path)

            arguments = dict(
                checkpoint=str(root / "parent.pt"), parent=str(root / "parent.pt"),
                collection=collection("plan", "none"), delay_mode="learned", arm="test", iteration=0,
                out=str(root / "plain.pt"), metrics_out=str(root / "plain.json"), learning_rate=1e-3,
                batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001, loss_mode="full",
                card_kl_coefficient=0.0, card_kl_rows="all", decompose_every=0, seed=1,
            )
            loader = lambda path: sets[Path(path).parent.name][Path(path).stem]
            with mock.patch.object(cadence, "load_cadence_episode", loader), mock.patch("builtins.print"):
                cadence.run_train_iteration(SimpleNamespace(**arguments))
                plain = torch.load(root / "plain.pt", weights_only=False)
                self.assertNotIn("spell_trade_weight", plain)
                self.assertNotIn("spell_trade_weight", json.loads((root / "plain.json").read_text()))
                trade = dict(arguments, collection=collection("w10", "w10", spell_trade_weight=10),
                             out=str(root / "trade.pt"), metrics_out=str(root / "trade.json"))
                cadence.run_train_iteration(SimpleNamespace(**trade))
                saved = torch.load(root / "trade.pt", weights_only=False)
                for recorded in (saved, saved["metrics"], json.loads((root / "trade.json").read_text())):
                    self.assertEqual(recorded["spell_trade_weight"], 10)
                # The record changes nothing in the update: the rewards are the
                # collector's, and these episodes carry the same ones.
                for name, tensor in plain["model_state"].items():
                    self.assertTrue(torch.equal(tensor, saved["model_state"][name]), name)
                # Within an arm the weight cannot change, nor appear or vanish.
                after = dict(trade, checkpoint=str(root / "trade.pt"), iteration=1, out=str(root / "out1.pt"),
                             metrics_out=str(root / "out1.json"))
                for name, episode_set, fields in (("plan2", "none", {}), ("w3", "w3", {"spell_trade_weight": 3})):
                    with self.assertRaisesRegex(ValueError, "spell trade weight changed within an arm"):
                        cadence.run_train_iteration(SimpleNamespace(**dict(
                            after, collection=collection(name, episode_set, **fields))))
                cadence.run_train_iteration(SimpleNamespace(**after))
                self.assertEqual(torch.load(root / "out1.pt", weights_only=False)["spell_trade_weight"], 10)
                with self.assertRaisesRegex(ValueError, "spell trade weight changed within an arm"):
                    cadence.run_train_iteration(SimpleNamespace(**dict(
                        arguments, checkpoint=str(root / "plain.pt"), iteration=1, out=str(root / "x.pt"),
                        collection=collection("w10b", "w10", spell_trade_weight=10))))
                # The learner refuses a collection whose episodes carry another
                # weight, and an invalid recorded weight.
                for name, episode_set, fields, message in (
                    ("mixed-a", "none", {"spell_trade_weight": 10}, "spell trade weight None is not the collection's 10"),
                    ("mixed-b", "w10", {}, "spell trade weight 10 is not the collection's None"),
                    ("mixed-c", "w3", {"spell_trade_weight": 10}, "spell trade weight 3 is not the collection's 10"),
                    ("zero", "none", {"spell_trade_weight": 0}, "invalid spell trade weight"),
                    ("negative", "none", {"spell_trade_weight": -1}, "invalid spell trade weight"),
                    ("bool", "none", {"spell_trade_weight": True}, "invalid spell trade weight"),
                    ("text", "none", {"spell_trade_weight": "10"}, "invalid spell trade weight"),
                ):
                    with self.assertRaisesRegex(ValueError, message):
                        cadence.run_train_iteration(SimpleNamespace(**dict(
                            arguments, out=str(root / "y.pt"), collection=collection(name, episode_set, **fields))))

    # Fourteenth comparison, Stage 2: counterfactual Arrows rows.
    def _arrows_branch_episode(self, seed: int, row: int = 17, delta_g: float = 0.4) -> tuple[dict, dict]:
        """A learned-cadence episode whose row `row` has Arrows legal and another
        card sampled, and its branched record with ΔG = delta_g."""
        episode, _ = self._card_choice_episode(seed)
        arrows = cadence.ARROWS_CARD_INDEX
        episode["card_mask"][row, :] = 1
        if int(episode["card_index"][row]) == arrows:
            episode["card_index"][row] = 2
        g_own = float(episode["discounted_return"][row])
        record = {
            "branched": True, "card_index": arrows, "decision_index": row, "tick": int(episode["tick"][row]),
            "g_own": g_own, "g_cast": g_own + delta_g, "delta_g": (g_own + delta_g) - g_own,
        }
        return episode, record

    def test_a_zero_delta_counterfactual_row_is_the_earlier_update(self) -> None:
        episode, record = self._arrows_branch_episode(141, delta_g=0.0)
        plain, plain_model = self._update(episode)
        zero, zero_model = self._update(episode, arrows_branch=record)
        self.assertEqual(zero["gradient_norm"], plain["gradient_norm"])
        for (name, left), (_, right) in zip(plain_model.named_parameters(), zero_model.named_parameters()):
            self.assertTrue(torch.equal(left, right), name)
        self.assertNotIn("arrows_branch", plain)
        self.assertEqual(zero["arrows_branch"]["delta_g"], 0.0)
        self.assertEqual(set(zero["gradient_decomposition"]["group_norms"]),
                         {"policy", "value", "entropy", "arrows_branch"})

    def test_the_counterfactual_row_adds_minus_delta_g_log_pi_arrows_over_count(self) -> None:
        delta = 0.37
        for row in (3, 17, 40):  # rows in the first, second and third microbatch of 16
            episode, record = self._arrows_branch_episode(143, row=row, delta_g=delta)
            update, _ = self._update(episode, arrows_branch=record)
            decomposition = update["gradient_decomposition"]
            self.assertLess(decomposition["relative_residual"], 1e-5)
            # By hand on the pre-update weights: -ΔG * log pi_card(Arrows | s_k) / rows.
            fresh = seeded_policy()
            batch = cadence.episode_batch(episode, row, row + 1, VOCAB["edger"])
            card = training.forward_batch(fresh, batch)["card"][0]
            legal = batch.card_mask[0]
            log_pi = card[cadence.ARROWS_CARD_INDEX] - torch.logsumexp(card[legal], dim=0)
            self.assertTrue(math.isclose(update["arrows_branch"]["arrows_log_probability"], float(log_pi.detach()),
                                         rel_tol=1e-5, abs_tol=1e-6), row)
            term = -delta * log_pi / episode["rows"]
            self.assertTrue(math.isclose(update["arrows_branch"]["loss_term"], float(term.detach()), rel_tol=1e-5), row)
            grads = torch.autograd.grad(term, list(fresh.parameters()), allow_unused=True)
            expected = cadence.grouped_l2([(name, grad) for (name, _), grad in zip(fresh.named_parameters(), grads)])
            measured = decomposition["group_norms"]["arrows_branch"]
            for group in ("card", "trunk"):
                self.assertGreater(expected[group], 0.0, group)
                self.assertTrue(math.isclose(measured[group], expected[group], rel_tol=1e-4), (row, group))
            # The card head's log-probability only: no placement, delay or value gradient.
            for group in ("placement", "delay", "value"):
                self.assertEqual(measured[group], 0.0, (row, group))
            # The other terms are those of the update without the row.
            plain, _ = self._update(episode)
            for component in ("policy", "value", "entropy"):
                for group, value in plain["gradient_decomposition"]["group_norms"][component].items():
                    self.assertTrue(math.isclose(
                        decomposition["group_norms"][component][group], value, rel_tol=1e-6, abs_tol=1e-12),
                        (row, component, group))

    def test_the_counterfactual_row_moves_arrows_with_the_sign_of_delta_g(self) -> None:
        def arrows_after(delta: float) -> float:
            episode, record = self._arrows_branch_episode(147, delta_g=delta)
            model = seeded_policy()
            optimizer = torch.optim.Adam(model.parameters(), lr=1e-2)
            for _ in range(3):
                cadence.train_cadence_episode(
                    model, episode, optimizer, delay_mode="learned", stratum=VOCAB["edger"], batch_size=16,
                    value_loss_weight=0.5, entropy_bonus=0.001, arrows_branch=record,
                )
            batch = cadence.episode_batch(episode, 17, 18, VOCAB["edger"])
            with torch.no_grad():
                card = training.forward_batch(model, batch)["card"][0]
            return float(torch.softmax(card, dim=0)[cadence.ARROWS_CARD_INDEX])

        self.assertGreater(arrows_after(5.0), arrows_after(0.0))
        self.assertLess(arrows_after(-5.0), arrows_after(0.0))

    def test_a_counterfactual_record_must_match_its_episode(self) -> None:
        episode, record = self._arrows_branch_episode(149)
        cases = [
            ({"tick": record["tick"] + 1}, "is at tick"),
            ({"decision_index": episode["rows"]}, "outside the episode"),
            ({"decision_index": True}, "outside the episode"),
            ({"g_own": record["g_own"] + 1e-6}, "not the episode's discounted return"),
            ({"delta_g": record["delta_g"] + 1e-6}, "not G_cast - G_own"),
            ({"g_cast": float("nan")}, "non-finite"),
            ({"branched": False}, "not a branched"),
            ({"card_index": 8}, "not a branched"),
        ]
        for change, message in cases:
            with self.assertRaisesRegex(ValueError, message):
                self._update(episode, arrows_branch={**record, **change})
        sampled = copy.deepcopy(episode)
        sampled["card_index"][17] = cadence.ARROWS_CARD_INDEX
        with self.assertRaisesRegex(ValueError, "sampled Arrows"):
            self._update(sampled, arrows_branch=record)
        illegal = copy.deepcopy(episode)
        illegal["card_mask"][17, cadence.ARROWS_CARD_INDEX] = 0
        with self.assertRaisesRegex(ValueError, "not legal"):
            self._update(illegal, arrows_branch=record)
        for loss_mode in ("critic_only", "critic_head"):
            with self.assertRaisesRegex(ValueError, "no actor loss"):
                self._update(episode, arrows_branch=record, loss_mode=loss_mode)

    def test_counterfactual_arrows_rows_are_recorded_and_fixed_for_an_arm(self) -> None:
        import json
        import tempfile
        from types import SimpleNamespace
        from unittest import mock

        def episodes_with(flag: bool) -> dict:
            built = {}
            for index in range(2):
                episode, record = self._arrows_branch_episode(151 + index, delta_g=0.25)
                header = {**episode["header"], "episode_id": f"ep{index}"}
                if flag:
                    # One branched game and one without an opportunity.
                    header.update(arrows_branch_rows=True, arrows_branch=record if index == 0 else None)
                episode["header"] = header
                built[f"ep{index}"] = episode
            return built

        sets = {"none": episodes_with(False), "rows": episodes_with(True)}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            model = seeded_policy()
            training.save_checkpoint(root / "parent.pt", training.checkpoint_payload(
                model=model, optimizer=torch.optim.Adam(model.parameters(), lr=1e-3), phase="bc", seed=7,
                manifest_hash="test", dataset_checksum="test", parent_checkpoint=None, vocab=VOCAB, metrics={},
            ))

            def collection(name: str, episode_set: str, **fields: object) -> str:
                path = root / f"collection-{name}.json"
                path.write_text(json.dumps({"episodes": [
                    {"match_index": index, "header": str(root / episode_set / f"{episode}.json")}
                    for index, episode in enumerate(sets[episode_set])
                ], **fields}))
                return str(path)

            arguments = dict(
                checkpoint=str(root / "parent.pt"), parent=str(root / "parent.pt"),
                collection=collection("plan", "none"), delay_mode="learned", arm="test", iteration=0,
                out=str(root / "plain.pt"), metrics_out=str(root / "plain.json"), learning_rate=1e-3,
                batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001, loss_mode="full",
                card_kl_coefficient=0.0, card_kl_rows="all", decompose_every=0, seed=1,
            )
            loader = lambda path: copy.deepcopy(sets[Path(path).parent.name][Path(path).stem])
            with mock.patch.object(cadence, "load_cadence_episode", loader), mock.patch("builtins.print"):
                cadence.run_train_iteration(SimpleNamespace(**arguments))
                plain = torch.load(root / "plain.pt", weights_only=False)
                self.assertNotIn("arrows_branch_rows", plain)
                self.assertNotIn("arrows_branch", json.loads((root / "plain.json").read_text()))
                rows = dict(arguments, collection=collection("rows", "rows", arrows_branch_rows=True),
                            out=str(root / "rows.pt"), metrics_out=str(root / "rows.json"))
                cadence.run_train_iteration(SimpleNamespace(**rows))
                saved = torch.load(root / "rows.pt", weights_only=False)
                metrics = json.loads((root / "rows.json").read_text())
                for recorded in (saved, saved["metrics"], metrics):
                    self.assertIs(recorded["arrows_branch_rows"], True)
                self.assertEqual(metrics["arrows_branch"]["branch_rows"], 1)
                self.assertEqual(metrics["arrows_branch"]["episodes"], 2)
                self.assertTrue(math.isclose(metrics["arrows_branch"]["delta_g"]["mean"], 0.25, rel_tol=1e-9))
                self.assertEqual([("arrows_branch" in update) for update in metrics["updates"]], [True, False])
                # The added row changes the update.
                self.assertFalse(all(torch.equal(tensor, saved["model_state"][name])
                                     for name, tensor in plain["model_state"].items()))
                # Within an arm the setting cannot appear or vanish.
                after = dict(rows, checkpoint=str(root / "rows.pt"), iteration=1, out=str(root / "out1.pt"),
                             metrics_out=str(root / "out1.json"))
                with self.assertRaisesRegex(ValueError, "counterfactual Arrows rows changed within an arm"):
                    cadence.run_train_iteration(SimpleNamespace(**dict(after, collection=collection("plan2", "none"))))
                cadence.run_train_iteration(SimpleNamespace(**after))
                self.assertIs(torch.load(root / "out1.pt", weights_only=False)["arrows_branch_rows"], True)
                with self.assertRaisesRegex(ValueError, "counterfactual Arrows rows changed within an arm"):
                    cadence.run_train_iteration(SimpleNamespace(**dict(
                        arguments, checkpoint=str(root / "plain.pt"), iteration=1, out=str(root / "x.pt"),
                        collection=collection("rows2", "rows", arrows_branch_rows=True))))
                # Mixed collections, invalid records and combinations are refused.
                for name, episode_set, fields, message in (
                    ("mixed-a", "none", {"arrows_branch_rows": True}, "rows setting is not the collection's"),
                    ("mixed-b", "rows", {}, "rows setting is not the collection's"),
                    ("invalid", "rows", {"arrows_branch_rows": 1}, "invalid arrows_branch_rows"),
                    ("trade", "rows", {"arrows_branch_rows": True, "spell_trade_weight": 3},
                     "plan opponents and no spell trade term"),
                ):
                    with self.assertRaisesRegex(ValueError, message):
                        cadence.run_train_iteration(SimpleNamespace(**dict(
                            arguments, out=str(root / "y.pt"), collection=collection(name, episode_set, **fields))))
                missing = sets["rows"]["ep1"]
                del missing["header"]["arrows_branch"]
                with self.assertRaisesRegex(ValueError, "has no counterfactual Arrows record"):
                    cadence.run_train_iteration(SimpleNamespace(**dict(
                        arguments, out=str(root / "z.pt"),
                        collection=collection("missing", "rows", arrows_branch_rows=True))))

    def test_heldout_capture_below_the_parent_is_flagged(self) -> None:
        def capture(rows: int, argmax: int, p: float | None) -> dict:
            entry = {
                "rows": rows, "fireball_argmax": argmax,
                "capture_rate": argmax / rows if rows else None, "mean_p_fireball": p,
            }
            return {"lethal": entry, "cluster": entry, "opportunity": entry}

        below = cadence.opportunity_capture_against_parent(capture(10, 2, 0.3), capture(10, 3, 0.2))
        self.assertIs(below["capture_rate_below_parent"], True)
        self.assertIs(below["mean_p_fireball_below_parent"], False)
        equal = cadence.opportunity_capture_against_parent(capture(10, 0, 0.1), capture(10, 0, 0.1))
        self.assertIs(equal["capture_rate_below_parent"], False)
        self.assertIs(equal["mean_p_fireball_below_parent"], False)
        empty = cadence.opportunity_capture_against_parent(capture(0, 0, None), capture(0, 0, None))
        self.assertIsNone(empty["capture_rate_below_parent"])
        self.assertIsNone(empty["mean_p_fireball_below_parent"])

    def test_critic_only_moves_the_actor_only_through_the_trunk(self) -> None:
        _, episode = synthetic_episode(40, mode="fixed_one_tick", seed=13)
        model = seeded_policy()
        before = copy.deepcopy(model.state_dict())
        update = cadence.train_cadence_episode(
            model, episode, torch.optim.Adam(model.parameters(), lr=1e-3), delay_mode="fixed_one_tick",
            stratum=VOCAB["edger"], batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001,
            loss_mode="critic_only", decompose=True,
        )
        after = model.state_dict()
        changed = {name for name in before if not torch.equal(before[name], after[name])}
        prefixes = {name.split(".")[0] for name in changed}
        actor_only = set(cadence.PARAMETER_GROUPS["card"] + cadence.PARAMETER_GROUPS["placement"]
                         + cadence.PARAMETER_GROUPS["delay"])
        self.assertFalse(prefixes & actor_only, prefixes)
        self.assertTrue(prefixes & set(cadence.PARAMETER_GROUPS["trunk"]))
        self.assertIn("value_head", prefixes)
        self.assertEqual(set(update["gradient_decomposition"]["group_norms"]), {"value"})
        self.assertIsNone(update["gradient_decomposition"]["trunk_cosine_policy_value"])
        self.assertLess(update["gradient_decomposition"]["relative_residual"], 1e-6)
        # The actor output still moves because the shared trunk moved.
        batch = cadence.episode_batch(episode, 0, 40, VOCAB["edger"])
        reference = seeded_policy()
        with torch.no_grad():
            self.assertFalse(torch.equal(
                training.forward_batch(model, batch)["card"], training.forward_batch(reference, batch)["card"]
            ))

    def test_value_detached_keeps_value_gradients_out_of_the_trunk(self) -> None:
        _, episode = synthetic_episode(40, mode="fixed_one_tick", seed=17)
        model = seeded_policy()
        before = copy.deepcopy(model.state_dict())
        update = cadence.train_cadence_episode(
            model, episode, torch.optim.Adam(model.parameters(), lr=1e-3), delay_mode="fixed_one_tick",
            stratum=VOCAB["edger"], batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001,
            loss_mode="value_detached", decompose=True,
        )
        norms = update["gradient_decomposition"]["group_norms"]
        self.assertEqual(norms["value"]["trunk"], 0.0)
        self.assertGreater(norms["value"]["value"], 0.0)
        self.assertGreater(norms["policy"]["trunk"], 0.0)
        self.assertFalse(torch.equal(before["value_head.weight"], model.state_dict()["value_head.weight"]))
        self.assertFalse(torch.equal(before["card_head.weight"], model.state_dict()["card_head.weight"]))
        with self.assertRaises(ValueError):
            cadence.train_cadence_episode(
                model, episode, torch.optim.Adam(model.parameters()), delay_mode="fixed_one_tick",
                stratum=0, batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001, loss_mode="nope",
            )

    def test_critic_head_changes_only_the_value_head(self) -> None:
        _, episode = synthetic_episode(40, mode="learned", seed=19)
        model = seeded_policy()
        before = copy.deepcopy(model.state_dict())
        optimizer = torch.optim.Adam(model.parameters(), lr=1e-3)
        for _ in range(3):
            update = cadence.train_cadence_episode(
                model, episode, optimizer, delay_mode="learned",
                stratum=VOCAB["edger"], batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001,
                loss_mode="critic_head", decompose=True, reference=seeded_policy(7),
            )
        after = model.state_dict()
        changed = {name.split(".")[0] for name in before if not torch.equal(before[name], after[name])}
        self.assertIn("value_head", changed)
        self.assertLessEqual(changed, set(cadence.CRITIC_HEAD_MODULES))
        self.assertEqual(cadence.actor_differences(model, seeded_policy()), [])
        norms = update["gradient_decomposition"]["group_norms"]
        self.assertEqual(set(norms), {"value"})
        for group in ("trunk", "card", "placement", "delay"):
            self.assertEqual(norms["value"][group], 0.0, group)
            self.assertEqual(update["group_gradient_norms"][group], 0.0, group)
        # Every actor output is the untouched policy's.
        batch = cadence.episode_batch(episode, 0, 40, VOCAB["edger"])
        reference = seeded_policy()
        with torch.no_grad():
            trained, untouched = training.forward_batch(model, batch), training.forward_batch(reference, batch)
            for head in ("card", "fused"):
                self.assertTrue(torch.equal(trained[head], untouched[head]), head)
        with self.assertRaisesRegex(ValueError, "critic_head has no actor loss"):
            cadence.train_cadence_episode(
                model, episode, torch.optim.Adam(model.parameters()), delay_mode="learned",
                stratum=0, batch_size=16, value_loss_weight=0.5, entropy_bonus=0.001,
                loss_mode="critic_head", reference=seeded_policy(7), card_kl_coefficient=0.05,
            )

    def test_conditional_metrics_use_choice_and_play_denominators(self) -> None:
        _, episode = synthetic_episode(36, mode="fixed_one_tick", seed=19)
        forced = [1, 4, 5, 9, 20, 21, 22]
        for row in forced:
            episode["card_mask"][row] = 0
            episode["card_mask"][row, 0] = 1
            episode["card_index"][row] = 0
            episode["behavior_placement_log_probability"][row] = 0.0
        model = seeded_policy()
        batch = cadence.episode_batch(episode, 0, 36, VOCAB["edger"])
        with torch.no_grad():
            entropies = cadence.head_entropies(training.forward_batch(model, batch), batch)
        choice = torch.ones(36, dtype=torch.bool)
        choice[forced] = False
        play = batch.card != 0
        update = cadence.train_cadence_episode(
            model, episode, torch.optim.Adam(model.parameters(), lr=1e-3), delay_mode="fixed_one_tick",
            stratum=VOCAB["edger"], batch_size=8, value_loss_weight=0.5, entropy_bonus=0.001,
        )
        self.assertEqual(update["choice_rows"], 36 - len(forced))
        self.assertEqual(update["_choice_mask"], choice.tolist())
        self.assertEqual(update["_play_mask"], play.tolist())
        self.assertTrue(math.isclose(
            update["card_entropy_given_choice"], float(entropies["card"][choice].mean()), rel_tol=1e-5))
        self.assertTrue(math.isclose(
            update["placement_entropy_given_play"], float(entropies["placement"][play].mean()), rel_tol=1e-5))
        # Forced-PASS rows have exactly zero card entropy.
        self.assertTrue(torch.all(entropies["card"][~choice] == 0))

    def test_train_iteration_records_loss_mode_and_conditional_metrics(self) -> None:
        import json
        import tempfile
        from types import SimpleNamespace
        from unittest import mock

        episodes = {
            f"ep{index}": synthetic_episode(24 + index, mode="fixed_one_tick", seed=40 + index)[1]
            for index in range(3)
        }
        for episode_id, episode in episodes.items():
            episode["header"] = {**episode["header"], "episode_id": episode_id}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            model = seeded_policy()
            parent = {
                "schema_version": cadence.DIAGNOSTIC_CHECKPOINT_SCHEMA, "checkpoint_id": "parent",
                "delay_mode": "fixed_one_tick", "loss_mode": "critic_only",
                "model_state": model.state_dict(),
                "optimizer_state": torch.optim.Adam(model.parameters(), lr=1e-3).state_dict(),
                "opponent_stratum_vocabulary": VOCAB,
            }
            torch.save(parent, root / "parent.pt")
            (root / "collection.json").write_text(json.dumps({"episodes": [
                {"match_index": index, "header": str(root / f"{name}.json")}
                for index, name in enumerate(episodes)
            ]}))
            arguments = dict(
                checkpoint=str(root / "parent.pt"), parent=str(root / "parent.pt"),
                collection=str(root / "collection.json"), delay_mode="fixed_one_tick",
                arm="test", iteration=0, out=str(root / "out.pt"),
                metrics_out=str(root / "metrics.json"), learning_rate=1e-3, batch_size=16,
                value_loss_weight=0.5, entropy_bonus=0.001, loss_mode="full",
                card_kl_coefficient=0.0, card_kl_rows="all", decompose_every=2, seed=1,
            )
            loader = lambda path: episodes[Path(path).stem]
            with mock.patch.object(cadence, "load_cadence_episode", loader), \
                    mock.patch("builtins.print"):
                with self.assertRaises(ValueError):
                    cadence.run_train_iteration(SimpleNamespace(**arguments))
                arguments["loss_mode"] = "critic_only"
                cadence.run_train_iteration(SimpleNamespace(**arguments))
                # The card KL coefficient is fixed for the whole arm, like the loss mode.
                with self.assertRaisesRegex(ValueError, "card KL coefficient changed"):
                    cadence.run_train_iteration(SimpleNamespace(**{
                        **arguments, "checkpoint": str(root / "out.pt"), "iteration": 1,
                        "out": str(root / "out1.pt"), "card_kl_coefficient": 0.05,
                    }))
                with self.assertRaisesRegex(ValueError, "card KL rows changed"):
                    cadence.run_train_iteration(SimpleNamespace(**{
                        **arguments, "checkpoint": str(root / "out.pt"), "iteration": 1,
                        "out": str(root / "out1.pt"), "card_kl_rows": "opportunity",
                    }))
            metrics = json.loads((root / "metrics.json").read_text())
            saved = torch.load(root / "out.pt", weights_only=False)
            self.assertEqual(saved["loss_mode"], "critic_only")
            self.assertEqual(saved["card_kl_coefficient"], 0.0)
            self.assertEqual(saved["card_kl_rows"], "all")
            self.assertEqual(metrics["loss_mode"], "critic_only")
            self.assertEqual(metrics["card_kl_coefficient"], 0.0)
            self.assertEqual(metrics["card_kl_rows"], "all")
            self.assertEqual(
                metrics["conditional"]["opportunity_rows"],
                sum(update["opportunity_rows"] for update in metrics["updates"]),
            )
            # Measured against the parent even without the penalty; the trunk moved.
            self.assertGreater(metrics["conditional"]["card_kl_to_reference_given_choice"], 0.0)
            self.assertEqual(metrics["gradient_decomposition"]["episodes"], 2)
            self.assertEqual(set(metrics["gradient_decomposition"]["per_component_group_mean"]), {"value"})
            conditional = metrics["conditional"]
            rows = sum(episode["rows"] for episode in episodes.values())
            self.assertEqual(conditional["rows"], rows)
            self.assertEqual(conditional["choice_rows"] + conditional["forced_pass_rows"], rows)
            self.assertEqual(conditional["play_rows"], metrics["budget"]["play_rows"])
            self.assertEqual(metrics["effective_update_l2"]["per_group_mean"]["card"], 0.0)
            self.assertGreater(metrics["effective_update_l2"]["per_group_mean"]["trunk"], 0.0)

    def test_train_iteration_refuses_mixed_reward_versions(self) -> None:
        import json
        import tempfile
        from types import SimpleNamespace
        from unittest import mock

        v1, v2 = cadence.REWARD_VERSIONS
        episodes = {
            f"ep{index}": synthetic_episode(12, mode="fixed_one_tick", seed=70 + index)[1]
            for index in range(2)
        }
        for episode_id, episode in episodes.items():
            episode["header"] = {**episode["header"], "episode_id": episode_id, "reward_version": v2}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            model = seeded_policy()
            torch.save({
                "schema_version": cadence.DIAGNOSTIC_CHECKPOINT_SCHEMA, "checkpoint_id": "parent",
                "delay_mode": "fixed_one_tick", "loss_mode": "critic_only", "reward_version": v2,
                "model_state": model.state_dict(),
                "optimizer_state": torch.optim.Adam(model.parameters(), lr=1e-3).state_dict(),
                "opponent_stratum_vocabulary": VOCAB,
            }, root / "parent.pt")

            def write_collection(version: str | None) -> None:
                collection = {"episodes": [
                    {"match_index": index, "header": str(root / f"{name}.json")}
                    for index, name in enumerate(episodes)
                ]}
                if version is not None:
                    collection["reward_version"] = version
                (root / "collection.json").write_text(json.dumps(collection))

            arguments = dict(
                checkpoint=str(root / "parent.pt"), parent=str(root / "parent.pt"),
                collection=str(root / "collection.json"), delay_mode="fixed_one_tick",
                arm="test", iteration=0, out=str(root / "out.pt"),
                metrics_out=str(root / "metrics.json"), learning_rate=1e-3, batch_size=16,
                value_loss_weight=0.5, entropy_bonus=0.001, loss_mode="critic_only",
                card_kl_coefficient=0.0, card_kl_rows="all", decompose_every=0, seed=1,
                reward_version=v2,
            )
            loader = lambda path: episodes[Path(path).stem]
            with mock.patch.object(cadence, "load_cadence_episode", loader), \
                    mock.patch("builtins.print"):
                # A collection without a version is v1, so it does not match a v2 arm.
                write_collection(None)
                with self.assertRaisesRegex(ValueError, "collection reward version"):
                    cadence.run_train_iteration(SimpleNamespace(**arguments))
                # Episodes must all carry the arm's version.
                write_collection(v2)
                episodes["ep1"]["header"]["reward_version"] = v1
                with self.assertRaisesRegex(ValueError, "episode .* reward version"):
                    cadence.run_train_iteration(SimpleNamespace(**arguments))
                episodes["ep1"]["header"]["reward_version"] = v2
                cadence.run_train_iteration(SimpleNamespace(**arguments))
                saved = torch.load(root / "out.pt", weights_only=False)
                self.assertEqual(saved["reward_version"], v2)
                self.assertEqual(json.loads((root / "metrics.json").read_text())["reward_version"], v2)
                # The version is fixed for the whole arm.
                with self.assertRaisesRegex(ValueError, "reward version changed within an arm"):
                    cadence.run_train_iteration(SimpleNamespace(**{
                        **arguments, "checkpoint": str(root / "out.pt"), "iteration": 1,
                        "out": str(root / "out1.pt"), "reward_version": v1,
                    }))
                with self.assertRaisesRegex(ValueError, "--reward-version must be one of"):
                    cadence.run_train_iteration(SimpleNamespace(**{**arguments, "reward_version": "nope"}))

    def test_an_arm_warm_starts_only_from_a_critic_head_warm_up_of_its_parent(self) -> None:
        import json
        import tempfile
        from types import SimpleNamespace
        from unittest import mock

        v1, v2 = cadence.REWARD_VERSIONS
        episodes = {
            f"ep{index}": synthetic_episode(16, mode="learned", seed=90 + index)[1]
            for index in range(2)
        }
        for episode_id, episode in episodes.items():
            episode["header"] = {**episode["header"], "episode_id": episode_id}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)

            def save_parent(name: str, seed: int) -> None:
                # BC parents are production-schema checkpoints, as in the comparisons.
                torch.save({
                    "schema_version": training.CHECKPOINT_SCHEMA, "checkpoint_id": name,
                    "model_state": seeded_policy(seed).state_dict(), "opponent_stratum_vocabulary": VOCAB,
                }, root / f"{name}.pt")

            save_parent("parent", 20260926)
            save_parent("other", 5)
            (root / "collection.json").write_text(json.dumps({"episodes": [
                {"match_index": index, "header": str(root / f"{name}.json")}
                for index, name in enumerate(episodes)
            ]}))
            base = dict(
                checkpoint=str(root / "parent.pt"), parent=str(root / "parent.pt"),
                collection=str(root / "collection.json"), delay_mode="learned",
                arm="warm", iteration=0, out=str(root / "warm.pt"),
                metrics_out=str(root / "warm-metrics.json"), learning_rate=1e-3, batch_size=16,
                value_loss_weight=0.5, entropy_bonus=0.001, loss_mode="critic_head",
                card_kl_coefficient=0.0, card_kl_rows="all", decompose_every=0, seed=1,
                reward_version=v1, start_from_warmup=False,
            )
            rl = {**base, "checkpoint": str(root / "warm.pt"), "arm": "rl", "loss_mode": "full",
                  "out": str(root / "rl0.pt"), "metrics_out": str(root / "rl0-metrics.json"),
                  "start_from_warmup": True}
            run = lambda **overrides: cadence.run_train_iteration(SimpleNamespace(**overrides))
            loader = lambda path: episodes[Path(path).stem]
            with mock.patch.object(cadence, "load_cadence_episode", loader), \
                    mock.patch("builtins.print"):
                run(**base)
                warm, warm_model = cadence.load_any_checkpoint(root / "warm.pt")
                _, parent_model = cadence.load_any_checkpoint(root / "parent.pt")
                self.assertEqual(warm["loss_mode"], "critic_head")
                self.assertEqual(cadence.actor_differences(warm_model, parent_model), [])
                self.assertFalse(torch.equal(
                    warm_model.state_dict()["value_head.weight"], parent_model.state_dict()["value_head.weight"]
                ))
                # The exported actor is the parent's, weight for weight.
                for name in ("parent", "warm"):
                    cadence.run_export(SimpleNamespace(
                        checkpoint=str(root / f"{name}.pt"), out=str(root / f"{name}.json"), model_id=name,
                    ))
                self.assertEqual(
                    json.loads((root / "warm.json").read_text())["weights"],
                    json.loads((root / "parent.json").read_text())["weights"],
                )
                # Without the flag, a full arm cannot continue a critic_head arm.
                with self.assertRaisesRegex(ValueError, "loss mode changed within an arm"):
                    run(**{**rl, "start_from_warmup": False})
                with self.assertRaisesRegex(ValueError, "used reward"):
                    run(**{**rl, "reward_version": v2})
                with self.assertRaisesRegex(ValueError, "different parent"):
                    run(**{**rl, "parent": str(root / "other.pt")})
                with self.assertRaisesRegex(ValueError, "different delay mode"):
                    run(**{**rl, "delay_mode": "fixed_one_tick"})
                with self.assertRaisesRegex(ValueError, "continues its warm-up"):
                    run(**{**rl, "loss_mode": "critic_head"})
                with self.assertRaisesRegex(ValueError, "needs a diagnostic critic_head checkpoint"):
                    run(**{**rl, "checkpoint": str(root / "parent.pt")})
                run(**{**base, "loss_mode": "critic_only", "arm": "conly", "out": str(root / "conly.pt"),
                       "metrics_out": str(root / "conly-metrics.json")})
                with self.assertRaisesRegex(ValueError, "needs a critic_head warm-up, not critic_only"):
                    run(**{**rl, "checkpoint": str(root / "conly.pt")})
                tampered = torch.load(root / "warm.pt", weights_only=False)
                tampered["model_state"]["card_head.bias"] = tampered["model_state"]["card_head.bias"] + 1e-6
                torch.save(tampered, root / "tampered.pt")
                with self.assertRaisesRegex(ValueError, "changed actor parameters: card_head.bias"):
                    run(**{**rl, "checkpoint": str(root / "tampered.pt")})
                self.assertFalse((root / "rl0.pt").exists())

                run(**rl)
                rl0 = torch.load(root / "rl0.pt", weights_only=False)
                metrics = json.loads((root / "rl0-metrics.json").read_text())
                self.assertFalse(metrics["optimizer_restored"])
                self.assertEqual(rl0["loss_mode"], "full")
                self.assertEqual(rl0["root_parent_checkpoint_id"], "parent")
                self.assertEqual(rl0["warm_start"], {
                    "checkpoint_id": "edger_v2_cadence_warm_iter0", "arm": "warm", "iteration": 0,
                    "reward_version": v1, "checkpoint_sha256": training.sha256_file(root / "warm.pt"),
                })
                self.assertEqual(metrics["warm_start"], rl0["warm_start"])
                # The first full update starts from the warmed critic with fresh Adam:
                # the same as a cold start whose critic head was replaced.
                cold = copy.deepcopy(parent_model)
                cold.value_head.load_state_dict(warm_model.value_head.state_dict())
                cold.value_stratum_embedding.load_state_dict(warm_model.value_stratum_embedding.state_dict())
                torch.save({
                    "schema_version": cadence.DIAGNOSTIC_CHECKPOINT_SCHEMA, "checkpoint_id": "parent",
                    "delay_mode": "learned", "loss_mode": "full", "model_state": cold.state_dict(),
                    "optimizer_state": torch.optim.Adam(cold.parameters(), lr=1e-3).state_dict(),
                    "opponent_stratum_vocabulary": VOCAB,
                }, root / "cold.pt")
                run(**{**rl, "checkpoint": str(root / "cold.pt"), "start_from_warmup": False,
                       "out": str(root / "cold0.pt"), "metrics_out": str(root / "cold0-metrics.json")})
                cold0 = torch.load(root / "cold0.pt", weights_only=False)
                for name, tensor in rl0["model_state"].items():
                    self.assertTrue(torch.equal(tensor, cold0["model_state"][name]), name)
                # Later iterations continue normally and keep the warm-start record.
                run(**{**rl, "checkpoint": str(root / "rl0.pt"), "iteration": 1, "start_from_warmup": False,
                       "out": str(root / "rl1.pt"), "metrics_out": str(root / "rl1-metrics.json")})
                rl1 = torch.load(root / "rl1.pt", weights_only=False)
                self.assertEqual(rl1["warm_start"], rl0["warm_start"])
                self.assertTrue(json.loads((root / "rl1-metrics.json").read_text())["optimizer_restored"])

    def test_snapshot_games_use_their_explicit_stratum(self) -> None:
        # Snapshot league games name their stratum; the label is a snapshot id.
        header = {"episode_id": "it1-pair1-blue", "opponent": "snapshot_iter0", "opponent_stratum": "edger"}
        self.assertEqual(cadence.episode_stratum(header, VOCAB), VOCAB["edger"])
        with self.assertRaisesRegex(ValueError, "not in the parent vocabulary"):
            cadence.episode_stratum({**header, "opponent_stratum": "snapshot"}, VOCAB)
        # Every other game keeps the existing lookup, unknown opponents at 0.
        self.assertEqual(cadence.episode_stratum({"opponent": "edger_heuristic"}, VOCAB), VOCAB["edger_heuristic"])
        self.assertEqual(cadence.episode_stratum({"opponent": "snapshot_iter0"}, VOCAB), 0)

    def test_vtrace_discount_follows_recorded_intervals(self) -> None:
        values = [0.2, -0.1, 0.4]
        result = cadence.vtrace_recursion(
            values=values, target_log_probabilities=[0.0] * 3, behavior_log_probabilities=[0.0] * 3,
            rewards=[0.01, -0.02, 1.0], delay_ticks=[1, 1, 1], per_tick_gamma=0.9997,
        )
        # On-policy with unit ratios, V-trace reduces to discounted returns.
        expected_last = 1.0
        expected_middle = -0.02 + 0.9997 * expected_last
        expected_first = 0.01 + 0.9997 * expected_middle
        for got, want in zip(result["targets"], [expected_first, expected_middle, expected_last]):
            self.assertTrue(math.isclose(got, want, rel_tol=1e-12, abs_tol=1e-12))
        sparse = cadence.vtrace_recursion(
            values=values, target_log_probabilities=[0.0] * 3, behavior_log_probabilities=[0.0] * 3,
            rewards=[0.01, -0.02, 1.0], delay_ticks=[40, 1, 1], per_tick_gamma=0.9997,
        )
        self.assertTrue(math.isclose(sparse["targets"][0], 0.01 + 0.9997**40 * expected_middle, rel_tol=1e-12))



class MirroredBehaviourProbabilityTest(unittest.TestCase):
    """Fifteenth comparison (docs/EDGER_LANE_VARIETY_COMPARISON.md): a mirrored
    copy of a sampled row was generated by drawing a ~ mu(.|s) and reflecting
    it, so the probability that produced (M(s), M(a)) is mu(a|s). Its V-trace
    behaviour log-probability must be the original sampled one, not the
    draft's log mu(M(a)|M(s)), which differs whenever the behaviour policy has
    a lane habit. Validation only: no mirrored training exists."""

    MIRROR = {"west": "east", "east": "west", "pass": "pass"}

    def test_the_original_sampled_probability_gives_an_unbiased_importance_weight(self) -> None:
        # A behaviour policy with a west habit at s and the same habit at
        # M(s), so mu(M(a)|M(s)) != mu(a|s); any target and rewards at M(s).
        mu_s = {"west": 0.7, "east": 0.2, "pass": 0.1}
        mu_mirror = {"west": 0.7, "east": 0.2, "pass": 0.1}
        pi_mirror = {"west": 0.25, "east": 0.6, "pass": 0.15}
        reward_mirror = {"west": 1.0, "east": -0.5, "pass": 0.2}
        on_policy = sum(pi_mirror[b] * reward_mirror[b] for b in pi_mirror)
        # Exact expectation over the draw a ~ mu(.|s) of the mirrored row's
        # importance-weighted reward.
        corrected = sum(mu_s[a] * pi_mirror[self.MIRROR[a]] / mu_s[a] * reward_mirror[self.MIRROR[a]] for a in mu_s)
        draft = sum(mu_s[a] * pi_mirror[self.MIRROR[a]] / mu_mirror[self.MIRROR[a]] * reward_mirror[self.MIRROR[a]]
                    for a in mu_s)
        self.assertTrue(math.isclose(corrected, on_policy, rel_tol=1e-12))
        self.assertGreater(abs(draft - on_policy), 0.1)
        # With a mirror-symmetric behaviour policy the two denominators agree.
        symmetric_mirror = {b: mu_s[self.MIRROR[b]] for b in mu_s}
        draft_symmetric = sum(mu_s[a] * pi_mirror[self.MIRROR[a]] / symmetric_mirror[self.MIRROR[a]]
                              * reward_mirror[self.MIRROR[a]] for a in mu_s)
        self.assertTrue(math.isclose(draft_symmetric, on_policy, rel_tol=1e-12))

    def test_a_mirrored_copy_is_the_same_vtrace_evidence_only_with_the_sampled_denominator(self) -> None:
        # One sampled episode: actions, the asymmetric behaviour's
        # probabilities at s and at M(s), and a mirror-equivariant target with
        # a mirror-invariant critic (pi(M(a)|M(s)) = pi(a|s), V(M(s)) = V(s)).
        actions = ["west", "west", "east", "pass", "west"]
        mu_at_s = {"west": 0.7, "east": 0.2, "pass": 0.1}
        mu_at_mirror = {"west": 0.7, "east": 0.2, "pass": 0.1}
        pi = [{"west": 0.5, "east": 0.4, "pass": 0.1}, {"west": 0.9, "east": 0.05, "pass": 0.05},
              {"west": 0.1, "east": 0.85, "pass": 0.05}, {"west": 0.3, "east": 0.3, "pass": 0.4},
              {"west": 0.6, "east": 0.3, "pass": 0.1}]
        values = [0.1, 0.3, -0.2, 0.05, 0.4]
        rewards = [0.0, 0.01, -0.03, 0.0, 1.0]
        delays = [12, 30, 7, 50, 3]
        original = cadence.vtrace_recursion(
            values=values,
            target_log_probabilities=[math.log(pi[t][a]) for t, a in enumerate(actions)],
            behavior_log_probabilities=[math.log(mu_at_s[a]) for a in actions],
            rewards=rewards, delay_ticks=delays, per_tick_gamma=0.9997,
        )
        mirrored_target = [math.log(pi[t][a]) for t, a in enumerate(actions)]  # pi(M(a)|M(s)) = pi(a|s)
        corrected = cadence.vtrace_recursion(
            values=values, target_log_probabilities=mirrored_target,
            behavior_log_probabilities=[math.log(mu_at_s[a]) for a in actions],
            rewards=rewards, delay_ticks=delays, per_tick_gamma=0.9997,
        )
        draft = cadence.vtrace_recursion(
            values=values, target_log_probabilities=mirrored_target,
            behavior_log_probabilities=[math.log(mu_at_mirror[self.MIRROR[a]]) for a in actions],
            rewards=rewards, delay_ticks=delays, per_tick_gamma=0.9997,
        )
        for key in ("targets", "advantages", "ratios"):
            self.assertEqual(corrected[key], original[key])
        # The draft's denominators inflate the ratio of every reflected west
        # play (mu(east|M(s)) = 0.2 instead of 0.7) and change the targets.
        self.assertNotEqual(draft["targets"], original["targets"])
        self.assertTrue(math.isclose(draft["ratios"][0], (0.5 / 0.2), rel_tol=1e-12))
        self.assertTrue(math.isclose(original["ratios"][0], (0.5 / 0.7), rel_tol=1e-12))

if __name__ == "__main__":
    unittest.main()
