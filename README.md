# Personal website

Static site hosted on Cloudflare Workers Static Assets. [web/](web/) contains
the landing page and assets; [resume/](resume/) contains the LaTeX resume and PDF
viewer. The custom domains use Workers. GitHub Pages remains enabled as a rollback
origin until its separately approved shutdown.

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
  verification and legacy TLS recovery. Hook/gate configuration changes and manual runs
  execute all hooks.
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
uncommitted files and history. Site/TLS tests mock network calls. Offline zizmor does
not audit upstream dependencies; passing checks is not a security guarantee.

## Deployment configuration

Keep the existing **Settings -> Environments -> github-pages** environment during
migration. Its name does not select a hosting provider. It permits only `main`.
The deployment uses its secret and variable without exposing either to PR jobs.

| Kind | Name | Purpose |
|---|---|---|
| Repository variable | `SITE_DOMAIN` | Canonical hostname, `mrinmaydhar.com`; must match the routes in `wrangler.jsonc` |
| Repository variable | `WORKERS_PRODUCTION_ENABLED` | Set to exactly `true` only after approval of the domain switch; absent/false blocks Workers deployment |
| `github-pages` environment variable | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID, not the zone ID; this is not a credential |
| `github-pages` environment secret | `CLOUDFLARE_API_TOKEN` | **Account -> Workers -> Admin**, limited to the owning account; **Zone -> Zone -> Read**, limited to this domain |
| Temporary repository variable | `CLOUDFLARE_ZONE_ID` | Retained for migration and legacy recovery code until cleanup |
| Legacy `github-pages` environment secret | `PAGES_RECOVERY_TOKEN` | Retained only until the approved switch is verified; not used by Workers deployment |

Keep the token out of repository secrets: eligible workflows on other
same-repository branches can access repository secrets. Environment secrets are
restricted by the environment's branch policy. The account ID can be an
environment variable because it is not a password. Do not select the legacy
**Workers Scripts** permission.

Normal static-asset deployment does not need DNS Read, DNS Edit, or Cache Purge.
The one-time migration uses temporary zone-scoped DNS Read, DNS Write/Edit, and
Dynamic URL Redirects Write permissions. Remove these after the verified switch.
The legacy TLS workflows must remain disabled during migration, especially while
the token has DNS Write access.

Keep the Workers **Free** plan. Static assets need no Worker application script,
database, or paid service. The browser-facing certificates are managed by
Cloudflare. Keep **Full (strict)** enabled; no external GitHub origin certificate
is used after the switch.

### When workflows run

| Workflow | Trigger |
|---|---|
| [CI Gate](.github/workflows/checks.yml) | PR to `main`, or manual |
| [Deploy Site](.github/workflows/deploy.yml) | Relevant pushes to `main` after production activation; manual runs require `DEPLOY_PRODUCTION` |
| [Monitor Public Site](.github/workflows/monitor-site.yml) | Daily at 03:17 UTC, or manual, after production activation |
| [Legacy TLS monitor](.github/workflows/monitor-tls-cert.yml) | Disabled; retained for approved cleanup |
| [Legacy TLS recovery](.github/workflows/recover-tls-cert.yml) | Disabled and blocked when production activation is `true`; retained for approved cleanup |

Merging this preparation alone does not deploy to Workers or change DNS. Once
approved and activated, deployment uploads a new asset version and attaches the
two custom domains from [wrangler.jsonc](wrangler.jsonc). Existing ordinary CNAMEs
must be removed first: Wrangler's DNS override applies only to Worker-owned
records, not the current GitHub Pages CNAMEs. Do not activate production before
recording DNS and getting the owner's approval.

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

## Approved domain switch

