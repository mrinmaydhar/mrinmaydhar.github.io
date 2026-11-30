# Personal website

[Website](https://mrinmaydhar.com/) | [Resume](https://mrinmaydhar.com/resume/)

## Files

- [web/](web/): website files.
- [resume/](resume/): LaTeX source and PDF viewer.
- [.github/workflows/](.github/workflows/): CI, deployment, and monitoring.
- [.github/scripts/](.github/scripts/): site checks and tests.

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
filename (default: `Mrinmay_Dhar_Resume.pdf`). Use letters, numbers, underscores,
or hyphens and a lowercase `.pdf` extension; do not use `main.pdf`. The old
`main.pdf` URL remains available. After changing the variable, manually deploy
the site; monitoring may fail until the deployment finishes.

## Deployment

Use the `production` environment. Allow only the `main` branch.

| Location | Setting | Value |
|---|---|---|
| Repository variable | `SITE_DOMAIN` | `mrinmaydhar.com` |
| Repository variable | `WORKERS_PRODUCTION_ENABLED` | `true` |
| Environment variable | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |
| Environment secret | `CLOUDFLARE_API_TOKEN` | Workers Admin for this account; Zone Read for this domain |

- Keep the Workers **Free** plan.
- Keep **Full (strict)** SSL mode.
- Keep both custom domains and the `www` redirect to `mrinmaydhar.com`.
- Do not add DNS Write, Cache Purge, or redirect-edit permissions.
- Keep GitHub Pages unpublished with **GitHub Actions** as its source.
- For a manual deployment, run **Deploy Site** from `main`. Enter `DEPLOY_PRODUCTION`.
- To pause deployment and monitoring, set `WORKERS_PRODUCTION_ENABLED=false`.
  The published site remains available.

## Checks

CI checks workflows, secrets, and scripts. Site builds also check the files in a
local Workers server. Hook configuration changes warm the shared cache on `main`.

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

[Renovate](.github/renovate.json) merges minor and patch updates after the
seven-day release delay, successful CI, and branch checks. Merges occur on
Renovate runs, not immediately. Review major and digest-only updates manually.
Use the **Dependency Dashboard** issue to check pending updates.
