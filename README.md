# Mrinmay Dhar's portfolio

[Live site](https://mrinmaydhar.com/) · [Résumé](https://mrinmaydhar.com/resume/)

The [home page](web/index.html) uses plain HTML and [CSS](web/site.css).
GitHub Actions compiles the [LaTeX résumé](resume/main.tex) and deploys
the site to Cloudflare Workers.

## Run locally

Use the [pinned Node.js version](.node-version) and a TeX distribution
with `pdflatex`. From the repository root, run

```sh
npm ci --ignore-scripts
pdflatex -no-shell-escape -halt-on-error -output-directory=resume resume/main.tex
RESUME_PDF_FILENAME=Resume.pdf node .github/scripts/prepare-site.cjs
./node_modules/.bin/wrangler dev
```

Open the URL Wrangler prints.

[Development and checks](docs/development.md) · [Previews and deployment](docs/deployment.md)

## License and credits

The [MIT License](LICENSE) covers the code, documentation and LaTeX template.
It excludes my résumé content, the generated PDFs and all site imagery.

The résumé uses [Jake Gutierrez's template](https://github.com/jakegut/resume),
based on [Sourabh Bajaj's work](https://github.com/sb2nov/resume).
