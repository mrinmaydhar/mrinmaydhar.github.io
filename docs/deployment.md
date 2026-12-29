# Deployment guide

This guide covers the GitHub and Cloudflare settings for the production site
and private pull request previews. Use the `production` and `dev` GitHub
environments. Allow only the `main` branch in each environment.

## Merge requirements

Require an up-to-date PR, resolved conversations and the GitHub Actions
checks **Pre-merge Quality Gate** and **Private PR Preview**. Require
CodeQL results for `main` with all security severities and error-level
alerts. Keep merge commits enabled. The automatic release checks the
parents of each merge.

Keep the default workflow token read-only and disable automatic PR
approval by Actions. Require full commit SHAs for external actions and
allow only GitHub-owned actions and local workflows. Require approval
for fork workflows from all outside contributors.

## Production

Set these repository variables and production environment values in GitHub.

| Location | Setting | Value |
|---|---|---|
| Repository variable | `SITE_DOMAIN` | Public hostname without `https://` or `www`, such as `mrinmaydhar.com` |
| Repository variable | `CLOUDFLARE_WORKER_NAME` | Worker name, such as `mrinmaydhar-site` |
| Repository variable | `CLOUDFLARE_WORKERS_DEV_SUBDOMAIN` | Account subdomain label, such as `mrinmaydhar` |
| Repository variable | `WORKERS_PRODUCTION_ENABLED` | `true` when production is active |
| Repository variable, optional | `RESUME_PDF_FILENAME` | [PDF filename](#pdf-filename). Defaults to `Resume.pdf`. |
| Environment variable | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |
| Environment secret | `CLOUDFLARE_API_TOKEN` | Individual Workers Editor for the production Worker only |

- Keep the Workers **Free** plan and **Full (strict)** SSL mode.
- Keep the domains for `SITE_DOMAIN` and `www.SITE_DOMAIN`, and the
  `www` redirect to `SITE_DOMAIN`.
- Do not add DNS Write, Cache Purge, or redirect edit permissions.
- Keep GitHub Pages unpublished with **GitHub Actions** as its source.

Before the first release, create the Worker and bind both custom domains in
Cloudflare. Manage these bindings separately with an authorized administrator.
The deploy workflow uses the existing Worker and verifies the public domains.
It enables the production `workers.dev` address for the live file
check. `SITE_DOMAIN` also supplies the canonical origin in the built HTML
metadata. [wrangler.json](../wrangler.json) is the local build configuration.

The [Worker](../site-worker.mjs) runs first on `/` and `/resume/` to set a
fresh Content Security Policy nonce. Cloudflare uses it for the injected
[bot check](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/javascript-detections/).
The policy also permits the Cloudflare Web Analytics beacon. Keep these
HTML responses out of caches. Check for browser policy errors on the
public domain because local previews do not receive the same scripts.

Existing PDFs, images and CSS use static serving. Missing paths can also
invoke the Worker. Script requests share the account's
[Free plan limit](https://developers.cloudflare.com/workers/platform/limits/).
Above that limit HTML requests can return HTTP 429. Do not enable
Worker-first routing for every path.

### PDF filename

Use 1 to 120 letters (A–Z or a–z), digits, underscores or hyphens, followed
by lowercase `.pdf`. The build reserves `main.pdf` regardless of case to keep
the original URL working. After changing `RESUME_PDF_FILENAME`, run a
[manual deployment](#manual-deployment) before the next monitor check.

### Release checks

For a [production change](../.github/scripts/changes.cjs) on `main`,
[CodeQL](../.github/workflows/codeql.yml) runs the build and both full
analyses in parallel. The **Deploy Site** jobs start only after all three
succeed. PRs, scheduled scans and manual CodeQL runs cannot deploy.

[Release Site](../.github/workflows/release.yml) serializes automatic and
manual releases. Before production credentials become available, a read-only
job checks both full CodeQL reports for the exact commit. Each must run
rules and report no findings, warnings or errors. An automatic release
also checks the merge parents and the digest from the private preview.
The preview must have run from the first parent and its static files must
match the production build.

Both callers must name `CLOUDFLARE_API_TOKEN` in the reusable workflow
call. Keep the value in the `production` environment. A missing mapping
can leave the token empty even when the account ID is available.
Do not copy the token to repository secrets or inherit all secrets.

A later change to production inputs supersedes a release, even if it
reverts the previous change. A docs-only merge does not. Check the latest
release and any manual deployments before retrying. If an automatic scan
or build failed, fix the cause and rerun **all jobs** in the latest
eligible push run. Retrying the deploy job alone can reuse stale evidence.
If the deployed site is faulty, revert the change in a signed PR through
the same gates. Verify the new deployment and live site.

### Manual deployment

Run **CodeQL** on `main` first if the latest commit has no full scan, the
scan failed or it is more than eight days old. Then run **Deploy Site**
from `main` and enter `DEPLOY_PRODUCTION` when prompted.
Production must already be enabled. The workflow checks the deployed files,
HTTPS, and the `www` redirect.

To pause deployment and monitoring, set `WORKERS_PRODUCTION_ENABLED=false`.
The published site remains available. Get approval before changing production
activation or deployment settings.

Manual deployment can apply approved settings without a PR preview.
It requires the current `main` commit and a successful full scan. If a scan
is still running, wait for it to finish before starting **Deploy Site**.

### Monitoring

[Monitor Public Site](../.github/workflows/monitor-site.yml) is scheduled for
03:17 UTC daily when production is enabled. It checks the pages and headers on
the Worker, then the public assets, both PDF URLs and the `www` redirect.
Cloudflare can challenge automated requests for HTML and the web manifest
on the public domain. The Worker and private previews must serve the real
files. A Cloudflare challenge on the first public manifest request produces
a warning. A plain denial, invalid manifest or wrong redirect fails the check.
After deployment, open the pages and `/site.webmanifest` in a browser.

Enable GitHub private vulnerability reporting. In Cloudflare Security
Center, set the `security.txt` contact to the repository's
`https://github.com/OWNER/REPO/security/advisories/new` URL. The monitor
warns 30 days before expiry. Confirm the reporting link still works
before you renew the file. A missing, expired or incorrect contact
fails the monitor.

The monitor checks the latest full CodeQL report for each language on
`main`. After a docs-only merge, those reports can belong to an earlier
commit. Weekly scans refresh them. If a report is missing, incomplete,
over eight days old or contains findings, investigate the failure. Run
**CodeQL** on `main`, check both analyses, then run **Monitor Public Site**.
These checks do not trigger a deployment.

A ready PR warns if no scheduled monitor has succeeded in 48 hours.
Manual retries do not reset the timer. The daily monitor also warns if
the upstream TeX image changes or the registry check fails. Review the
image before updating the digest in a signed PR. Neither warning blocks
a repair. Without a PR or scheduled run, GitHub cannot report its own
outage.

## Private pull request previews

For a site change on a ready PR from a repository branch, **Dev Preview**
deploys a private Worker Preview after **CI Gate** passes. It checks both
addresses and deletes the preview in the same job, even if a check fails.
Open **Private PR Preview** to inspect the results. A cleanup error blocks
the merge. Rerun **CI Gate** to retry. If a runner stops before cleanup
and the PR has closed, run **Clean Up PR Preview** from `main` with the PR
number. It checks that the PR is closed before deleting the preview.

The workflow on `main` independently
[compares the Git trees](../.github/scripts/changes.cjs) for the current PR.
If the files cannot affect the site, the required status records a
successful exemption. Review fork contributions
and open a PR from a repository branch to get the required preview status.

The PR build tests its own Worker and Wrangler locally without Cloudflare
secrets. The private preview uses the Worker and deployment tools from
`main`. The SHA-256 comparison covers the static files. When deployment
code changes, check its behavior again after the production release.

### Preview setup

Create a separate Worker for previews. Leave its public base address off
and give it no production routes or bindings. Add the following variables
to the `dev` GitHub environment.

| Name | Value |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | Account that owns the preview Worker |
| `CLOUDFLARE_DEV_WORKER_NAME` | Name of the dedicated preview Worker, such as `mrinmaydhar-site-dev` |
| `CLOUDFLARE_ACCESS_DOMAIN` | Access team hostname, such as `example.cloudflareaccess.com` |
| `CLOUDFLARE_DEV_PREVIEW_DOMAIN` | Optional custom preview hostname. Leave unset for `workers.dev`. |

Use these secrets in `dev` only.

| Name | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Individual Workers Editor on the preview Worker only, with no zone grants |
| `CF_ACCESS_CLIENT_ID` | Client ID of the Access service token for GitHub preview checks |
| `CF_ACCESS_CLIENT_SECRET` | Client secret of the same Access service token |

In Cloudflare Access, allow Cloudflare account members. Attach the Service
Auth policy only to the dev application. Keep the service token out of
production preview policies. Protect the dev Worker and its preview URLs before
enabling previews. On both preview addresses, the workflow checks the
anonymous login redirect to the expected team and compares authenticated
responses with the build. Require **Private PR Preview** in the `main`
ruleset after the first successful private preview.

Use a 90-day Access service token (2160 hours). Keep the Cloudflare
**Expiring Service Token Alert** enabled for all tokens. It emails the
administrator seven days before expiry. Before expiry, add a replacement
to the dev policy alongside the old token. Update both dev secrets when
no previews are running. Check both private URLs and cleanup on a ready
PR before removing the old token from the policy and deleting it.

The trusted workflow on `main` accepts a single `static-site.json` file
from the current CI attempt. It checks the artifact ID, origin, size,
digest, paths and data before using the dev token. Rerun the **entire CI
Gate** if the artifact expired or came from an older attempt. If you
change the set of published files, ensure the reader on `main` can accept
the new format before removing the old format from the build.

The preview needs `workflow_run` to use the protected `main` revision.
[CI checks the exception](../.github/scripts/check-workflows.py) and
rejects unexpected zizmor ignores. Keep manual cleanup restricted to
maintainers. No workflow needs `pull_request_target`.

If you configure a custom preview hostname, attach it to the dev Worker
and configure TLS and Access separately. Keep zone management out of CI.
The production workflow checks its own `workers.dev` address.

## Use a fork for a different site

Create the GitHub environments, variables, secrets, and merge rules in the fork.
Set up the Worker, domains, `www` redirect, and preview Access in your Cloudflare
account. Replace the site content in [web/](../web/) and [resume/](../resume/).
Update [CODEOWNERS](../.github/CODEOWNERS) if you use code owner reviews.

If you block force pushes on all branches, give the Renovate app a bypass only
on `renovate/**` branches so it can rebase its pull requests. Keep the required
checks and force push protection on `main`.
