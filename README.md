# Personal website

Static site hosted on Cloudflare Workers Static Assets. [web/](web/) contains
the landing page and assets; [resume/](resume/) contains the LaTeX resume and PDF
viewer. The custom domains use Workers. GitHub Pages is unpublished, with its
source set to GitHub Actions and no Pages publishing workflow.

## Contributions and CI

Use a feature branch and open a pull request targeting `main`. The main-branch
ruleset requires the **Pre-merge Quality Gate**, an up-to-date branch, and resolved
review conversations. Direct pushes, force-pushes, and branch deletion are blocked;
there are no bypass actors.

This is a solo-maintainer repository. [CODEOWNERS](.github/CODEOWNERS) requests
the owner's review on bot/contributor PRs once this file is on `main`. Formal
approvals are not required: GitHub does not allow authors to approve their own PRs.
The owner currently holds the only collaborator role with merge access.

[CI Gate](.github/workflows/checks.yml) runs on PRs to `main` and manual requests,
**not again after merge**. It uses GitHub-hosted runners and read-only permissions.
The required **Pre-merge Quality Gate** passes only if both jobs succeed:

- **Lint, security, and tests** runs the same [pre-commit hooks](.pre-commit-config.yaml)
  used locally: actionlint/ShellCheck and zizmor check changed workflows,
  check-jsonschema validates the Renovate config, and Node tests cover site
  verification. Hook/gate configuration changes and manual runs execute all hooks.
  Gitleaks scans full commit history, including secrets added and later removed.
- **Build site** runs the same [build](.github/workflows/build-site.yml) as
  deployment: it compiles the resume when its inputs change, validates a Workers
  deployment without publishing, checks the built site in a local Workers
  runtime, then uploads a short-lived static-site artifact.

The gate always runs, even for documentation-only PRs. It never receives Cloudflare
credentials or deploys the site. Local hooks alone can be bypassed; the required
GitHub check is the merge gate. Secret scanning and push protection are also enabled.

### Local checks

Install Python 3, Go, the current Node.js LTS, ShellCheck, and pre-commit
(`pip install -r .github/ci-requirements.txt`). Pre-commit installs the pinned
actionlint, zizmor, check-jsonschema, and Gitleaks tools automatically.

```sh
pre-commit install --install-hooks
pre-commit run --all-files
pre-commit run gitleaks-files --hook-stage manual --all-files
pre-commit run gitleaks-history --hook-stage manual --all-files
git diff --check
```

Normal commits scan staged changes for secrets; the manual commands also check
uncommitted files and history. Site verification tests mock network calls.
Offline zizmor does not audit upstream dependencies; passing checks is not a
security guarantee.

## Deployment configuration

Use the **Settings -> Environments -> production** environment.
It permits only the `main` branch, independently of the repository ruleset that
requires PRs and checks before changes can reach `main`.
The deployment uses its secret and variable without exposing either to PR jobs.

| Kind | Name | Purpose |
|---|---|---|
| Repository variable | `SITE_DOMAIN` | Canonical hostname, `mrinmaydhar.com`; must match the routes in `wrangler.jsonc` |
| Repository variable | `WORKERS_PRODUCTION_ENABLED` | Set to exactly `true` for production deployment and the daily monitor; absent/false pauses them without unpublishing the site |
| `production` environment variable | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID, not the zone ID; this is not a credential |
| `production` environment secret | `CLOUDFLARE_API_TOKEN` | **Account -> Workers -> Admin**, limited to the owning account; **Zone -> Zone -> Read**, limited to this domain |

Keep the token out of repository secrets: eligible workflows on other
same-repository branches can access repository secrets. Environment secrets are
restricted by the environment's branch policy. The account ID can be an
environment variable because it is not a password. Do not select the legacy
**Workers Scripts** permission.

Normal static-asset deployment does not need DNS Read, DNS Write/Edit, Cache Purge,
or Dynamic URL Redirects Write. The Cloudflare token needs only Workers Admin and
Zone Read. Keep the existing `www`
redirect rule; removing token permission does not remove the rule. The old
GitHub recovery PAT and migration permissions are no longer used.

Keep the Workers **Free** plan. Static assets need no Worker application script,
database, or paid service. The browser-facing certificates are managed by
Cloudflare. Keep **Full (strict)** enabled; no external GitHub origin certificate
is used.

### When workflows run

| Workflow | Trigger |
|---|---|
| [CI Gate](.github/workflows/checks.yml) | PR to `main`, or manual |
| [Deploy Site](.github/workflows/deploy.yml) | Relevant pushes to `main` after production activation; manual runs require `DEPLOY_PRODUCTION` |
| [Monitor Public Site](.github/workflows/monitor-site.yml) | Daily at 03:17 UTC, or manual, after production activation |

