---
name: studio-setup
description: Build your shop profile and install the tools
---

# /studio-setup - Build your shop profile and install the tools

Two jobs: provision the local tools, and interview the user to build the shop
profile that every other studio command reads.

The profile is the thing that makes studio worth using over a phone app. A
background remover is a commodity; a system that knows this shop's colours,
voice, claims and audience — and applies them across forty products — is not.

Follow these steps **in order**.

---

## Step 0: Parse input

The text after the command may contain:

- Nothing → full setup: tools, then interview
- `tools` → provision the Python environment only, skip the interview
- `profile` → interview only, skip provisioning
- `show` → print the current profile and stop

---

## Step 1: Provision the local tools

Skip if the text after the command is `profile` or `show`.

```bash
python {{STUDIO_DIR}}/helpers/setup.py --venv {{STUDIO_DIR}}/venv
```

**System `python` here, not `{{STUDIO_PY}}`.** `{{STUDIO_PY}}` points inside the
venv, and on a first run that venv does not exist yet — this script is what
creates it. Every other studio command uses `{{STUDIO_PY}}`, because by then it
does. If `python` is not found, try `python3` and then `py`.

Tell the user this takes a few minutes on a first run, before it starts, so a
long quiet pause does not read as a hang.

Report the JSON in plain words:

- `"ready"` — already provisioned.
- `"provisioned"` — installed.
- `"no-python"` — give the `fix` command verbatim, then say to re-run.
- `"install-failed"` — show the `error`. If it mentions long paths, the fix is to
  set `GOLAAM_CONFIG_DIR` somewhere shorter and retry.

The ~176MB background-removal model is **not** downloaded here — it arrives on
first use of `/studio-clean`. Say so.

## Step 2: Check what the profile already holds

Read these three, if they exist:

- `{{STUDIO_DIR}}/brand/01-shop-profile.md`
- `{{STUDIO_DIR}}/brand/02-visual-style.md`
- `{{STUDIO_DIR}}/brand/03-quality-checklist.md`

If `01-shop-profile.md` still contains `[SHOP_NAME]`, it is unpopulated — go to
Step 3. If it is filled in, print a summary and ask whether to update it or
leave it. **Never silently overwrite a populated profile** — it holds work the
user did, and clobbering it destroys real information.

For `show`, print the summary and stop.

## Step 3: The interview

Ask in small batches — three or four questions at a time, not a wall of forty.
Accept partial answers and move on; an unfilled field is better than a
fabricated one.

**Batch 1 — the shop**
1. What is the shop called?
2. What do you sell? One line.
3. Where do you post? (Instagram, Facebook, WhatsApp, Etsy, Shopify, a shop)
4. Which city and country? Which language do you post in?

**Batch 2 — the buyers**
5. Who actually buys from you — age, and what do they care about most?
6. Do they buy for themselves or as gifts?
7. Typical price range?

**Batch 3 — the look**
8. If you had to describe your feed in three words, what are they?
9. What backgrounds suit your product — plain studio, marble, linen, wood, outdoors?
10. Any colours you always use, or always avoid?
11. Bright and airy, or soft and shadowed?

**Batch 4 — the voice**
12. How do you talk to your customers — friendly, calm, funny, formal?
13. Emoji: none, a few, or plenty?
14. Any phrase or sign-off you always use? Hashtags you always include?

**Batch 5 — the rules** *(this batch prevents real problems, do not skip it)*
15. Is there anything an image must never show?
16. What can you truthfully claim about your products — material, handmade,
    waterproof? And what can you not?

<image-input>
If the user offers existing photos or a link to their page, and you can see
images, read two or three and infer the look — colours, lighting, framing,
props. That is faster and more accurate than asking. Say what you inferred and
let them correct it.

If images come back as `[image omitted]`, say you cannot see them and ask the
questions instead. Never infer a style from an image you did not receive.
</image-input>

## Step 4: Write the profile

Fill in `01-shop-profile.md` and `02-visual-style.md` from the answers.

Rules:

- **Only write what the user told you.** An unanswered field keeps its
  placeholder. A profile full of plausible invented detail is worse than a
  half-empty one, because everything downstream trusts this file.
- For `02-visual-style.md`, adapt the four scene recipes to what they described,
  and delete any that do not suit the shop. A jewellery shop does not need
  `outdoor-natural`; a plant shop does not need `marble-luxe`.
- Leave the "what works / what does not" tables empty. They are for evidence,
  and there is none yet.

Write with Edit or Write, then re-read to confirm it landed. What you print is
not what persists.

## Step 5: Confirm

Print a short summary — shop, what it sells, audience, look, voice, rules — and
ask if anything is wrong. Fix what they correct.

Then say what is now available:

- `/studio` — the whole flow for a set of photos
- `/studio-clean` — background removal
- `/studio-compose` — real product photo into a generated scene *(needs a picture engine)*
- `/studio-generate` — a full generated image *(needs a picture engine)*
- `/studio-inspect` — check images against the quality checklist
- `/studio-size` — platform sizes
- `/studio-caption` — captions and hashtags
- `/studio-outcome` — record what performed, so the profile improves

Then say where the profile lives — `{{STUDIO_DIR}}/brand/`, plain files they can
edit by hand.

## Step 6: A picture engine, if they want the two commands that need one

Do not skip this by saying "generation needs an API key" and stopping. That
sentence tells someone a door is locked without saying where the key is, and it
is the point at which setup otherwise ends with nothing to act on.

Check what is already there: call the `MakePicture` tool with `action: "list"`.
Golaam offers that tool only once an engine is connected, so if you do not have
it, none is connected yet: go straight to "If none is".

If an engine is connected, say which one Studio will use and whether it is
free, and stop — nothing to do. It can be changed any time in Settings › Pictures.

If none is, say plainly:

> Seven of the nine studio commands need no picture engine at all. Only
> `/studio-compose` and `/studio-generate` do, because they make a scene.

Then say what each engine needs, free ones first: the list says it when you
have the tool; without it, Settings › Accounts & models shows every key and where it comes from. Name every
value an engine asks for: some need two, and the second is the one people miss
because nothing else asks for it. A key on its own fails at generation time,
not at setup.

Show them the one place to add it: **Settings › Accounts & models** on the page,
or `/accounts` in the terminal (the same keys). Both save it for them. Golaam offers the picture tool from the next
message on; then run the list to confirm the engine shows as connected.

If they would rather not, that is a complete answer: say `/studio-clean`,
`/studio-size` and `/studio-caption` give them cut-outs on plain backgrounds,
platform sizes and captions with no account anywhere.
