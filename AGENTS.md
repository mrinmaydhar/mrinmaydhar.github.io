# Repository instructions

For CI, private previews, and release checks, use the
[portfolio-ci skill](.agents/skills/portfolio-ci/SKILL.md).

## Publish changes

- Create a branch and open a pull request to `main`. Do not push to `main`.
- Open agent-created pull requests as drafts by default. Mark them ready for
  review when the work is complete so CI and review can start.
- Leave Renovate pull requests under Renovate's control. Do not change their
  draft state or configured auto-merge behavior.
- Wait for **Pre-merge Quality Gate**, **Private PR Preview**, and CodeQL.
  Resolve review threads before merging.
- Use a merge commit for every pull request. Do not squash or rebase.
- Use GitHub auto-merge with the merge method when it is available and the
  required checks and reviews are in place. Do not bypass a required gate.
- Merging site changes to `main` triggers deployment when production is enabled.
  Check **Deploy Site** and the live site. Check preview cleanup after the
  pull request closes.
- Follow the manual deployment and production settings in the
  [deployment guide](docs/deployment.md). Do not change production activation
  or deployment settings without approval.

## Commits

- Keep the subject under 50 characters. Add a short body that states what changed
  and why. Use ASD-STE100 wording.
- Do not add a Copilot signer, co-author, or mention to commit messages.
- If signing needs a passphrase, prompt the user to enter it in their terminal.
  Do not ask for or collect the passphrase in chat. Later commits may use the
  existing GPG session.
