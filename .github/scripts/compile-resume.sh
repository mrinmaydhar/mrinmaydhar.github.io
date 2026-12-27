#!/usr/bin/env bash
set -euo pipefail

# Only the source file and a fresh output directory cross the container boundary.
image=ghcr.io/xu-cheng/texlive-alpine@sha256:c06416ebbc69c8e90e07d1f1a6f7a3f9b334e773daa3543ce879ea533317c3a7
source_file="$PWD/resume/main.tex"
test -f "$source_file" && test ! -L "$source_file" || exit 1
output=$(mktemp -d)
trap 'rm -rf -- "$output"' EXIT
epoch=$(git log -1 --format=%ct -- resume/main.tex)

docker run --rm --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --user "$(id -u):$(id -g)" \
  --pids-limit 128 --memory 1g --cpus 2 --tmpfs /tmp:rw,noexec,nosuid,nodev,size=128m \
  --env HOME=/tmp --env "SOURCE_DATE_EPOCH=${epoch:?Missing resume commit date}" \
  --mount "type=bind,src=$source_file,dst=/source/main.tex,readonly" \
  --mount "type=bind,src=$output,dst=/output" --workdir /output \
  "$image" sh -ec '
    for pass in 1 2; do
      pdflatex -no-shell-escape -halt-on-error -interaction=nonstopmode /source/main.tex
    done
  '
test -f "$output/main.pdf" && test ! -L "$output/main.pdf" || exit 1
install -m 0644 "$output/main.pdf" resume/main.pdf