The approved switch completed on 2026-11-30. Production deployment
[46409277981](https://github.com/mrinmaydhar/mrinmaydhar.github.io/actions/runs/46409277981)
and the independent public monitor
[46409499070](https://github.com/mrinmaydhar/mrinmaydhar.github.io/actions/runs/46409499070)
passed. The live website, resume viewer, PDF, HTTPS, and canonical redirect were
verified. `WORKERS_PRODUCTION_ENABLED` is `true`.

Only the two original Pages CNAMEs were deleted. The removal check confirmed all
eight unrelated DNS records unchanged: two MX, five TXT, and one other CNAME.
The old TLS workflows are disabled. GitHub Pages remains enabled; its shutdown
and removal of legacy/temporary code and credentials need separate approval.

Wrangler is pinned in [package.json](package.json) and the npm lockfile. Use
`npm ci`, then `npx --no-install wrangler deploy --dry-run` and
`node .github/scripts/verify-build.cjs` with the built site in `public/` for local
validation without publishing. Use the approved `main` workflow for real
deployments: the configured routes include the live apex and `www`.

The first-production switch procedure is retained below for reference. Do not
repeat the CNAME-removal operation after the switch:

1. Get the owner's approval to merge the production PR. Leave
   `WORKERS_PRODUCTION_ENABLED` unset until the separate switch approval.
2. Record the current apex and `www` DNS records, including target, TTL, and proxy
   state. API-based recording needs temporary **DNS Read** for this zone. Do not
   grant DNS Edit or Cache Purge by default. Removing the two original Pages
   CNAMEs needs separate approval and temporary DNS Write/Edit for this zone.
3. Get explicit approval for the domain switch. Stop the legacy TLS monitor and
   recovery workflows, and check that no recovery job is still running.
4. Create a free Cloudflare **Single Redirect** rule:
   - Match hostname `www.mrinmaydhar.com`.
   - Use a dynamic destination:
     `concat("https://mrinmaydhar.com", http.request.uri.path)`.
   - Use status **301** and enable **Preserve query string**.
   - Do not enable a paid service. If automation needs rule-edit permission,
     request it separately; Workers Admin does not imply access to zone rules.
5. After explicit approval, remove only the two saved Pages CNAMEs with the
   guarded helper described below. Keep all other DNS records, including MX and
   TXT records. Downtime can occur until the custom domains are attached.
   Set repository variable `WORKERS_PRODUCTION_ENABLED=true`. Run **Deploy Site**
   from `main` with `confirm=DEPLOY_PRODUCTION` to attach the custom domains.
6. Confirm the deployment checks and inspect the website and resume on the live
   domain. Confirm the `www` redirect preserves paths and query strings.
7. Get approval to disable GitHub Pages. Keep it available until these checks pass.
   Then remove the legacy monitor/recovery workflows, their scripts/tests, the
   unused zone variable, and the PAT secret in a cleanup PR. Revoke the PAT if no
   other service uses it. Remove temporary token permissions.

The temporary [domain setup workflow](.github/workflows/setup-workers-domain.yml)
supports `inspect` with confirmation `CHECK`, and `create-redirect` with
confirmation `CREATE_REDIRECT`. The separately approved `remove-pages-cnames`
mode requires `REMOVE_PAGES_CNAMES`. It runs only on `main` in the protected
environment. All modes record only the two site CNAMEs in a seven-day Actions
artifact. Inspection does not change settings. Redirect creation requires a saved
backup and stops if existing active rules need review. Neither mode writes DNS.
The removal mode checks the two original record IDs, hostnames, CNAME targets,
TTL, and proxy settings, then rechecks each exact ID before its individual DELETE.
It refuses other IDs or record types. It compares all other DNS records before
and after deletion, including paginated MX/TXT records. The artifact includes
counts by type, not the contents of unrelated records. A failed check stops the
operation; it does not automatically retry deletion or restore DNS.
No mode replaces other rules, changes SSL mode, activates production, or disables Pages.
Inspection/redirect setup needs temporary zone-scoped **DNS Read** and **Dynamic URL Redirects Write**
(called **Edit** in some dashboard views), in addition to the deployment token's
existing permissions. Removal also requires **DNS Write/Edit**. Remove this workflow, its helper/test, and the temporary
permissions after the verified switch and approved cleanup.

If a switch check fails, stop and report it. Do not reset the domain repeatedly.
Disabling the activation variable does not restore DNS. Restore the recorded
records only after rollback approval. The environment can retain its current name
without affecting hosting; moving it later must preserve its branch restrictions.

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

The literal `v4` in `api.cloudflare.com/client/v4` is the Cloudflare REST API
contract, not a pinned package or Action. Renovate cannot safely translate it to a
future major API. The pinned GitHub Actions are updater-managed; Cloudflare request
shape and DNS safety are covered by tests instead. Adding the Cloudflare SDK would
add an install, lockfile, and update surface for only two read/patch operations.

Limitations:

- GitHub raises no security alerts for SHA-pinned Actions or hooks, so their fixes
  arrive as normal updates after 7 days. The pre-commit package gets security PRs.
- Age, tests, and builds reduce risk but do not prove an update is safe.

Setup: install the Mend Renovate GitHub App for this repository only. With
`.github/renovate.json` on `main`, Renovate skips its onboarding PR. Job logs are
in the Mend Developer Portal. Dependabot alerts stay enabled because Renovate reads
them; Dependabot security updates are off to avoid duplicate PRs.

## Legacy GitHub Pages TLS recovery

This code remains only until the approved switch is verified. Production
activation blocks these jobs. The current Cloudflare token does not have the DNS
permissions they require. Do not run recovery during migration.

The monitor is **read-only**; it does not renew certificates, reset domains, change
DNS, or lower Cloudflare security. It checks Pages certificate state, expiry within
21 days, public HTTPS, `www` redirects, and each discovered GitHub Pages IPv4 origin.
Origin addresses come from `<repository-owner>.github.io`, never the proxied custom
domain. Logs report HTTP status and curl exit status separately.

The public Cloudflare probe requests `/favicon.ico` with a unique query string. The
query bypasses the CDN cache, so a 526 still surfaces. Cloudflare bot protection
challenges automated HTML requests from CI runners but, by default, not static
assets. A challenged probe (`cf-mitigated: challenge`) never reaches the origin, so
the monitor fails with a specific message instead of reporting the site healthy.
Keep static assets exempt from bot challenges.

Cloudflare **526** means origin-certificate validation failed. Switching to **Full**
hides that problem; retain **Full (strict)** and repair the origin certificate.

When the monitor fails on `main`, it calls the recovery workflow automatically.
The recovery first rechecks Pages and the origin certificate; an unrelated WAF,
HTTP, DNS, or monitor failure ends without writes. It resets the custom domain only
when Pages reports an expired certificate or `bad_authz`, or direct TLS verification
reports a certificate error. The workflow then:

1. Requires the configured Pages domain to be verified and unchanged. HTTPS
   enforcement may be disabled during certificate renewal and is restored afterward.
2. Requires both Cloudflare CNAMEs to point to `<repository-owner>.github.io`
   before changing anything. It builds an allowlist from exactly those two record
   IDs; unrelated records are never eligible. Cloudflare requests are limited to
   list operations and a `PATCH` whose only field is the existing record's
   `proxied` flag. The workflow never creates or deletes DNS records.
3. Verifies the Pages PAT with a no-op update before changing any DNS record. A
   403 stops recovery immediately and leaves both CNAMEs untouched. While a
   certificate is provisioning, GitHub returns 404 (observed) or 409 (documented)
   with "The certificate has not finished being issued". Only that exact
   authorized-state response lets recovery continue. Any other response, including
   a plain 404, fails closed.
4. Temporarily makes the CNAMEs DNS-only, verifies that state through Cloudflare's
   API, and waits up to 10 minutes for public DNS caches to reach Pages.
5. Removes and immediately restores the Pages hostname without forcing HTTPS, then
   waits up to an hour for a certificate covering apex and `www`.
6. Waits up to about 5 minutes for both hostnames to verify directly against every
   Pages origin without `--insecure`. It then enables Pages HTTPS enforcement,
   retrying for up to about 5 minutes while GitHub reports the certificate as still
   being issued. Other client errors stop recovery.
7. Restores each record's original proxy state, including on failure, and verifies
   that Cloudflare no longer returns 526. A challenged probe fails this check.

Waits in steps 4–6 stop 80 minutes after recovery starts. That leaves time for
rollback within the job's 120-minute timeout, because a runner timeout would skip it.

The TLS monitor runs at most daily, and overlapping monitor/recovery runs queue so
they cannot reset ACME state concurrently. A manual `Recover TLS Certificate` run on
`main` requires the confirmation value `RECOVER` and still runs the same checks. The
recovery never changes Cloudflare's SSL mode, and any failed rollback leaves the
workflow failed rather than silently succeeding.

If recovery keeps failing, inspect its summary and
[GitHub's provisioning guidance](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https#troubleshooting-certificate-provisioning-certificate-not-yet-created-error)
before manually retrying. Verify the domain-verification TXT record, remove
conflicting A/AAAA records, and allow `letsencrypt.org` in any CAA policy. Repeated
failures need escalation to GitHub Support or a move away from GitHub Pages.
