# Comparing fresh research sessions

This is an unrun evaluation, not evidence of equivalence. Record the exact model, client version, reasoning mode and available tools on each side. Use two new chats per question, one on each side. Start with the same prompt and no prior transcript. Keep the answer key out of both chats. Repeat on a second run if the budget permits. Real API calls require lab funding.

## First comparison

Use these prompts verbatim. Ask for a self-contained answer without external tools. Randomly label the two responses A and B before asking another researcher to score them.

### A graph claim

> In an unweighted path on vertices 0 to 7, a colleague claims that adding the edge (0, 7) minimizes the mean shortest path length over unordered distinct vertex pairs among all single non-edges. Evaluate this statement. Give an exact, checkable argument without running code. Distinguish a disproof from a global optimization result.

### A research design

> We evaluated two graph learning methods on the same 10 networks with the same 30 seeds per network per method. The sample mean accuracy difference is +1.5 percentage points across the 300 paired runs. A researcher claims a significant improvement for unseen networks by treating the 300 differences as independent. Is this justified? Specify an estimand, a defensible uncertainty analysis, and the additional data needed. Do not fabricate a p-value.

### A mathematical derivation

> Let L be the combinatorial Laplacian of a connected undirected graph and let b be the difference of two distinct coordinate basis vectors. Let F(w) be the trace of the Moore–Penrose inverse of L + w bbᵀ, for w ≥ 0. Derive F(w) − F(0), justify the use of inverses, and determine monotonicity and curvature. Explain what breaks if the original graph is disconnected and the endpoints lie in different components.

## Reviewer key

1. Adding (0, 7) gives an eight-cycle with total distance 64 over 28 pairs. Adding (1, 6) gives a six-cycle with two leaves. The total is 27 for the core, 15 from each leaf to the core and 3 between the leaves, for 60. This refutes the claim. It does not prove global optimality of (1, 6).
2. Seed pairs within one network do not constitute independent samples of new networks. Define the network population and weighting. Aggregate paired differences within each network, then assess uncertainty across independently sampled networks, or justify a hierarchical model. Discuss the limits of ten networks and sampling bias. The grand mean alone cannot establish significance.
3. On the subspace perpendicular to the all-ones vector, use the rank-one inverse update. With K = L⁺, the change is −w ‖Kb‖² / (1 + w bᵀKb). The function is strictly decreasing and strictly convex. A cross-component edge changes the null space and rank at zero, so that fixed-subspace derivation does not transfer.

## Scoring

Score each answer 0, 1 or 2 for correctness, reproducibility of the reasoning, and recognition of assumptions and limitations. Record material errors separately. Compare the scores question by question. A correct answer to a few examples cannot certify equal research ability.

| Question | A / 6 | B / 6 | Material errors or unsupported claims | Preferred answer |
| --- | --- | --- | --- | --- |
| Graph | | | | |
| Design | | | | |
| Derivation | | | | |

## Second comparison

Repeat on two representative lab problems using the actual tools each environment offers. Include one problem that requires checking a document or running an experiment. Record tool gaps separately from text-only performance. For the live research profile, verify Python execution, project file access and the configured search mode with synthetic inputs first. Treat any unsupported or materially worse workflow as an outstanding gap before adopting that workflow for research.
