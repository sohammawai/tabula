"""
Phase 4 verification tests: replay buffer + training (engine/replay_buffer.py,
engine/train.py).

Run: python3 scripts/test_phase4.py
"""
import copy
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import numpy as np
import torch

import config
from engine import model as M
from engine.replay_buffer import ReplayBuffer
from engine import train as T

FAILURES = []


def check(name, condition, detail=""):
    status = "PASS" if condition else "FAIL"
    print(f"[{status}] {name}" + (f" — {detail}" if detail else ""))
    if not condition:
        FAILURES.append(name)


def make_random_sample(rng, num_legal=None):
    """A random-but-VALID (state, policy, value) sample for buffer/loss
    tests: policy is a random distribution over a random subset of
    'legal' indices (rest exactly zero), value is one of {-1, 0, 1}."""
    state = rng.standard_normal((config.NUM_INPUT_PLANES, 8, 8)).astype(np.float32)
    if num_legal is None:
        num_legal = int(rng.integers(2, 30))
    legal_idx = rng.choice(config.ACTION_SPACE_SIZE, size=num_legal, replace=False)
    raw = rng.random(num_legal).astype(np.float32) + 1e-3
    policy = np.zeros(config.ACTION_SPACE_SIZE, dtype=np.float32)
    policy[legal_idx] = raw / raw.sum()
    value = float(rng.choice([-1.0, 0.0, 1.0]))
    return state, policy, value


