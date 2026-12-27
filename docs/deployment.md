# Deployment guide

This guide covers the GitHub and Cloudflare settings for the production site
and private pull request previews. Use the `production` and `dev` GitHub
environments. Allow only the `main` branch in each environment.

## Production

Set these repository variables and production environment values in GitHub.

| Location | Setting | Value |
|---|---|---|
| Repository variable | `SITE_DOMAIN` | Public hostname without `https://` or `www`, such as `mrinmaydhar.com` |
| Repository variable | `CLOUDFLARE_WORKER_NAME` | Worker name, such as `mrinmaydhar-site` |
| Repository variable | `CLOUDFLARE_WORKERS_DEV_SUBDOMAIN` | Account subdomain label, such as `mrinmaydhar` |
| Repository variable, optional | `CLOUDFLARE_PREVIEW_DOMAIN` | Legacy preview hostname on the production Worker. Leave unset for a new installation. |
| Repository variable | `WORKERS_PRODUCTION_ENABLED` | `true` when production is active |
| Repository variable, optional | `RESUME_PDF_FILENAME` | Download filename. The default is `Resume.pdf`. See the [README](../README.md#build-and-checks) for naming rules. |
| Environment variable | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |
| Environment secret | `CLOUDFLARE_API_TOKEN` | Workers Admin for this account and Zone Read for this domain |

- Keep the Workers **Free** plan and **Full (strict)** SSL mode.
- Keep the domains for `SITE_DOMAIN` and `www.SITE_DOMAIN`, and the
  `www` redirect to `SITE_DOMAIN`.
- Do not add DNS Write, Cache Purge, or redirect edit permissions.
- Keep GitHub Pages unpublished with **GitHub Actions** as its source.

The deploy workflow generates the Worker name and routes from the Actions
variables. It enables the production `workers.dev` address for the live file
check. `SITE_DOMAIN` also supplies the canonical origin in the built HTML
metadata. [wrangler.json](../wrangler.json) is the local build configuration.

### Manual deployment

Run **CodeQL** on `main` first if the latest commit has no full scan, the
scan failed or it is more than eight days old. Then run **Deploy Site**
from `main` and enter `DEPLOY_PRODUCTION` when prompted.
Production must already be enabled. The workflow checks the deployed files,
HTTPS, and the `www` redirect.

To pause deployment and monitoring, set `WORKERS_PRODUCTION_ENABLED=false`.
The published site remains available. Get approval before changing production
activation or deployment settings.

For automatic and manual releases, the build and CodeQL can run in
parallel. Before the production job starts, a read-only check requires
both full CodeQL analyses for the exact commit, with rules executed and
no reported findings or errors. A newer deployment run supersedes an old
one. If a scan was incomplete, rerun both categories before retrying the
latest release.

## Private pull request previews

For a ready pull request from a repository branch, **Dev Preview** deploys a
private Worker Preview after **CI Gate** passes. New commits update the same
preview. Open the **Private PR Preview** status details to find the link.
**Clean Up PR Preview** removes the preview when the pull request closes or
merges. To retry cleanup, run that workflow manually from `main` with the
pull request number.

Pull requests that change only `README.md` or `docs/` skip preview deployment.
For a fork contribution that needs a preview, review the changes and open a
pull request from a repository branch.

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

In Cloudflare Access, allow Cloudflare account members and add a Service Auth
policy for the token. Protect the dev Worker and its preview URLs before
enabling previews. On both preview addresses, the workflow checks the
anonymous login redirect to the expected team and compares authenticated
responses with the build. Require **Private PR Preview** in the `main`
ruleset after the first successful private preview.

In GitHub Actions policies, allow `pull_request_target` and
`workflow_dispatch` for
[cleanup-preview.yml](../.github/workflows/cleanup-preview.yml). Limit the
allowed actors to repository maintainers and the Renovate app. The workflow
uses code from `main` and verifies that the pull request is closed before
deleting its preview.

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
