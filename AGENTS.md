# Repository instructions

## Publish changes

- Create a branch and open a pull request to `main`. Do not push to `main`.
- Wait for **Pre-merge Quality Gate** to pass and resolve review threads before merging.
- Merging site changes to `main` triggers deployment when production is enabled.
  Check the **Deploy Site** workflow and the live site. README-only and `docs/`
  changes do not trigger deployment.
- Follow the manual deployment and production settings in `README.md`. Do not
  change production activation or deployment settings without approval.

## Commits

- Keep the subject under 50 characters. Add a short body that states what changed
  and why. Use ASD-STE100 wording.
- Do not add a Copilot signer, co-author, or mention to commit messages.
- If signing needs a passphrase, prompt the user to enter it in their terminal.
  Do not ask for or collect the passphrase in chat. Later commits may use the
  existing GPG session.