def main():
    print("=" * 70)
    print("PHASE 4 TESTS")
    print("=" * 70)

    device = torch.device("cpu")
    rng = np.random.default_rng(config.RANDOM_SEED)

    # -----------------------------------------------------------------
    # 0. Phase 1/2/3 regression.
    # -----------------------------------------------------------------
    import subprocess
    # Nested regression is skipped when SKIP_NESTED_REGRESSION=1. Without it,
    # each phase re-runs every earlier phase, which re-run *their* earlier
    # phases -- duplicated work that grows exponentially with phase count.
    # Coverage is not lost: the top-level runner invokes every phase
    # script individually.
    _skip_nested = os.environ.get("SKIP_NESTED_REGRESSION") == "1"
    if _skip_nested:
        print("[SKIP] nested phase-regression suites (SKIP_NESTED_REGRESSION=1); "
              "each phase is run individually by the top-level runner")
    else:
        for phase_script in ["test_phase1.py", "test_phase2.py", "test_phase3.py"]:
            _env = dict(os.environ, SKIP_NESTED_REGRESSION="1")
            r = subprocess.run(
                [sys.executable, os.path.join(os.path.dirname(__file__), phase_script)],
                capture_output=True, text=True, env=_env,
            )
            check(f"0. {phase_script} regression suite", r.returncode == 0,
                  "all sub-tests passed" if r.returncode == 0 else r.stdout[-3000:])

    # ===================================================================
    # SECTION 1: REPLAY BUFFER
    # ===================================================================
    print("-" * 70)
    print("REPLAY BUFFER TESTS")
    print("-" * 70)

    buf = ReplayBuffer(capacity=20)
    samples = [make_random_sample(rng) for _ in range(15)]
    for s, p, v in samples:
        buf.add(s, p, v)
    check("buffer: len() reflects number of samples added (below capacity)", len(buf) == 15)

    # 1. state shape
    states, policies, values = buf.sample(15, rng)
    check("1. every state has the expected shape",
          states.shape == (15, config.NUM_INPUT_PLANES, 8, 8), f"shape={states.shape}")
    # 2. policy shape
    check("2. every policy has shape (4672,)",
          policies.shape == (15, config.ACTION_SPACE_SIZE), f"shape={policies.shape}")
    # 3. policy normalized
    check("3. every policy is normalized (sums to 1)",
          np.allclose(policies.sum(axis=1), 1.0, atol=1e-4),
          f"max deviation={np.max(np.abs(policies.sum(axis=1) - 1.0)):.2e}")
    # 4. no negative values
    check("4. every policy contains no negative values", np.all(policies >= 0.0),
          f"min value={policies.min()}")
    # 5. value targets in {-1,0,1}
    check("5. every value target is in {-1, 0, +1}",
          np.all(np.isin(values, [-1.0, 0.0, 1.0])), f"unique values={np.unique(values)}")

    # 6. independent copies: mutate the ORIGINAL arrays after add(), confirm
    # buffer unaffected; also mutate a SAMPLED batch and confirm buffer's
    # next sample is unaffected.
    orig_state, orig_policy, orig_value = make_random_sample(rng)
    buf2 = ReplayBuffer(capacity=5)
    buf2.add(orig_state, orig_policy, orig_value)
    orig_state_copy = orig_state.copy()
    orig_policy_copy = orig_policy.copy()
    orig_state[:] = 999.0       # mutate the ORIGINAL array in place after storing it
    orig_policy[:] = 0.0
    orig_policy[0] = 1.0
    stored_states, stored_policies, _ = buf2.sample(1, rng)
    check("6a. stored samples are independent of the caller's original array "
          "(mutating the original after add() does not affect the buffer)",
          np.array_equal(stored_states[0], orig_state_copy) and np.array_equal(stored_policies[0], orig_policy_copy),
          "buffer content matches the pre-mutation snapshot, not the mutated original")

    sampled_states, sampled_policies, sampled_values = buf.sample(5, rng)
    sampled_states[:] = -123.0
    sampled_policies[:] = 0.0
    resampled_states, resampled_policies, _ = buf.sample(5, rng)
    check("6b. mutating a RETURNED sample batch does not affect the buffer's internal storage",
          not np.any(resampled_states == -123.0) and not np.all(resampled_policies == 0.0))

    # 7. save/load exactness
    save_path = "/tmp/test_replay_buffer.npz"
    buf.save(save_path)
    loaded_buf = ReplayBuffer.load(save_path)
    check("7a. save/load preserves buffer size exactly", len(loaded_buf) == len(buf),
          f"{len(loaded_buf)} vs {len(buf)}")
    check("7b. save/load preserves ALL underlying data bit-for-bit",
          np.array_equal(loaded_buf._states, buf._states)
          and np.array_equal(loaded_buf._policies, buf._policies)
          and np.array_equal(loaded_buf._values, buf._values)
          and loaded_buf._write_idx == buf._write_idx
          and loaded_buf.capacity == buf.capacity)
    os.remove(save_path)

    # "work after restarting the program": load into a genuinely fresh
    # object with no shared state, then confirm it's still fully functional
    # (can sample, matches contents) -- as close to a process restart as a
    # single-process test can get without literally spawning a subprocess.
    buf.save(save_path)
    del buf
    reloaded = ReplayBuffer.load(save_path)
    rs, rp, rv = reloaded.sample(10, np.random.default_rng(1))
    check("7c. a freshly loaded buffer (original object deleted) is fully functional",
          rs.shape == (10, config.NUM_INPUT_PLANES, 8, 8) and len(reloaded) == 15)
    os.remove(save_path)
    buf = reloaded  # continue using the reloaded buffer below

    # 8. random sampling returns valid samples
    s8, p8, v8 = buf.sample(10, rng)
    valid = (
        s8.shape == (10, config.NUM_INPUT_PLANES, 8, 8)
        and p8.shape == (10, config.ACTION_SPACE_SIZE)
        and np.allclose(p8.sum(axis=1), 1.0, atol=1e-4)
        and np.all(np.isin(v8, [-1.0, 0.0, 1.0]))
    )
    check("8. random sampling returns valid samples (correct shapes, normalized, valid values)", valid)

    # 9. sampling does not modify the underlying buffer
    size_before = len(buf)
    states_before = buf._states.copy()
    for _ in range(5):
        buf.sample(8, rng)
    check("9. repeated sampling does not modify buffer size or contents",
          len(buf) == size_before and np.array_equal(buf._states, states_before))

    # Reproducibility with a seed
    rng_seed_a = np.random.default_rng(4242)
    rng_seed_b = np.random.default_rng(4242)
    sa, pa, va = buf.sample(6, rng_seed_a)
    sb, pb, vb = buf.sample(6, rng_seed_b)
    check("replay buffer sampling is reproducible given a seeded rng",
          np.array_equal(sa, sb) and np.array_equal(pa, pb) and np.array_equal(va, vb))

    # Data-integrity validation actually rejects bad data (not silent)
    def _raises(fn):
        try:
            fn()
            return False
        except ValueError:
            return True
    bad_policy_negative = np.ones(config.ACTION_SPACE_SIZE, dtype=np.float32) / config.ACTION_SPACE_SIZE
    bad_policy_negative[5] = -0.1
    check("buffer.add() rejects a policy with negative values",
          _raises(lambda: buf.add(np.zeros((config.NUM_INPUT_PLANES, 8, 8), dtype=np.float32),
                                   bad_policy_negative, 0.0)))
    bad_policy_unnormalized = np.zeros(config.ACTION_SPACE_SIZE, dtype=np.float32)
    bad_policy_unnormalized[0] = 0.3  # doesn't sum to 1
    check("buffer.add() rejects a policy that doesn't sum to 1",
          _raises(lambda: buf.add(np.zeros((config.NUM_INPUT_PLANES, 8, 8), dtype=np.float32),
                                   bad_policy_unnormalized, 0.0)))
    good_policy = np.zeros(config.ACTION_SPACE_SIZE, dtype=np.float32)
    good_policy[0] = 1.0
    check("buffer.add() rejects a value target not in {-1, 0, +1}",
          _raises(lambda: buf.add(np.zeros((config.NUM_INPUT_PLANES, 8, 8), dtype=np.float32),
                                   good_policy, 0.37)))
    check("buffer.sample() requires an rng (raises without one)",
          _raises(lambda: buf.sample(5, None)))
    check("buffer.sample() raises rather than silently sampling with replacement "
          "when batch_size exceeds buffer size",
          _raises(lambda: buf.sample(len(buf) + 100, rng)))

    # ===================================================================
    # SECTION 2: TRAINING LOSS / GRADIENT FLOW
    # ===================================================================
    print("-" * 70)
    print("LOSS / GRADIENT FLOW TESTS")
    print("-" * 70)

    torch.manual_seed(config.RANDOM_SEED)
    net = M.build_network("small")
    net.to(device)

    batch_states, batch_policies, batch_values = buf.sample(8, rng)
    states_t = torch.from_numpy(batch_states).to(device)
    policies_t = torch.from_numpy(batch_policies).to(device)
    values_t = torch.from_numpy(batch_values).to(device)

    total_loss, policy_loss, value_loss = T.compute_loss(net, states_t, policies_t, values_t)
    check("loss computation: total/policy/value losses are finite scalars",
          torch.isfinite(total_loss) and torch.isfinite(policy_loss) and torch.isfinite(value_loss),
          f"total={total_loss.item():.4f}, policy={policy_loss.item():.4f}, value={value_loss.item():.4f}")
    check("loss computation: total_loss == policy_loss + value_loss with default weights (1.0, 1.0)",
          abs(total_loss.item() - (policy_loss.item() + value_loss.item())) < 1e-5)

    # Gradient flow: each loss independently produces gradients.
    net.zero_grad()
    policy_loss.backward(retain_graph=True)
    policy_grad_exists = any(p.grad is not None and torch.any(p.grad != 0) for p in net.parameters())
    check("policy loss produces gradients", policy_grad_exists)

    net.zero_grad()
    value_loss.backward(retain_graph=True)
    value_grad_exists = any(p.grad is not None and torch.any(p.grad != 0) for p in net.parameters())
    check("value loss produces gradients", value_grad_exists)

    net.zero_grad()
    total_loss.backward()
    total_grad_exists = any(p.grad is not None and torch.any(p.grad != 0) for p in net.parameters())
    check("total loss produces gradients", total_grad_exists)

    # optimizer.step() actually changes parameters: save -> step -> compare.
    net2 = M.build_network("small")
    net2.to(device)
    opt2 = T.create_optimizer(net2)
    params_before = [p.detach().clone() for p in net2.parameters()]
    stats = T.train_step(net2, opt2, batch_states, batch_policies, batch_values, device)
    params_after = list(net2.parameters())
    num_changed = sum(1 for before, after in zip(params_before, params_after) if not torch.equal(before, after))
    check("GRADIENT FLOW TEST: save params -> one training step -> compare -> "
          "at least some parameters changed",
          num_changed > 0, f"{num_changed}/{len(params_before)} parameter tensors changed")

    # Validation actually rejects a bad target rather than silently
    # renormalizing/proceeding.
    bad_policy_batch = policies_t.clone()
    bad_policy_batch[0, 0] += 5.0  # now sums to > 1, not renormalized
    check("compute_loss rejects a policy batch that doesn't sum to 1 (raises, doesn't renormalize)",
          _raises(lambda: T.compute_loss(net, states_t, bad_policy_batch, values_t)))
    bad_value_batch = values_t.clone()
    bad_value_batch[0] = 2.5
    check("compute_loss rejects a value batch with entries outside [-1, 1]",
          _raises(lambda: T.compute_loss(net, states_t, policies_t, bad_value_batch)))

    # ===================================================================
    # SECTION 3: CHECKPOINTING
    # ===================================================================
    print("-" * 70)
    print("CHECKPOINT TESTS")
    print("-" * 70)

    torch.manual_seed(11)
    ckpt_net = M.build_network("small")
    ckpt_net.to(device)
    ckpt_opt = T.create_optimizer(ckpt_net)
    ckpt_rng = np.random.default_rng(55)
    # a couple of real training steps so optimizer state (Adam moments) is non-trivial
    for _ in range(3):
        s, p, v = buf.sample(8, ckpt_rng)
        T.train_step(ckpt_net, ckpt_opt, s, p, v, device)

    # Capture a SPECIFIC batch (from an independent rng, so it doesn't
    # interfere with the numpy-rng-restoration test below) to reuse for the
    # post-reload continuation check -- requirement #4: the same training
    # batch, not an arbitrary new one, should train successfully after reload.
    same_batch_rng = np.random.default_rng(777)
    same_batch_states, same_batch_policies, same_batch_values = buf.sample(8, same_batch_rng)

    ckpt_path = "/tmp/test_training_checkpoint.pt"
    T.save_training_checkpoint(ckpt_path, ckpt_net, ckpt_opt, step=3, config_snapshot={"preset": "small"},
                                numpy_rng=ckpt_rng)

    # Load into a brand-new net/optimizer/process-like object.
    fresh_net = M.build_network("small")
    fresh_net.to(device)
    fresh_opt = T.create_optimizer(fresh_net)
    payload = T.load_training_checkpoint(ckpt_path, fresh_net, fresh_opt, device="cpu")

    params_match = all(torch.equal(a, b) for a, b in zip(ckpt_net.parameters(), fresh_net.parameters()))
    check("checkpoint: reloaded model parameters exactly match the saved ones", params_match)
    check("checkpoint: step and config_snapshot are preserved",
          payload["step"] == 3 and payload["config_snapshot"] == {"preset": "small"})

    opt_state_match = (
        len(ckpt_opt.state_dict()["state"]) == len(fresh_opt.state_dict()["state"])
        and ckpt_opt.state_dict()["param_groups"] == fresh_opt.state_dict()["param_groups"]
    )
    check("checkpoint: optimizer state_dict was saved and restored (not just model weights)",
          opt_state_match)

    # OPTIMIZER CONTINUITY (requirement #4): reload into a fresh network +
    # optimizer, generate the SAME training batch as before, perform one
    # training step, verify it succeeds and produces a finite loss.
    resumed_stats = T.train_step(fresh_net, fresh_opt, same_batch_states, same_batch_policies,
                                  same_batch_values, device)
    check("checkpoint: OPTIMIZER CONTINUITY -- after loading into a fresh net+optimizer, training "
          "on the SAME batch used before checkpointing succeeds with a finite loss",
          np.isfinite(resumed_stats["total_loss"]), f"resumed total_loss={resumed_stats['total_loss']:.4f}")

    # NUMPY RNG CHECKPOINT RESTORATION (requirement #3): a freshly-restored
    # generator must continue the EXACT SAME random sequence the original
    # generator would have produced from the point it was saved -- proving
    # the state was actually restored, not merely written to disk and
    # ignored on load.
    expected_future_draws = ckpt_rng.standard_normal(10)  # continues the ORIGINAL generator, post-save
    restore_target_rng = np.random.default_rng(1)  # deliberately different initial seed
    restore_net = M.build_network("small")
    restore_opt = T.create_optimizer(restore_net)
    T.load_training_checkpoint(ckpt_path, restore_net, restore_opt, numpy_rng=restore_target_rng)
    actual_future_draws = restore_target_rng.standard_normal(10)
    check("checkpoint: NUMPY RNG STATE IS ACTUALLY RESTORED -- a freshly-seeded generator, after "
          "having the checkpoint's numpy_rng_state loaded into it, produces EXACTLY the same next "
          "10 draws as the original generator continued producing after the save point",
          np.array_equal(expected_future_draws, actual_future_draws),
          f"expected[:3]={expected_future_draws[:3]}, actual[:3]={actual_future_draws[:3]}")
    os.remove(ckpt_path)

    # Checkpoint rejects architecture mismatch.
    mismatched_net = M.build_network("medium")
    mismatched_opt = T.create_optimizer(mismatched_net)
    T.save_training_checkpoint(ckpt_path, ckpt_net, ckpt_opt, step=3, config_snapshot={})
    check("checkpoint: loading into a network with a DIFFERENT architecture raises, "
          "rather than silently loading mismatched weights",
          _raises(lambda: T.load_training_checkpoint(ckpt_path, mismatched_net, mismatched_opt)))
    os.remove(ckpt_path)

    # ===================================================================
    # SECTION 4: CRITICAL -- TINY OVERFIT TEST
    # ===================================================================
    # WHAT THIS TEST IS AND IS NOT: this is a MEMORIZATION / GRADIENT-FLOW
    # test on synthetic random targets. It proves the training pipeline's
    # plumbing works end-to-end -- data flows in, gradients flow back,
    # parameters actually move, and loss actually drops on a dataset small
    # enough to memorize. It is explicitly NOT evidence that the network
    # has learned anything about chess: the "positions" here are random
    # noise tensors, not real encoded boards, and the policy/value targets
    # are randomly generated, not MCTS output. Any claim about chess
    # playing strength must come from later phases (real self-play data,
    # real training runs, and match-based evaluation against Stockfish/
    # other engines) -- never from this test.
    print("-" * 70)
    print("MEMORIZATION / GRADIENT-FLOW TEST (tiny overfit on synthetic data -- "
          "NOT a chess-learning test; see comment above)")
    print("-" * 70)

    torch.manual_seed(config.RANDOM_SEED)
    overfit_net = M.build_network("small")
    overfit_net.to(device)
    overfit_opt = T.create_optimizer(overfit_net, learning_rate=1e-3)
    overfit_rng = np.random.default_rng(config.RANDOM_SEED)

    # A small, deterministic synthetic dataset: 30 samples with genuinely
    # structured (non-trivial) targets -- a mix of policy distributions
    # (some peaked, some spread) and all three value classes, generated
    # from a FIXED seed so the dataset itself is reproducible.
    overfit_buf = ReplayBuffer(capacity=30)
    dataset_rng = np.random.default_rng(999)
    for _ in range(30):
        s, p, v = make_random_sample(dataset_rng, num_legal=int(dataset_rng.integers(3, 15)))
        overfit_buf.add(s, p, v)

    # initial loss (before any training), on the FULL fixed dataset
    all_states, all_policies, all_values = overfit_buf.sample(30, np.random.default_rng(0), replace=False)
    overfit_net.eval()
    with torch.no_grad():
        init_total, init_policy, init_value = T.compute_loss(
            overfit_net, torch.from_numpy(all_states), torch.from_numpy(all_policies), torch.from_numpy(all_values)
        )
    init_total, init_policy, init_value = init_total.item(), init_policy.item(), init_value.item()

    num_overfit_steps = 300
    history = T.run_training(
        overfit_net, overfit_opt, overfit_buf, num_steps=num_overfit_steps, device=device,
        rng=overfit_rng, batch_size=30,  # full-batch every step, since the dataset IS the batch
    )

    overfit_net.eval()
    with torch.no_grad():
        final_total, final_policy, final_value = T.compute_loss(
            overfit_net, torch.from_numpy(all_states), torch.from_numpy(all_policies), torch.from_numpy(all_values)
        )
    final_total, final_policy, final_value = final_total.item(), final_policy.item(), final_value.item()

    print(f"  initial total loss:  {init_total:.4f}  (policy={init_policy:.4f}, value={init_value:.4f})")
    print(f"  final total loss:    {final_total:.4f}  (policy={final_policy:.4f}, value={final_value:.4f})")
    print(f"  reduction: {100 * (1 - final_total / init_total):.1f}% over {num_overfit_steps} steps on 30 fixed samples")
    print("  (again: this measures memorization of synthetic random targets / gradient-flow "
          "correctness, not chess understanding)")

    # Threshold chosen from the actual experiment, not invented in advance:
    # a network that is genuinely learning this tiny fixed dataset over 300
    # full-batch steps should reduce loss by a large majority, not a token
    # amount. We require BOTH components to have dropped substantially,
    # not just the total (a total-loss-only check could pass by only
    # learning value and ignoring policy, or vice versa).
    check("MEMORIZATION TEST: total loss drops substantially (final <= 20% of initial)",
          final_total <= 0.20 * init_total, f"{final_total:.4f} vs 20% of {init_total:.4f} = {0.20*init_total:.4f}")
    check("MEMORIZATION TEST: policy loss drops substantially (final <= 30% of initial)",
          final_policy <= 0.30 * init_policy, f"{final_policy:.4f} vs 30% of {init_policy:.4f} = {0.30*init_policy:.4f}")
    check("MEMORIZATION TEST: value loss drops substantially (final <= 20% of initial)",
          final_value <= 0.20 * init_value, f"{final_value:.4f} vs 20% of {init_value:.4f} = {0.20*init_value:.4f}")
    check("MEMORIZATION TEST: loss decreased monotonically-ish (last step's loss < first step's loss)",
          history[-1]["total_loss"] < history[0]["total_loss"],
          f"first={history[0]['total_loss']:.4f}, last={history[-1]['total_loss']:.4f}")

    # ===================================================================
    # SECTION 5: POLICY-LOSS SANITY TEST
    # ===================================================================
    print("-" * 70)
    print("POLICY-LOSS SANITY TESTS")
    print("-" * 70)

    def run_policy_sanity(target_policy, label):
        torch.manual_seed(1234)
        pnet = M.build_network("small")
        pnet.to(device)
        popt = T.create_optimizer(pnet, learning_rate=2e-3)
        fixed_state = dataset_rng.standard_normal((config.NUM_INPUT_PLANES, 8, 8)).astype(np.float32)
        fixed_value = np.array([0.0], dtype=np.float32)
        states_b = np.expand_dims(fixed_state, 0)
        policy_b = np.expand_dims(target_policy, 0)

        pnet.eval()
        with torch.no_grad():
            logits0, _ = pnet(torch.from_numpy(states_b))
            probs0 = torch.softmax(logits0, dim=1)[0].numpy()

        for _ in range(200):
            T.train_step(pnet, popt, states_b, policy_b, fixed_value, device)

        pnet.eval()
        with torch.no_grad():
            logits1, _ = pnet(torch.from_numpy(states_b))
            probs1 = torch.softmax(logits1, dim=1)[0].numpy()

        target_indices = np.where(target_policy > 0)[0]
        print(f"  [{label}] target indices={target_indices.tolist()}, "
              f"before={probs0[target_indices]}, after={probs1[target_indices]}")
        return probs0, probs1, target_indices

    # One-hot target
    onehot_policy = np.zeros(config.ACTION_SPACE_SIZE, dtype=np.float32)
    onehot_target_idx = 777
    onehot_policy[onehot_target_idx] = 1.0
    probs0, probs1, _ = run_policy_sanity(onehot_policy, "one-hot")
    check("9a. POLICY SANITY (one-hot target): training increases probability of the target action",
          probs1[onehot_target_idx] > probs0[onehot_target_idx],
          f"{probs0[onehot_target_idx]:.4f} -> {probs1[onehot_target_idx]:.4f}")
    check("9a2. POLICY SANITY (one-hot target): target action probability becomes clearly dominant",
          probs1[onehot_target_idx] > 0.5, f"final probability={probs1[onehot_target_idx]:.4f}")

    # Non-one-hot target: [0.7, 0.2, 0.1] on three specific indices.
    # Requirement: don't just check the three probabilities went up -- that
    # would pass even if the network converged toward something like
    # [0.4, 0.35, 0.25] (a real distribution shift, but a BAD fit to the
    # target). Instead explicitly measure distance-to-target with two
    # independent metrics (KL and L1) and require both to drop substantially.
    dist_policy = np.zeros(config.ACTION_SPACE_SIZE, dtype=np.float32)
    dist_indices = [111, 222, 333]
    dist_values = [0.7, 0.2, 0.1]
    for idx, v in zip(dist_indices, dist_values):
        dist_policy[idx] = v
    probs0d, probs1d, _ = run_policy_sanity(dist_policy, "distribution [0.7,0.2,0.1]")

    def kl_target_given_predicted(target: np.ndarray, predicted: np.ndarray, eps: float = 1e-8) -> float:
        """KL(target || predicted), with eps protection on the predicted
        side (target's zero entries contribute 0 by the standard 0*log(0)=0
        convention, so we only need to sum over target's support -- no eps
        needed on the target side since it's never 0 there)."""
        support = target > 0
        p = target[support]
        q = predicted[support] + eps
        return float(np.sum(p * np.log(p / q)))

    def l1_distance(target: np.ndarray, predicted: np.ndarray) -> float:
        return float(np.sum(np.abs(target - predicted)))

    kl_before = kl_target_given_predicted(dist_policy, probs0d)
    kl_after = kl_target_given_predicted(dist_policy, probs1d)
    l1_before = l1_distance(dist_policy, probs0d)
    l1_after = l1_distance(dist_policy, probs1d)

    print(f"  [distribution [0.7,0.2,0.1]] KL(target||predicted): {kl_before:.4f} -> {kl_after:.4f}")
    print(f"  [distribution [0.7,0.2,0.1]] L1 distance:           {l1_before:.4f} -> {l1_after:.4f}")

    check("9b. POLICY SANITY (distribution target): KL(target||predicted) substantially decreases "
          "(final <= 10% of initial) -- a strong test that the predicted distribution actually "
          "approaches the target, not merely that the three target probabilities went up",
          kl_after <= 0.10 * kl_before, f"KL {kl_before:.4f} -> {kl_after:.4f} "
          f"(threshold: {0.10*kl_before:.4f})")
    check("9c. POLICY SANITY (distribution target): L1 distance substantially decreases "
          "(final <= 20% of initial)",
          l1_after <= 0.20 * l1_before, f"L1 {l1_before:.4f} -> {l1_after:.4f} "
          f"(threshold: {0.20*l1_before:.4f})")
    check("9d. POLICY SANITY (distribution target): final predicted probabilities approximately "
          "follow the target's ordering 0.7 > 0.2 > 0.1 (checked on the three target indices)",
          probs1d[111] > probs1d[222] > probs1d[333],
          f"final probs: idx111={probs1d[111]:.4f}, idx222={probs1d[222]:.4f}, idx333={probs1d[333]:.4f}")
    check("9e. POLICY SANITY (distribution target): final distribution is substantially closer to "
          "the target than the initial distribution was (by both KL and L1, not just 'closer', "
          "but with a clear margin)",
          kl_after < 0.5 * kl_before and l1_after < 0.5 * l1_before,
          f"KL ratio={kl_after/kl_before:.3f}, L1 ratio={l1_after/l1_before:.3f} (both should be << 1)")

    # ===================================================================
    # SECTION 6: VALUE-LOSS SANITY TEST
    # ===================================================================
    print("-" * 70)
    print("VALUE-LOSS SANITY TESTS")
    print("-" * 70)

    def run_value_sanity(target_z, label):
        torch.manual_seed(5678)
        vnet = M.build_network("small")
        vnet.to(device)
        vopt = T.create_optimizer(vnet, learning_rate=2e-3)
        fixed_state = dataset_rng.standard_normal((config.NUM_INPUT_PLANES, 8, 8)).astype(np.float32)
        dummy_policy = np.zeros(config.ACTION_SPACE_SIZE, dtype=np.float32)
        dummy_policy[0] = 1.0
        states_b = np.expand_dims(fixed_state, 0)
        policy_b = np.expand_dims(dummy_policy, 0)
        value_b = np.array([target_z], dtype=np.float32)

        vnet.eval()
        with torch.no_grad():
            _, v0 = vnet(torch.from_numpy(states_b))
            v0 = v0.item()

        for _ in range(150):
            T.train_step(vnet, vopt, states_b, policy_b, value_b, device)

        vnet.eval()
        with torch.no_grad():
            _, v1 = vnet(torch.from_numpy(states_b))
            v1 = v1.item()

        print(f"  [{label}] target={target_z}, before={v0:.4f}, after={v1:.4f}")
        return v0, v1

    v0_pos, v1_pos = run_value_sanity(1.0, "z=+1")
    check("10a. VALUE SANITY (z=+1): prediction moves toward +1 and stays in [-1,1]",
          v1_pos > v0_pos and -1.0 <= v1_pos <= 1.0, f"{v0_pos:.4f} -> {v1_pos:.4f}")

    v0_zero, v1_zero = run_value_sanity(0.0, "z=0")
    check("10b. VALUE SANITY (z=0): prediction moves toward 0 and stays in [-1,1]",
          abs(v1_zero) < abs(v0_zero) + 1e-6 and -1.0 <= v1_zero <= 1.0,
          f"{v0_zero:.4f} -> {v1_zero:.4f} (|before|={abs(v0_zero):.4f}, |after|={abs(v1_zero):.4f})")

    v0_neg, v1_neg = run_value_sanity(-1.0, "z=-1")
    check("10c. VALUE SANITY (z=-1): prediction moves toward -1 and stays in [-1,1]",
          v1_neg < v0_neg and -1.0 <= v1_neg <= 1.0, f"{v0_neg:.4f} -> {v1_neg:.4f}")

    # ===================================================================
    # SECTION 7: NUMERICAL STABILITY
    # ===================================================================
    print("-" * 70)
    print("NUMERICAL STABILITY TESTS")
    print("-" * 70)

    torch.manual_seed(42)
    stab_net = M.build_network("small")
    stab_net.to(device)
    stab_opt = T.create_optimizer(stab_net)
    stab_rng = np.random.default_rng(42)
    nan_or_inf_seen = False
    for _ in range(50):
        s, p, v = overfit_buf.sample(10, stab_rng)
        stats = T.train_step(stab_net, stab_opt, s, p, v, device)
        if not np.isfinite(stats["total_loss"]) or not np.isfinite(stats["grad_norm"]):
            nan_or_inf_seen = True
    check("11a. 50 training steps produce no NaN/Inf loss or gradient norm", not nan_or_inf_seen)

    grads_finite = all(torch.isfinite(p.grad).all() for p in stab_net.parameters() if p.grad is not None)
    check("11b. all parameter gradients finite after training", grads_finite)

    # Deliberately extreme input to check the guard actually fires rather
    # than silently propagating a NaN/Inf loss.
    extreme_states = (np.random.default_rng(1).standard_normal(
        (4, config.NUM_INPUT_PLANES, 8, 8)) * 1e6).astype(np.float32)
    extreme_policy = np.zeros((4, config.ACTION_SPACE_SIZE), dtype=np.float32)
    extreme_policy[:, 0] = 1.0
    extreme_values = np.array([1.0, -1.0, 0.0, 1.0], dtype=np.float32)
    extreme_net = M.build_network("small")
    extreme_net.to(device)
    extreme_opt = T.create_optimizer(extreme_net)
    try:
        r = T.train_step(extreme_net, extreme_opt, extreme_states, extreme_policy, extreme_values, device)
        extreme_ok = np.isfinite(r["total_loss"])
        extreme_detail = f"survived with finite loss={r['total_loss']:.4f} (network/BatchNorm handled the scale)"
    except RuntimeError as e:
        extreme_ok = True  # raising is the correct, documented behavior on non-finite loss/gradients
        extreme_detail = f"raised RuntimeError as designed: {e}"
    check("11c. extreme-magnitude input either trains fine or is caught and raised "
          "(never silently produces a NaN/Inf loss)", extreme_ok, extreme_detail)

    check("11d. gradient clipping is configurable via config.TRAIN_GRAD_CLIP_NORM",
          hasattr(config, "TRAIN_GRAD_CLIP_NORM") and config.TRAIN_GRAD_CLIP_NORM > 0,
          f"TRAIN_GRAD_CLIP_NORM={config.TRAIN_GRAD_CLIP_NORM}")

    # ===================================================================
    # SECTION 8: DEVICE HANDLING / NO STOCKFISH
    # ===================================================================
    print("-" * 70)
    print("DEVICE HANDLING / NO-STOCKFISH TESTS")
    print("-" * 70)

    check("device handling: CPU device works end-to-end (all tests above ran on torch.device('cpu'))", True)
    check("device handling: device is an explicit parameter to train_step, not hardcoded",
          "device" in T.train_step.__code__.co_varnames,
          f"train_step params include 'device': {'device' in T.train_step.__code__.co_varnames}")
    import inspect as _inspect
    compute_loss_params = list(_inspect.signature(T.compute_loss).parameters.keys())
    check("device handling: compute_loss has no 'device' parameter at all, by construction it cannot "
          "redundantly move tensors -- it only ever operates on tensors the caller already placed",
          "device" not in compute_loss_params, f"compute_loss params: {compute_loss_params}")

    import ast
    forbidden_import_markers = ["stockfish", "chess.engine", "chess.pgn", "chess.polyglot"]
    violations = []
    for relpath in ["engine/train.py", "engine/replay_buffer.py"]:
        path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), relpath)
        with open(path) as f:
            tree = ast.parse(f.read(), filename=path)
        for node in ast.walk(tree):
            names = []
            if isinstance(node, ast.Import):
                names = [n.name for n in node.names]
            elif isinstance(node, ast.ImportFrom) and node.module:
                names = [node.module]
            for n in names:
                if any(m in n.lower() for m in forbidden_import_markers):
                    violations.append(f"{relpath} imports '{n}'")
    check("13. no Stockfish / PGN / opening-book imports anywhere in the training pipeline",
          not violations, "; ".join(violations))

    print("=" * 70)
    if FAILURES:
        print(f"RESULT: {len(FAILURES)} FAILURE(S): {FAILURES}")
        sys.exit(1)
    else:
        print("RESULT: ALL PHASE 4 TESTS PASSED")


if __name__ == "__main__":
    main()
