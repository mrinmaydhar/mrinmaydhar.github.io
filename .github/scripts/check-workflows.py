"""Check the assumptions behind the inline zizmor exceptions in CI."""

from pathlib import Path
import re

import yaml


def require(condition, message):
    if not condition:
        raise SystemExit(f"{path}: {message}")


def check_preview(workflow):
    require(workflow["on"] == {"workflow_run": {"workflows": ["CI Gate"], "types": ["completed"]}},
            "Only a completed CI Gate can start the preview")
    jobs = workflow["jobs"]
    require(set(jobs) == {"prepare", "deploy", "report"} and workflow["permissions"] == {},
            "Review new preview jobs and permissions")
    for name, job in jobs.items():
        require(job.get("environment", {}).get("name") == ("dev" if name == "deploy" else None),
                "Only the deploy job can use dev")
        writes = {key for key, value in job["permissions"].items() if value == "write"}
        require(writes == ({"statuses"} if name == "report" else set()), "Unexpected write access")
        steps = job["steps"]
        require(steps[0]["uses"].startswith("actions/checkout@"), "Check out main first")
        for index, step in enumerate(steps):
            action = step.get("uses", "").split("@")[0]
            options = step.get("with", {})
            require(action in {"", "actions/checkout", "actions/setup-node", "actions/github-script",
                               "actions/download-artifact"}, "Review new privileged actions")
            if action == "actions/checkout":
                require(index == 0 and options.get("ref") == "${{ github.sha }}" and
                        options.get("persist-credentials") == "false" and
                        set(options) <= {"ref", "persist-credentials", "fetch-depth"},
                        "Only check out the trusted main revision")
            if action == "actions/download-artifact":
                require(name == "deploy" and options.get("path") == "${{ runner.temp }}/site-artifact" and
                        options.get("skip-decompress") == "true" and options.get("digest-mismatch") == "error",
                        "Keep the untrusted bundle outside the checkout and verify it before use")
            code = step.get("run", "") + options.get("script", "")
            require("${{" not in code and "GITHUB_ENV" not in code and "GITHUB_PATH" not in code,
                    "Keep event data out of executable code and runner environment files")
    last = jobs["deploy"]["steps"][-1]
    require(last.get("run") == "bash .github/scripts/delete-preview.sh" and
            last.get("if") == "always() && steps.config.outcome == 'success'" and
            "continue-on-error" not in last, "Require preview cleanup even after a failed check")


for path in Path(".github/workflows").glob("*.y*ml"):
    source = path.read_text(encoding="utf-8")
    workflow = yaml.load(source, Loader=yaml.BaseLoader)  # Keep 'on' as a string.
    if path.name == "preview.yml":
        check_preview(workflow)
    jobs = workflow["jobs"]
    if path.name in {"codeql.yml", "deploy.yml"}:
        require(jobs["release"].get("secrets") == {"CLOUDFLARE_API_TOKEN": "${{ secrets.CLOUDFLARE_API_TOKEN }}"},
                "Name only the Cloudflare token when calling Release Site")
    if path.name == "codeql.yml":
        require(set(jobs["release"]["needs"]) == {"build", "analyze"} and
                jobs["release"]["if"] == "github.event_name == 'push' && needs.build.result == 'success' "
                                         "&& needs.analyze.result == 'success'",
                "An automatic release requires a push, successful build and all analyses")
    if path.name == "deploy.yml":
        require(set(workflow["on"]) == {"workflow_dispatch"} and jobs["build"]["needs"] == "authorize",
                "A manual release requires confirmation")
    if path.name == "release.yml":
        require(workflow["on"]["workflow_call"]["secrets"].keys() == {"CLOUDFLARE_API_TOKEN"} and
                jobs["deploy"]["environment"]["name"] == "production" and
                "secrets." not in str(jobs["security"]), "Limit secret use to the production job")
        require(set(workflow["on"]) == {"workflow_call"} and jobs["deploy"]["needs"] == "security" and
                "if" not in jobs["deploy"] and "environment" not in jobs["security"] and
                "continue-on-error" not in jobs["security"], "Check release evidence before using production")
    calls = {job.get("uses") for job in workflow["jobs"].values()}
    for line in source.splitlines():
        if not re.search(r"#\s*zizmor:", line, re.I):
            continue
        if path.name == "preview.yml" and line == "  workflow_run: # zizmor: ignore[dangerous-triggers]":
            continue
        local = re.fullmatch(r"    uses: (\./\.github/workflows/[\w-]+\.yml) "
                             r"# zizmor: ignore\[self-repository\] actionlint cannot parse \$/ yet", line)
        require(local and local[1] in calls, "Unexpected zizmor exception")
