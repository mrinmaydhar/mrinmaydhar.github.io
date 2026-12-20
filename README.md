# Personal website

[Website](https://mrinmaydhar.com/) | [Resume](https://mrinmaydhar.com/resume/)

## Files

- [web/](web/): website files.
- [resume/](resume/): LaTeX source and PDF viewer.
- [.github/workflows/](.github/workflows/): CI, deployment, and monitoring.
- [.github/scripts/](.github/scripts/): site checks, build preparation, preview artifact validation, and tests.

## Make a change

1. Create a branch.
2. Edit the website files or [resume/main.tex](resume/main.tex).
3. Open a PR to `main`.
4. Wait for **Pre-merge Quality Gate** to pass. Resolve review threads.
5. Merge the PR.

Site and deployment changes trigger publication. PRs that change only README or
`docs/` skip the site build. Website and viewer changes reuse the cached PDF.
LaTeX runs when resume inputs or the build workflow change, or the cache is absent.
The viewer uses the `RESUME_PDF_FILENAME` repository variable for the download
filename (default: `Resume.pdf`). Use letters, numbers, underscores,
or hyphens and a lowercase `.pdf` extension; do not use `main.pdf`. The old
`main.pdf` URL remains available. After changing the variable, manually deploy
the site; monitoring may fail until the deployment finishes.

## Deployment

Use the `production` environment. Allow only the `main` branch.

| Location | Setting | Value |
|---|---|---|
| Repository variable | `SITE_DOMAIN` | Public hostname without `https://` or `www`, for example `mrinmaydhar.com` |
| Repository variable | `CLOUDFLARE_WORKER_NAME` | Name of the Worker, for example `mrinmaydhar-site` |
| Repository variable | `CLOUDFLARE_WORKERS_DEV_SUBDOMAIN` | Account subdomain label, for example `mrinmaydhar` |
| Repository variable (optional) | `CLOUDFLARE_PREVIEW_DOMAIN` | Preview base hostname, for example `preview.example.com`; leave unset for `workers.dev` previews |
| Repository variable | `WORKERS_PRODUCTION_ENABLED` | `true` |
| Environment variable | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |
| Environment secret | `CLOUDFLARE_API_TOKEN` | Workers Admin for this account; Zone Read for this domain |

- Keep the Workers **Free** plan.
- Keep **Full (strict)** SSL mode.
- Keep the domains for `SITE_DOMAIN` and `www.SITE_DOMAIN`, and the `www` redirect to `SITE_DOMAIN`.
- Do not add DNS Write, Cache Purge, or redirect-edit permissions.
- Keep GitHub Pages unpublished with **GitHub Actions** as its source.
- For a manual deployment, run **Deploy Site** from `main`. Enter `DEPLOY_PRODUCTION`.
- To pause deployment and monitoring, set `WORKERS_PRODUCTION_ENABLED=false`.
  The published site remains available.

`wrangler.json` is the local build configuration. The deploy workflow generates
its Worker name and routes from the Actions variables, including the production
`workers.dev` address used for the live file check. `SITE_DOMAIN` also supplies
the canonical origin in the built HTML metadata.

### PR previews

**CI Gate** also runs on drafts. For a ready PR from a repository branch,
**Dev Preview** deploys a private Worker Preview after **CI Gate** passes. New
commits to a ready PR update the same preview. Open the **Private PR Preview**
status details to find the link. **Clean Up PR Preview** removes the preview
when the PR closes or merges. To retry cleanup, run that workflow manually from
`main` with the PR number. Documentation changes skip deployment. For a fork
contribution that needs a preview, review the changes and open a PR from a
repository branch.

In GitHub, create a `dev` environment and allow only the `main` branch. Add
`CLOUDFLARE_ACCOUNT_ID` as an environment variable. Add these environment secrets:

| Name | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Cloudflare account API token with Editor access to the selected Worker only |
| `CF_ACCESS_CLIENT_ID` | Client ID of the Access service token for GitHub preview checks |
| `CF_ACCESS_CLIENT_SECRET` | Client secret of the same Access service token |

In Cloudflare Access, allow Cloudflare account members and add a Service Auth
policy for that token to the existing app for this Worker's preview URLs. Set up
Access before enabling preview URLs. After a pilot PR passes the live and Access
checks, require **Private PR Preview** in the `main` ruleset.

In GitHub Actions policies, allow `pull_request_target` and `workflow_dispatch`
for `.github/workflows/cleanup-preview.yml` and limit the allowed actors to the
repository maintainers and the Renovate app. The workflow uses code from
`main` and verifies that the PR is closed before deleting its preview.

For a custom preview hostname, set `CLOUDFLARE_PREVIEW_DOMAIN` and configure
matching TLS and Access in Cloudflare. The deploy workflow adds the hostname
for preview traffic. Changing domain connections can require `Workers Routes
Write` for the affected zone. The `workers.dev` production address stays
available for the live check.

### Use a fork for a different site

Create the GitHub environments, variables, secrets, and merge rules in the fork.
Set up the Worker, domains, `www` redirect, and preview Access in your Cloudflare
account. Replace the site content in `web/` and `resume/`, and update
[CODEOWNERS](.github/CODEOWNERS) if you use code owner reviews.

## Checks

The CI Gate checks workflows with actionlint and zizmor, scans commit history
with Gitleaks, and runs the site script tests. Site builds also check the files
in a local Workers server. CodeQL scans GitHub Actions and JavaScript/TypeScript
on pull requests, pushes to `main`, and a weekly schedule. Hook configuration
changes warm the shared cache on `main`.

The public monitor checks HTTPS, the PDF, and the `www` redirect daily at
03:17 UTC. It does not change settings. Enable GitHub Actions failure notifications.

For local checks, install Python 3, Go, Node.js LTS, and ShellCheck. Then run:

```sh
python -m pip install -r .github/ci-requirements.txt
pre-commit install --install-hooks
pre-commit run --all-files
git diff --check
```

## Dependency updates

[Renovate](.github/renovate.json) merges dependency PRs, including major
updates, after the release is at least seven days old and both required checks
pass on an up-to-date branch. Merges occur on Renovate runs. Use the
**Dependency Dashboard** issue to check pending updates, including releases
without a verifiable release date.

If you block force pushes on all branches, give the Renovate app a bypass
only on `renovate/**` branches so it can rebase its PRs. Keep the required checks
and force-push protection on `main`.