Deployment uploads a new asset version and maintains the two Worker custom
domains from [wrangler.jsonc](wrangler.jsonc). Do not recreate the old GitHub Pages
CNAMEs: ordinary CNAMEs conflict with Worker custom domains. No workflow resets a
GitHub certificate, toggles DNS proxy settings, or edits the `www` redirect rule.

The required PR gate validates the build before merge. Automatic deployment
responds to site, resume, npm dependency, Wrangler, verifier, and build/deployment
workflow changes. Manual deployments must select `main` and type
`DEPLOY_PRODUCTION`. Deployments queue instead of cancelling an upload in progress.
No cache-purge step or certificate-reset operation is used.

The PDF cache hashes resume inputs and the build workflow, excluding the HTML
viewer and generated PDF. Website/viewer changes reuse the PDF; changed inputs or
a missing/evicted cache trigger compilation. Missing/empty PDFs fail the build.
PR caches are scoped to the PR, so `main` recompiles once after merging resume
changes. Delete the matching Actions cache to force recompilation.

## Hosting and local validation

The approved switch completed on 2026-11-30. Production deployment
[46409277981](https://github.com/mrinmaydhar/mrinmaydhar.github.io/actions/runs/46409277981)
and the independent public monitor
[46409499070](https://github.com/mrinmaydhar/mrinmaydhar.github.io/actions/runs/46409499070)
passed. The live website, resume viewer, PDF, HTTPS, and canonical redirect were
verified. `WORKERS_PRODUCTION_ENABLED` is `true`.

Only the two original Pages CNAMEs were deleted. The removal check confirmed all
eight unrelated DNS records unchanged: two MX, five TXT, and one other CNAME.
GitHub Pages is unpublished. Keep its source set to GitHub Actions, not branch
publishing, so ordinary merges do not trigger the built-in Pages deployment.
The legacy TLS recovery and temporary migration code have been removed.
The deployment needs no GitHub Pages PAT or zone ID.

Wrangler is pinned in [package.json](package.json) and the npm lockfile. Use
`npm ci`, then `npx --no-install wrangler deploy --dry-run` and
`node .github/scripts/verify-build.cjs` with the built site in `public/` for local
validation without publishing. Use the approved `main` workflow for real
deployments: the configured routes include the live apex and `www`.

## Public-site verification

[verify-site.cjs](.github/scripts/verify-site.cjs) compares the deployed
`workers.dev` HTML, resume viewer, PDF, and favicon with the build artifact. It
checks the resume trailing slash and a real 404 response.

The live-domain checks and daily monitor request cache-busted favicon and PDF
URLs. They check HTTPS, content type, a PDF signature, and the canonical final URL
including the query string. They require the Workers-specific response header
from [web/_headers](web/_headers), so a response from the old GitHub host cannot
count as a completed switch. HTML is checked on `workers.dev` to avoid known
zone bot challenges against CI page requests. The assets must remain exempt from
such challenges. A challenged response fails explicitly.

Each failed check logs its URL, attempt number, and reason. Retries are bounded.
The monitor has no credentials, does not repair DNS or certificates, and never
changes Cloudflare security settings. Enable GitHub Actions failure notifications
to receive alerts.

## Dependency updates

CI uses the latest Python 3 and Node.js LTS (`3.x` and `lts/*` with
`check-latest`), so runtime versions need no maintenance. New runtime releases take
effect on the next run, without a PR or waiting period.

Actions and pre-commit hooks are pinned to commit SHAs with exact version comments
(`# v6.1.0`, and `# frozen: v8.30.1` for hooks). The Mend Renovate app runs
[Renovate](.github/renovate.json) about every 4 hours and updates those pins plus
[ci-requirements.txt](.github/ci-requirements.txt) and the npm deployment dependency:

- Updates wait 7 days after release; fixes for GitHub security alerts skip the wait.
- Minor/patch updates share one PR. Renovate merges it itself, only when the
  Pre-merge Quality Gate passed, the branch is up to date with `main`, and no one
  else pushed to it. It rebases the PR when `main` moves; the ruleset is never bypassed.
- Major updates and digest-only changes (a moved release tag) get separate PRs
  for manual review.
- Renovate's merges trigger Deploy Site when they change the build/deploy workflows.
- The **Dependency Dashboard** issue lists updates waiting out the 7 days, major
  updates awaiting review, and lookup or config errors.

Limitations:

- GitHub raises no security alerts for SHA-pinned Actions or hooks, so their fixes
  arrive as normal updates after 7 days. The pre-commit package gets security PRs.
- Age, tests, and builds reduce risk but do not prove an update is safe.

Setup: install the Mend Renovate GitHub App for this repository only. With
`.github/renovate.json` on `main`, Renovate skips its onboarding PR. Job logs are
in the Mend Developer Portal. Dependabot alerts stay enabled because Renovate reads
them; Dependabot security updates are off to avoid duplicate PRs.
