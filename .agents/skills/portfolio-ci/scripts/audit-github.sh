#!/usr/bin/env bash
# Run locally with gh and jq. CI must not receive repository administration access.
set -euo pipefail

check() {
  if ! gh api "repos/{owner}/{repo}$1" | jq -e "$2" > /dev/null; then
    printf 'Check failed or access denied: %s\n' "$1" >&2
    exit 1
  fi
  printf 'PASS %s\n' "${1:-merge settings}"
}

check '' '.default_branch == "main" and .allow_merge_commit and .allow_auto_merge
  and .security_and_analysis.secret_scanning.status == "enabled"
  and .security_and_analysis.secret_scanning_push_protection.status == "enabled"
  and (.allow_squash_merge == false and .allow_rebase_merge == false)'
check /rules/branches/main '
  any(.type == "non_fast_forward") and any(.type == "deletion") and
  any(.type == "pull_request" and .parameters.required_review_thread_resolution) and
  any(.type == "code_scanning" and any(.parameters.code_scanning_tools[];
    .tool == "CodeQL" and .security_alerts_threshold == "all" and
    (.alerts_threshold == "errors" or .alerts_threshold == "warnings" or .alerts_threshold == "all"))) and
  any(.type == "required_status_checks" and .parameters.strict_required_status_checks_policy and
    ([.parameters.required_status_checks[] | select(.integration_id == 15368) | .context] |
      index("Pre-merge Quality Gate") != null and index("Private PR Preview") != null))'
check /actions/permissions '.enabled and .sha_pinning_required and .allowed_actions == "selected"'
check /actions/permissions/selected-actions '.github_owned_allowed and (.verified_allowed == false)
  and .patterns_allowed == []'
check /actions/permissions/workflow '.default_workflow_permissions == "read"
  and (.can_approve_pull_request_reviews == false)'
check /actions/permissions/fork-pr-contributor-approval '.approval_policy == "all_external_contributors"'
check /private-vulnerability-reporting '.enabled'
check /actions/secrets '.total_count == 0'
for env in dev production; do
  check "/environments/$env" '.deployment_branch_policy.custom_branch_policies'
  check "/environments/$env/deployment-branch-policies" '.total_count == 1
    and .branch_policies[0].name == "main" and .branch_policies[0].type == "branch"'
done
check /environments/dev/secrets '.total_count == 3 and ([.secrets[].name] | sort)
  == ["CF_ACCESS_CLIENT_ID","CF_ACCESS_CLIENT_SECRET","CLOUDFLARE_API_TOKEN"]'
check /environments/production/secrets '.total_count == 1 and .secrets[0].name == "CLOUDFLARE_API_TOKEN"'
check /actions/workflows/monitor-site.yml '.state == "active"'
check '/actions/workflows/monitor-site.yml/runs?event=schedule&branch=main&status=success&per_page=1' '
  .workflow_runs[0] | .event == "schedule" and .head_branch == "main" and .conclusion == "success"
    and (.created_at | fromdateiso8601 | . <= now and . >= now - 48 * 3600)'
