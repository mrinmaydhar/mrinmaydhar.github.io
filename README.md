# Mrinmay Dhar's personal website

A static website with a résumé written in LaTeX. GitHub Actions builds the site
and deploys it to Cloudflare Workers.

[Visit the website](https://mrinmaydhar.com/) · [View the résumé](https://mrinmaydhar.com/resume/)

## Project files

| Location | Purpose |
|---|---|
| [web/](web/) | Home page, icons, web manifest, and response headers |
| [resume/main.tex](resume/main.tex) | Résumé source |
| [resume/index.html](resume/index.html) | PDF viewer |
| [.github/scripts/](.github/scripts/) | Build, deployment, and verification scripts |
| [.github/workflows/](.github/workflows/) | CI, previews, deployment, and monitoring |
| [site-worker.mjs](site-worker.mjs) | Per-response script policy for the home page and résumé viewer |
| [wrangler.json](wrangler.json) | Local Cloudflare Workers configuration |

## Run locally

Use the Node.js version in [.node-version](.node-version) and a LaTeX
distribution that includes `pdflatex` and the
packages used in [main.tex](resume/main.tex). From the repository root, run

```sh
npm ci --ignore-scripts
pdflatex -interaction=nonstopmode -halt-on-error -output-directory=resume resume/main.tex
export RESUME_PDF_FILENAME=Resume.pdf
node .github/scripts/prepare-site.cjs
./node_modules/.bin/wrangler dev
```

Open the local URL that Wrangler prints. The résumé viewer is at `/resume/`.
The build writes files to `public/`. After editing source files, repeat the
build commands and restart the local server. Recompile the résumé if you
changed the LaTeX source.

Only files listed in [site-files.cjs](.github/scripts/site-files.cjs)
enter the build. Keep other files outside `public/`. If an older build has
a different set of files, move that directory aside before rebuilding.

The build uses `local-build.invalid` for canonical metadata unless you set
`SITE_DOMAIN` to a hostname before rendering. Use a hostname without a scheme
or path.

## Make a change

1. Create a branch from `main`.
2. Edit the files in `web/` or `resume/` and preview the result locally.
3. Open a draft pull request to `main`. Mark it ready for review when the
   change is complete.
4. Wait for **Pre-merge Quality Gate**, **Private PR Preview**, and CodeQL
   to pass. Resolve review threads.
5. Merge with a merge commit. Use GitHub auto-merge when the required checks
   and reviews are in place.

For a ready pull request from a repository branch, **Dev Preview** creates a
private preview on a separate Worker after **CI Gate** passes. Open the **Private PR Preview**
status details to find the link. New commits update the preview. **Clean Up PR
Preview** removes it when the pull request closes or merges.

Changes to `README.md` or `docs/` alone skip the site build and deployment.
Site and deployment changes to `main` trigger **Deploy Site** when production
is enabled.

## Build and checks

The build reuses the cached résumé PDF for website and viewer changes.
LaTeX runs when the résumé source or compiler script changes, or when the
cache is missing. CI uses a digest-pinned TeX Live container without network
access or a Docker socket. The viewer uses the `RESUME_PDF_FILENAME` repository variable
for the download name. The default is `Resume.pdf`. Use letters, numbers,
underscores, or hyphens (up to 120 characters) and a lowercase `.pdf`
extension. The name `main.pdf` is reserved regardless of case. The old
`main.pdf` URL remains available.
After changing the variable, manually deploy the site. Monitoring may fail
until deployment finishes.

**CI Gate** checks dependency changes on ready pull requests. It blocks new
known vulnerabilities in all scopes, including development tools such as
Wrangler. It also runs lint and security checks and scans commit history for
secrets. A push that changes the hook setup only warms the shared tool cache.
Changes to scripts and selected workflows also run the site script tests.
Site builds validate the files with a local Workers server. **CodeQL** scans
GitHub Actions and JavaScript/TypeScript on pull requests, pushes to `main`,
and a weekly schedule. The main ruleset requires CodeQL results and blocks
new security alerts at every severity and other alerts at error level.

For local checks, install Python 3, Go, the configured Node.js version,
and ShellCheck. Then run

```sh
python -m pip install -r .github/ci-requirements.txt
pre-commit install --install-hooks
pre-commit run --all-files
git diff --check
```

## Operations

See the [deployment guide](docs/deployment.md) for production settings,
private preview setup, manual deployment, and setup for a fork.

The public monitor checks the home page, viewer and security headers
on the production Worker. It checks the stylesheet, favicon, both PDF
addresses and the `www` redirect on the public domains. Cloudflare can
challenge automated HTML requests on those domains. Check the public
pages in a browser after deployment. The monitor is scheduled daily at
03:17 UTC when production is enabled. Enable GitHub Actions failure
notifications to receive alerts.

[Renovate](.github/renovate.json) waits for releases to be at least seven
days old before proposing updates. It requests GitHub auto-merge for patch,
minor, and major updates. GitHub can merge an up-to-date branch as soon as
the required checks and rules pass. See the **Dependency Dashboard** issue
for pending updates.
