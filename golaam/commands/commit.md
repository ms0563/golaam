---
description: Commit the changes in this folder, with a message in this project's style
---
Make one git commit of the work in this folder.

1. Look at `git status` and `git diff` (staged and not staged). If there is nothing to commit, say so and stop.
2. Choose what belongs in this commit. Leave out anything that looks like a secret (keys, tokens, `.env` files) or a large generated file, and say what you left out. If it is unclear what belongs together, ask first.
3. Read the last ten commit messages (`git log -n 10 --oneline`) and write the new message in the same style: what changed and why, in a short first line.
4. Stage those files and commit. Never push, never amend an earlier commit, never skip the repository's hooks. If a hook fails, show what it said and stop.
5. Show the new commit's hash and message.

Anything more the user asked for: $ARGUMENTS
