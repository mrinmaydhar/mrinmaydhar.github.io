---
name: portfolio-ci
description: Verify or troubleshoot this portfolio's GitHub checks, Renovate updates, private Cloudflare previews, production releases and monitoring. Use for CI or deployment work and for deciding which checks a change should trigger.
---

# Verify the portfolio pipeline

Read [AGENTS.md](../../../AGENTS.md) for publishing rules. Use the
[deployment guide](../../../docs/deployment.md) for settings and recovery.
Keep production activation, domains and credentials unchanged without approval.

## Predict the work

- Run `git diff --check`, `actionlint`, `node --test .github/scripts/*.test.cjs`
  and `pre-commit run --all-files --show-diff-on-failure` for pipeline changes.
  Run `pre-commit run gitleaks-history --hook-stage manual --all-files` for
  the same history check as CI. Review redacted results locally.
  Use the CI Python environment for `python -I .github/scripts/check-workflows.py`.
  Audit exceptions with the pinned zizmor version and `--offline --no-config
  --no-ignores --persona pedantic`. The trusted preview needs `workflow_run`.
  Keep local reusable calls on `./` until actionlint supports `$/`.
- Read [changes.cjs](../../../.github/scripts/changes.cjs). Compare
  `latestRelease(merge)` with the merge SHA to predict deployment.
  Replay the real base and head with `inspect('pull_request', base, head)`.
  Replay the first parent and merge with `inspect('push', before, merge)`.
  The first result selects a build and preview. The second selects main
  CodeQL. Unknown files, renames across the boundary and incomplete diffs
  must retain coverage. Keep deployable inputs out of all exemptions.
- A draft can have skipped workflow records. On ready, check the new run ID,
  attempt and SHA. Expect dependency review, secret history, both CodeQL
  categories and both required statuses. A skipped preview job needs an
  explicit successful **Private PR Preview** exemption on the current head.

## Follow a release

1. Check **Dev Preview** by the triggering CI run. Its own SHA is on
   `main`. Only trusted code from that branch can use the dev credentials.
   A PR supplies one static bundle. Never execute a PR script with secrets.
2. For a site change, confirm anonymous denial and authenticated file checks
   on both preview addresses. Record the static SHA-256 in the status.
   The preview runs the Worker and deployment tools from the base branch.
   Test changes to those programs locally and check production after merge.
3. Confirm **Delete the preview after testing** in the same dev job.
   A preview exemption needs no cleanup. For an interrupted run, retry
   **CI Gate** or use **Clean Up PR Preview** after the PR closes.
4. For a release, match the merge SHA, both main analyses, the preview
   workflow on the first parent, and the rebuilt static digest. Check
   **Deploy Site** inside the **CodeQL** push run. For a manual deployment
   check the separate **Deploy Site** run. Open the home page and résumé.
   Check the public manifest in a browser if Cloudflare challenges the
   runner. Keep bot protection on. Repeat a page request without changing
   the URL. Require `private, no-store` and a different CSP nonce each time.
5. If the scan is stale or incomplete, run **CodeQL** on current `main`.
   Rerun **Monitor Public Site** to verify coverage. Check whether a newer
   release exists before retrying. Rerun the full push workflow to refresh
   both analyses and the build. A manual scan alone cannot deploy.

## Diagnose a delayed merge

- Check `gh pr view NUMBER --json headRefOid,baseRefOid,autoMergeRequest,mergeStateStatus,statusCheckRollup`.
  Match both commits, the latest check attempt and the preview status. Verify
  review threads and inspect the PR timeline for disabled auto-merge or a
  new commit. Check the main ruleset history for rejected updates.
- Measure the interval from the final required result to merge separately
  from Renovate's release age. For a pending update, check the Dependency
  Dashboard and publication time before diagnosing a missing PR.
- Use read-only queries while timing auto-merge. On an eligible PR,
  `gh pr merge --auto` can merge immediately. Record any intervention and
  leave Renovate PRs under Renovate's control.

## Check for drift

- From a trusted checkout of `main`, run
  `bash .agents/skills/portfolio-ci/scripts/audit-github.sh` with `gh`
  and `jq`. It reads merge rules, Actions permissions, deployment policies,
  secret names and scheduled monitor health. Check failures before making
  changes. Keep administrator access out of Actions.
- Confirm the dev token's resource matches the separate preview Worker and
  has no zone grant. Check that only the dev Access application accepts
  its service token. Inspect metadata only. Never print secret values.
- Check the Renovate dashboard for each tool. The compiler image digest in
  [compile-resume.sh](../../../.github/scripts/compile-resume.sh) needs
  separate review. Check the daily monitor for digest warnings. Verify
  the upstream source and age before changing the pin,
  then compare clean and cached PDF builds.
- Measure job seconds from job start to completion, excluding skipped jobs.
  Report queue time and elapsed time separately for parallel jobs.
