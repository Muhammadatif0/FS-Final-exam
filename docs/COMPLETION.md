# Completion audit — Nereid
This is an AI-assisted follow-up to the supplied archive, not an assertion about the candidate's personal work or final grade. The exam explicitly permits AI but requires disclosure and individual understanding. Original evidence and report are inherited; evidence named completion-* was generated during this follow-up. Keep the original baseline and supplied roll-number identity intact. Only the actual candidate should submit their own authorized work.

## Repeatable checks
| Item | Changes and verification |
|---|---|
| Manifest validation | Enforce node coordinates, finite readings and clocks, noise/turbulence 0–100, nonempty unique IDs, reserved IDs, collection members, valid recording lengths/sources and acoustic parameters. tests/mission.test.cjs contains 14 invalid examples and valid Janus/Mirror fixtures. |
| Spend on send | Rules version 2 debits immediately. Actual receipts never debit twice. Legacy frozen documents without rulesVersion retain old semantics for demonstrable journal replay, but should not be used for new assessed dives. |
| Prediction consistency | scripts/completion-check.cjs checks every current contact using a separately written probability formula against HTTP responses, with tolerance 1e-12. |
| Planning | The two-window visual diagram allows action/outcome selection and a full text alternative. No command or journal mutation. InTransit advice is unavailable and historical compare cannot use later receipts. |
| Recovery | UI persists command key by role/dive, blocks new commands until retry resolves, and recognizes ambiguous server failures. Browser intercepts a real committed send, aborts its response and retries; state v2, energy 16, exactly two events. |
| Publication hearing | Two separate browser processes compare full evidence, score, version, release and fitted observations. Mirror v11, 72 points, Ambiguous. Grid and alternate receiver were inspected and screenshots captured. |
| API | Newman: 16 requests and 32 assertions; 10 real PostgreSQL/Redis HTTP integration cases pass and exercise malformed, role, retry, conflict, concurrent and locking behaviours. |
| Recorder | Export pending v2, replay without later receipt, then submit/retry the actual receipt. Separate PostgreSQL data directory/instance backup returned matching publication and pending evidence. |
| Reproducibility | Change opening energy 17 -> 18 on an isolated database, restart, publish a new dive, verify the previous publication is unchanged. New score 107, remaining energy 1. |
| Distributed operation | Fresh local rehearsal uses actual PostgreSQL and Redis, two API processes and a test-only round-robin proxy: 1000 requests each, 120 accepted decisions, zero failures, read p95 164.7 ms healthy and 84.4 ms interrupted, 32.9 s loss, both replicas restored. No Docker/Prometheus/Grafana evidence claimed. Run ops/incident.sh on target. |
| CI/CD | Build/test/scan job promotes the exact tested image by immutable digest; separate staging/exam jobs with required environment approval to configure. No actual GitHub or registry run is claimed. |

## Definition of done
A story is done only when its acceptance criteria are satisfied, a clean install builds, tests and negative cases pass, material change has reproducible evidence, another human reviews as required, and the intended deployment is verified. Local passing is not deployed or reviewed. Track work using docs/agile-board.csv and import to a private project. The pull-request draft is not a submitted PR.

## Engineering decisions and self-review
1. **State and debit boundary.** Alternatives were charge at receipt or at send. The contract makes accepted send irreversible, so charge at send and preserve old replay with a frozen rules revision. Risk: legacy results may show different pending energy. Reconsider only with a formal historical migration and verified old journal preservation.
2. **Frozen inputs and history.** Alternative was recompute using current config, which would invalidate the publication. Freeze model, data, release and rules on launch; version-key Redis cache and cutoff-bounded history. Reconsider if storage pressure warrants a content-addressed immutable store, with replay equality.
3. **Scientific assumption.** A common delay and every admissible fit, rather than choosing minimum RMS as truth. If both zero/positive delays survive, Ambiguous, even with a smaller RMS for one. A discriminating extra receiver must have sufficiently distinct predictions relative to tolerance. More recordings or calibrated uncertainties can change the model; positive delay is not proof of life.
4. **Release promotion.** Rebuilding during publishing risks an untested image; promote the same local image that passed checks and scan. Staging and examination use separate project names, database volumes, ports, protected environments and private secrets.

Review: negative validation cases, invalid-phase advice, lost response, historical replay, independent forecast parity, two-browser hearing and config restart were exercised. The observed execution host had no Docker engine or GH credentials. Compose/NGINX/release/incident changes are implementation only until run on target. No human observation, approval, registry digest or dashboard/alert screenshot has been fabricated.

## AI assistance record
ChatGPT analyzed the supplied paper and checklist, identified receipt-time energy debit and history leak, implemented validation/UI/API/evidence changes, wrote reproducible tests and improved CI/incident scripts. Verification relied on actual commands and raw logs, not generated assertions. The candidate must review code and explain the changes, conduct an actual independent usability observation and obtain an actual reviewer. See docs/PR_DRAFT.md.

Dependency audit: npm audit --audit-level=high exited 0; 3 moderate advisories remain, no high or critical findings. The actual container scan remains pending and must be reviewed before promotion.
