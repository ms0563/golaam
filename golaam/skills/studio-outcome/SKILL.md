---
name: studio-outcome
description: Record what actually performed
---

# /studio-outcome - Record what actually performed

The loop that makes the profile worth having. Without it, studio produces the
same quality on day one and day two hundred; with it, the scene recipes and the
checklist accumulate real evidence from this shop's own results.

This command **writes** evidence. `/studio-setup` and the generation commands
**read** it. Keeping those separate is deliberate: a command that both records
results and rewrites the style guide can quietly drift the whole brand on one
bad week.

The text after the command: a product or image name, optionally the result.

---

## Step 1: Find what is being reported on

If the text after the command names an image or product, use it. Otherwise list the most
recent outputs under `{{STUDIO_DIR}}/work/` and ask which post this is about.

## Step 2: Ask what happened

Keep it short — three questions, not a survey. The user is reporting on a post,
not filling in a form.

1. How did it do compared to your usual? (much better / a bit better / same /
   worse)
2. Anything specific — comments, questions, complaints, saves?
3. Did anyone ask something the image should have answered? (size, colour,
   what's included)

That third question is the most valuable one and the least obvious. A repeated
"what size is this?" is a scale problem in the image, not a caption problem, and
it belongs in the checklist.

## Step 3: Write it down

Append one row to the appropriate table in
`{{STUDIO_DIR}}/brand/02-visual-style.md`:

- **Performed well** → the "What works for this shop" table, with the recipe
  used and what happened.
- **Performed badly** → the "What does not work" table, with *why* as far as it
  can be told.

Rules:

- **One row per post. Never rewrite history.** The value is in the accumulation.
- **Record the result, not a conclusion.** "3 comments asking about size" is
  evidence; "scale is bad" is an interpretation, and interpretations from a
  single post are usually wrong.
- **Do not edit the scene recipes here.** That is Step 5, and only with enough
  evidence.

Write with Edit, then re-read to confirm the row landed. What you print is not
what persists.

## Step 4: Add a checklist row if a real failure emerged

If the feedback names something an image should have avoided — and it recurs, or
is clearly serious — add a row to the "Shop-specific" table in
`{{STUDIO_DIR}}/brand/03-quality-checklist.md`, with how to spot it and how to
fix it.

One complaint is not a pattern. Two is. Do not add a row for a single comment.

## Step 5: Suggest a change, do not make one

When the tables show a genuine pattern — the same recipe winning three times, or
losing three times — say so and propose a specific edit to
`02-visual-style.md`. Then ask.

> `marble-luxe` has come up in your best three posts, and `outdoor-natural` in
> your worst two. Want me to make `marble-luxe` the default recipe and drop the
> other one?

Never silently change the style guide on the strength of results. It is the
user's brand, the sample sizes are tiny, and a shop knows things about its own
audience that five rows in a table do not.

## Step 6: Report

Say what was recorded and where. If a pattern is forming but is not yet strong
enough to act on, say that too — it tells the user the system is watching
without pretending to certainty it does not have.
