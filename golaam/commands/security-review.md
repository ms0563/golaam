---
description: Look through the changes for security problems (changes nothing)
---
Review the changes in this folder for security problems. Do not change any file.

What to review: the changes on this branch compared with the default branch (`git diff` against main or master); if there are none, the changes not yet committed. If the user named something else, review that: $ARGUMENTS

Look for, among others: injection (SQL, shell, code), unsafe handling of user input, missing or weak checks on who may do what, secrets in the code, unsafe file paths, requests to addresses a user controls, unsafe deserialisation, cross-site scripting, weak cryptography, unsafe defaults, and risky new dependencies.

For each finding give: the file and line, what could go wrong (a concrete way it could be abused), how serious it is (high, medium, low), and how to fix it. Report only real problems you can point to in the code, most serious first. If you find none, say so plainly.
