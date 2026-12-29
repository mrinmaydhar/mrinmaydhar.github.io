# Development

Start with [Run locally](../README.md#run-locally). If you have Docker,
you can replace the `pdflatex` command with `bash .github/scripts/compile-resume.sh`
to use the same TeX Live image as CI. CI reuses the PDF until the résumé
source or compiler script changes, or the cache expires.

## Update the site

Edit [the home page](../web/index.html), [styles](../web/site.css),
[résumé source](../resume/main.tex) or [PDF viewer](../resume/index.html).
Recompile the PDF after a LaTeX change. Rerun the site build and restart
Wrangler to preview your changes.

The build writes only [listed files](../.github/scripts/site-files.cjs) to
`public/`. Edit the root [LICENSE](../LICENSE) to update `/LICENSE`. If an
older build has extra files, move `public/` aside and rebuild.

To test social previews, set `SITE_DOMAIN` to a lowercase hostname without
a scheme, port or path before building. It defaults to `local-build.invalid`.
See the [PDF naming rules](deployment.md#pdf-filename) to change the
download name.

## Run the checks

After a local build, run `RESUME_PDF_FILENAME=Resume.pdf node .github/scripts/verify-build.cjs`
to test the pages, headers and assets in a local Worker.

Use the Python version in [CI Gate](../.github/workflows/checks.yml), Go
and ShellCheck. From the repository root, run

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install --require-hashes --only-binary=:all: -r .github/ci-requirements.txt
pre-commit install --install-hooks
pre-commit run --all-files
python -I .github/scripts/check-workflows.py
pre-commit run gitleaks-history --hook-stage manual --all-files
git diff --check
```

## Open a pull request

Branch from `main` and open a draft PR. Mark it ready to start the
[shared checks](../.pre-commit-config.yaml) and the secret scan.
Dependency review checks new vulnerabilities even in development tools.
CodeQL scans GitHub Actions and JavaScript/TypeScript.

Sign the final commit with the repository owner's key for changes to CI,
deployment policy or tooling. For an outside contribution, review the full
diff before signing. The [policy on main](../.github/scripts/review-pr.cjs)
also accepts GitHub-signed Renovate updates to the listed dependency files
and pins. A change to workflow logic needs the owner's signature.

Before a preview or exemption, the trusted workflow checks every page of
GitHub's dependency comparison again. If a snapshot is incomplete, check
the dependency graph and rerun **CI Gate** after the snapshot arrives.

For site changes, open **Private PR Preview** in the checks to see the
[preview results](deployment.md#private-pull-request-previews). Resolve review
threads and use auto-merge with a merge commit.

The [change check](../.github/scripts/changes.cjs) keeps the build and
preview for unknown files. Only regular, non-executable `README.md` and
Markdown under `docs/` can skip the full CodeQL scan on merge. The
[deployment paths](../.github/workflows/deploy.yml) select production
changes, including edits to `LICENSE`.

[Renovate](../.github/renovate.json) waits seven days before proposing
routine updates. Check the **Dependency Dashboard** for pending versions.
Patch, minor and major updates use GitHub auto-merge.

For a GitHub vulnerability alert, Renovate can open a fix immediately.
Renovate handles the merge on a later run after the seven-day stability
check and the required checks pass. GitHub auto-merge would not wait for
the optional stability check.

If a fix cannot wait, verify the advisory, upstream release and lockfile.
Open a separate owner-signed PR with the smallest safe fix. Record the
reason for early adoption, keep all checks and confirm that the alert
closes. Leave the bot's PR under Renovate's control.
