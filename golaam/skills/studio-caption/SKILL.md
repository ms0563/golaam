---
name: studio-caption
description: Write captions, descriptions and hashtags
---

# /studio-caption - Write captions, descriptions and hashtags

The text after the command may name a product, an image, a platform, or nothing.

This command needs no setup and no Python — it is the model writing. It works on
any provider.

---

## Step 1: Learn the product

Do not invent facts about something you are selling on someone's behalf. A
caption that claims "sterling silver" or "waterproof" about a product that is
neither is a real problem for the seller, not a stylistic slip.

Get the details from the user, or from an image you can actually see. Ask for
whatever is missing and matters: what it is, material, size, colours, price,
what makes it different, who it is for.

<vision-check>
If they gave you an image, read it. If it comes back as `[image omitted]`, say:

> I can't see the photo with your current model — tell me about the product and
> I'll write from that, or switch to a vision model to have me work from the
> image.

Never describe a product from an image you could not see.
</vision-check>

## Step 2: Load the shop's voice

Read `{{STUDIO_DIR}}/brand/01-shop-profile.md` — the Voice section, the audience,
and the claims rules.

If it is unpopulated, say `/studio-setup` builds it in a couple of minutes and
that captions will be generic without it. Offer to continue anyway; do not
insist.

Two parts of the profile are binding, not advisory:

- **Claims you can make / must not make.** A caption saying "925 silver" or
  "waterproof" about a product where that is not established is the shop's
  problem, not a phrasing choice. Only claim what the profile lists.
- **Words you never use.** If the shop says it does not talk that way, it does
  not, however well the phrase reads.

## Step 3: Write for the platform

Platforms are not interchangeable:

| Platform | What works |
|---|---|
| **Instagram** | A hook in the first line — the rest is hidden behind "more". Warm, personal. 3–8 hashtags at the end. Emoji sparingly. |
| **Facebook** | Longer is fine. Conversational, often a question to prompt comments. Hashtags matter little. |
| **TikTok** | Very short. Spoken, not written. Trend-aware. Hashtags carry real discovery weight. |
| **Etsy / Shopify** | Not a caption — a description. Materials, dimensions, care, shipping. Searchable words over clever ones. |
| **WhatsApp status** | One or two lines. Direct. Often price-first, since the audience already knows the shop. |

Give **three variations**, not one. They differ in angle, not wording:
a practical one, a story or feeling one, and a direct-offer one. Let the user
pick — they know their audience better than you do.

## Step 4: Hashtags

Mix breadth: a few large tags for reach, several mid-size for relevance, and
one or two specific to the shop or niche. Thirty generic tags is spam and
performs worse than eight considered ones.

Never invent a branded hashtag as if it already exists — suggest it as new.

## Step 5: Offer to save

Ask whether to write the captions to a file next to the images, so they can copy
from it while posting. Only write when they say yes, and only where they say.

---

Golaam writes the words. It does not post them.
