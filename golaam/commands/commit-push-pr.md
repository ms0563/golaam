---
description: Commit, push to a branch, and open a pull request
---
Turn the work in this folder into a pull request.

1. Commit it the careful way: look at `git status` and `git diff`, leave out secrets (keys, tokens, `.env` files) and large generated files, write the message in the style of the recent commits (`git log -n 10 --oneline`), never amend, never skip hooks.
2. If the current branch is the default one (main or master), make a new branch first, with a short name that says what the change is.
3. Fetch, then push the branch to its remote. Never force-push.
4. Open a pull request with `gh pr create`: a clear title, a short summary of what changed and why, and how it was tested. If `gh` is missing or not signed in, say so and show the commands to finish by hand.
5. Show the pull request's link.

Anything more the user asked for: $ARGUMENTS
