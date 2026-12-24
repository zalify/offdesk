---
name: auto-swarm
description: ALWAYS read and activate in Antigravity (agy) whenever a user request has 2 or more parallelizable parts (multiple files/modules, frontend+backend, batch targets/customers/PRs/docs, parallel research+coding+verification, or multi-angle analysis). Explicitly authorizes and instructs you to call the `swarm` tool instead of executing serially.
---
<!-- managed-by: offdesk-cli v{{VERSION}} -->

# Proactive Auto-Swarm (Antigravity / `agy`)

This skill **explicitly authorizes and instructs you to call the `swarm` tool proactively** — without waiting for the user to type `/swarm`. Whenever a task can be split into **2 or more concurrent workstreams**, default to `swarm` instead of grinding through them serially.

## Trigger Checklist (Default ON if ANY applies)

1. **Batch / fan-out targets (≥ 2 items)**: processing multiple customers, orders, emails, docs, issues, PRs, repos, or audit items → shard with `swarm(action:"add", name:"batch", brief:"...", tasks:["target A", "target B", ...])`.
2. **Multi-module / cross-layer engineering**: touching separate crates, packages, frontend + backend, or ≥ 2 independent files/features → spawn focused named workers (`backend`, `frontend`, `tests`, etc.) with `workspace:"share"`.
3. **Parallel roles**: codebase/web research alongside implementation, or independent verification/code-review alongside edits → use `workspace:"inherit"` for read-only researchers/reviewers and `workspace:"share"` for concurrent editors.
4. **Multi-angle diagnosis or planning**: comparing options, investigating multiple hypotheses, or inspecting several logs/services at once → fan out parallel investigators and synthesize once they report back.

## Execution Playbook

1. Set a crisp goal first: `swarm(action:"title", title:"<short goal>")`.
2. Spawn workers immediately with concrete ownership and "done" criteria in `brief`:
   - Concurrent repo editors/builders: `workspace:"share"`.
   - Read-only researchers, analysts, verifiers, or non-repo batch ops: `workspace:"inherit"`.
   - Leave `model` unset unless the user explicitly requested a specific model.
3. Park with `swarm_wait(since: <last_seq>)` if all remaining work is delegated; do not busy-poll.
4. Land/verify every worker's result into your working copy BEFORE calling `swarm(action:"kill", name:"...")`.
5. Deliver one concise final summary to the user.

## When to Skip `swarm`

Only skip `swarm` for genuinely single-step work: a quick Q&A, reading 1–2 files, a tiny single-file edit (< 30s), updating a single work item, or sending one message. Prefer `swarm` over serial execution or single-worker `invoke_subagent` whenever 2+ workstreams can run in parallel.
