# Draft pull request: close remaining Nereid verification gaps
Base: supplied exam revision. Head: completion branch in the bundled Git history.
Stories: N-101 through N-107; N-108 through N-110 require further target/human evidence.

Summary: send-time energy debit, protected historical replay, validated manifest, visual decision branches, interrupted response recovery, historical publication hearing, stronger Postman checks, separate PostgreSQL backup restore, immutable release/incident automation.

Review checklist:
- [ ] Candidate explains send and resolve transactions and why legacy replay differs.
- [ ] Independent human reviewer checks the changed code against the paper.
- [ ] Review evidence from completion-* logs instead of relying on claims.
- [ ] Check exact deployed image, real monitoring, rollback and user observation.
- [ ] Add actual PR URL, review decision, Actions run, published digest and environment approval. Do not mark these as done before they occur.

Remote setup (candidate-owned, private repository only):
1. Restore the Git bundle to a local clone; retain the supplied baseline.
2. Create a private empty repository in the candidate's GitHub account; push the exam branch as main, completion branch separately, and baseline/release tags.
3. Import agile-board.csv as a visible Agile board or create equivalent issues in a private GitHub Project. Link story N-101 to the completion PR.
4. Request a real review, enable required checks/branch protection, and merge only after review and successful checks.
5. Set protected staging/examination environments with required reviewers, scoped GHCR pull access, and trusted runner labelled nereid. Inspect the actual Actions run/release digest.
6. Collect evidence after executing the deployment and rollback. This document is a draft, not a claim those steps occurred.
