import { describe, expect, test } from 'bun:test'
import {
  STUDIO_BRAND_TEMPLATES,
  STUDIO_COMMANDS,
  STUDIO_HELPERS,
} from './studioContent.ts'

/**
 * These cover the wiring, not the imaging: the Python helpers are exercised by
 * running them (they need a provisioned venv and a ~176MB model, which does not
 * belong in a unit run). What is testable here is that the generated content
 * module stays in step with the markdown and helpers it is generated from, and
 * that the invariants a broken regeneration would quietly violate still hold.
 */

describe('studio bundled skill', () => {
  test('every command ships and none collides with job-search', () => {
    // /setup, /apply, /rank and friends already belong to jobSearch. Bundled
    // skills register bare names, so an unprefixed command here would clobber
    // one of those — the reason every studio command carries the prefix.
    for (const name of Object.keys(STUDIO_COMMANDS)) {
      expect(name === 'studio' || name.startsWith('studio-')).toBe(true)
    }
    expect(Object.keys(STUDIO_COMMANDS).sort()).toEqual([
      'studio',
      'studio-caption',
      'studio-clean',
      'studio-compose',
      'studio-generate',
      'studio-inspect',
      'studio-outcome',
      'studio-setup',
      'studio-short',
      'studio-size',
      'studio-video',
    ])
  })

  test('the helpers the prompts shell out to are all embedded', () => {
    // A prompt referencing a helper that was never generated fails at runtime
    // with a confusing "No such file", long after the mistake.
    for (const helper of [
      'clean.py',
      'size.py',
      'setup.py',
      'compose.py',
    ]) {
      expect(STUDIO_HELPERS[helper]).toBeDefined()
      expect(STUDIO_HELPERS[helper]!.length).toBeGreaterThan(500)
    }
  })

  test('the brand profile ships as templates, not as filled-in data', () => {
    // These are seeded once and then owned by the user. Shipping one with real
    // content would put a stranger's shop details into everyone's workspace.
    expect(Object.keys(STUDIO_BRAND_TEMPLATES).sort()).toEqual([
      '01-shop-profile.md',
      '02-visual-style.md',
      '03-quality-checklist.md',
    ])
    expect(STUDIO_BRAND_TEMPLATES['01-shop-profile.md']).toContain('[SHOP_NAME]')
  })

  test('the checklist names specific failures, not "does it look good"', () => {
    // The job-search layout check works because it names the failure it keeps
    // seeing ("orphaned \\cventry — the most common failure"). A generic
    // question gets a generic answer and misses the recurring problem.
    const checklist = STUDIO_BRAND_TEMPLATES['03-quality-checklist.md']!
    for (const code of ['B1', 'B5', 'B7', 'S2', 'S4']) {
      expect(checklist, `checklist needs ${code}`).toContain(`| ${code} |`)
    }
    // Blocking failures must carry a fix, not just a description.
    expect(checklist).toContain('birefnet-general')
  })

  test('composite is preferred over generation for real products', () => {
    // The fidelity rule: a generated version of a product is not the product,
    // and a buyer who receives a mismatch asks for a refund.
    expect(STUDIO_COMMANDS['studio-generate']).toContain('/studio-compose')
    expect(STUDIO_COMMANDS['studio-compose']).toContain('not *this* ring')
  })

  test('paid steps announce their cost before spending', () => {
    // Generation is the one part of studio that costs money. Every command that
    // can trigger it has to check for a provider and say so first.
    for (const name of ['studio-compose', 'studio-generate']) {
      expect(STUDIO_COMMANDS[name], name).toContain('MakePicture')
      expect(STUDIO_COMMANDS[name], name).toContain('action: "list"')
      expect(STUDIO_COMMANDS[name]!.toLowerCase(), name).toContain('cost')
    }
  })

  test('no prompt names a picture service, its key, or a helper that picks one', () => {
    // Which engine makes a picture is decided in one place
    // (services/engines/pictureEngines.ts) and chosen in Studio settings. A
    // service named here is a second copy of that decision, and the last one
    // went stale: it still called Gemini free after Gemini's free tier stopped
    // allowing pictures at all.
    for (const [name, body] of Object.entries(STUDIO_COMMANDS)) {
      expect(body, `${name} must not name a picture service`).not.toMatch(
        /cloudflare|GEMINI_API_KEY|OPENAI_API_KEY|FAL_KEY|generate\.py|--list-providers/i,
      )
    }
  })

  test('prompts carry placeholders, never a hardcoded path', () => {
    // Paths must resolve per user at runtime. A literal C:/Users/... or /home/
    // baked into a prompt would ship one machine's layout to everyone.
    for (const [name, body] of Object.entries(STUDIO_COMMANDS)) {
      expect(body, `${name} must not hardcode a home directory`).not.toMatch(
        /[Cc]:\/Users\/|\/home\/[a-z]/,
      )
    }
    // Every command that shells out must use both placeholders.
    for (const name of ['studio', 'studio-setup', 'studio-clean', 'studio-size']) {
      expect(STUDIO_COMMANDS[name], name).toContain('{{STUDIO_PY}}')
      expect(STUDIO_COMMANDS[name], name).toContain('{{STUDIO_DIR}}')
    }
  })

  test('setup.py is invoked with system python, never the venv it creates', () => {
    // Bootstrap order: {{STUDIO_PY}} points inside the venv, and setup.py is
    // what creates the venv — so calling it through {{STUDIO_PY}} on a first run
    // fails with a missing interpreter. Caught by Opus 5 during the first real
    // /studio-setup run, which worked around it by substituting system python;
    // a weaker model would simply have failed.
    for (const name of ['studio-setup', 'studio']) {
      const body = STUDIO_COMMANDS[name]!
      for (const line of body.split('\n')) {
        if (line.includes('helpers/setup.py')) {
          expect(line, `${name}: setup.py must not run under {{STUDIO_PY}}`).not.toContain(
            '{{STUDIO_PY}}',
          )
        }
      }
    }
  })

  test('every other helper runs under the venv python', () => {
    // The inverse: rembg and Pillow live in the venv, so calling clean/size/
    // compose/generate with system python finds no dependencies.
    for (const [name, body] of Object.entries(STUDIO_COMMANDS)) {
      for (const line of body.split('\n')) {
        if (!/helpers\/(clean|size|compose)\.py/.test(line)) continue
        expect(line, `${name}: this helper needs the venv interpreter`).toContain(
          '{{STUDIO_PY}}',
        )
      }
    }
  })

  test('no prompt names a specific provider or model', () => {
    // Trap #1 in /golaam: ask what a provider CAN DO, never which one it is.
    // These prompts told users to run `/provider anthropic` when the actual
    // requirement is vision — which several providers have and which Anthropic
    // could lose. Naming one also skips the fallback machinery entirely, and
    // sends a user with a working subscription to a provider they may not have.
    for (const [name, body] of Object.entries(STUDIO_COMMANDS)) {
      expect(body, `${name} must not name a provider`).not.toMatch(
        /\/provider\s+(anthropic|nvidia|gemini|groq|openrouter|copilot|codex|local)\b/,
      )
      expect(body, `${name} must not name a model`).not.toMatch(
        /claude-(sonnet|opus|haiku)|gpt-[45]|gemini-[0-9]/,
      )
    }
  })

  test('every command tells the model what to do without vision', () => {
    // The Ollama bridge replaces image blocks with "[image omitted]"
    // (ollama.ts), so on a local model the inspection step silently sees
    // nothing. Each prompt must say so rather than let the model invent a
    // description of an image it never received.
    // Excluded because they never look at an image: size is pure geometry,
    // setup is an interview (it has its own <image-input> guard for the
    // optional case where the user offers photos), and outcome records what the
    // user reports about a post that already happened.
    const noImages = new Set(['studio-size', 'studio-setup', 'studio-outcome'])
    for (const [name, body] of Object.entries(STUDIO_COMMANDS)) {
      if (noImages.has(name)) continue
      expect(body, `${name} needs a vision-check block`).toContain('<vision-check>')
    }
    // setup's optional image path still must not describe what it cannot see.
    expect(STUDIO_COMMANDS['studio-setup']).toContain('<image-input>')
  })

  test('nothing claims to post on the user behalf', () => {
    // The scope decision: Golaam produces files, the user posts them. Publishing
    // means platform OAuth, which breaks constantly and is deliberately absent.
    const all = Object.values(STUDIO_COMMANDS).join('\n').toLowerCase()
    expect(all).toContain('does not post')
  })

  test('size.py keeps the pad-not-crop default', () => {
    // Cropping a product shot to fill a frame cuts the product. The default
    // must stay "pad"; --fit cover is opt-in.
    expect(STUDIO_HELPERS['size.py']).toContain('default="pad"')
  })

  test('compose.py detects a product that leaves its own frame', () => {
    // B5b: a necklace shot hanging on a wall has its chain running out of the
    // photo and no clasp anywhere in it. Cutting that out and centring it lifts
    // the cut edge into open background, where the chain stops dead in mid-air.
    // Nothing was lost, so no segmentation model can fix it — the placement is
    // wrong. Detected automatically because the person compositing has no
    // reason to know their photo has this property.
    const compose = STUDIO_HELPERS['compose.py']!
    expect(compose).toContain('bleeds_top')
    expect(compose).toContain('bleed-top')
    // Must not silently override an explicit choice of anchor.
    expect(compose).toMatch(/args\.anchor in \("center", "upper"\)/)
  })

  test('the bleed is a real distance, not a residual', () => {
    // `ph - int(fh * 0.55)` is exactly zero whenever the product is scaled to
    // 0.55 of the frame — the default — so the cut edge sat flush on row 0 and
    // the branch did nothing. It only appeared to work at --scale 0.72, which
    // is what I happened to test with.
    const compose = STUDIO_HELPERS['compose.py']!
    expect(compose).toContain('bleed = max(12, int(ph * 0.10))')
    // The old expression survives in the comment explaining why it was wrong,
    // so assert on the code line rather than on the file containing the text.
    const bleedLine = compose
      .split('\n')
      .find(l => l.trim().startsWith('y = -min(') || l.trim().startsWith('y = -max('))
    expect(bleedLine).toBeDefined()
    expect(bleedLine).not.toContain('fh * 0.55')
  })

  test('exposure is reproducible across a catalogue', () => {
    // Two sources of per-product drift, both of which reintroduce the colour
    // mismatch one item at a time:
    //   - a probe box sized to the product samples a different patch of a
    //     non-uniform backdrop for every item
    //   - measuring clipping on the placed product makes the backoff loop take
    //     a different number of steps per output size
    // Same necklace on one plate measured 1.42/1.50/1.58 before; 1.496 at every
    // scale after.
    const compose = STUDIO_HELPERS['compose.py']!
    expect(compose).toContain('fw // 4, fh // 4')
    expect(compose).toContain('probe.thumbnail((320, 320)')
  })

  test('exposure corrects in both directions', () => {
    // Clamping the gain at 1.0 meant only dark products were ever corrected, so
    // a catalogue drifted apart asymmetrically — dim shots got matched, bright
    // ones stayed wherever they were.
    expect(STUDIO_HELPERS['compose.py']).toContain('max(0.75,')
  })

  test('tall products cast a shadow along their length', () => {
    // Both contact layers paste at the product's base, so a necklace's 590px of
    // chain had a measured 1.0-unit drop beneath it — no shadow at all — while
    // the pendant had one. That inconsistency is what reads as pasted.
    expect(STUDIO_HELPERS['compose.py']).toContain('drop = max(3, int(ph * 0.012))')
  })

  test('bleed detection scans a band, not one row', () => {
    // Requiring opaque pixels in row 0 exactly meant one pixel of top margin
    // from clean.py flipped detection off and put the cut edge back in mid-air.
    expect(STUDIO_HELPERS['compose.py']).toContain('band = min(6, product.height)')
  })

  test('compose.py backs off exposure rather than clipping highlights', () => {
    // A flat multiply crushed 17% of a gold necklace's pixels to a clipped 255,
    // destroying the metal's specular detail. A slightly dark product is
    // recoverable; blown highlights are not.
    const compose = STUDIO_HELPERS['compose.py']!
    expect(compose).toContain('exposure_gain -= 0.08')
    expect(compose).toContain('hist[252:]')
  })

  test('size.py preserves transparency through a resize', () => {
    // Regression: sample_edge_colour() converts RGBA to RGB, turning the
    // transparent corners of a cut-out into black — so cleaning an image and
    // then resizing it filled the frame with the background that was just
    // removed. is_cutout() has to gate that sampling.
    const size = STUDIO_HELPERS['size.py']!
    expect(size).toContain('def is_cutout')
    expect(size).toMatch(/is_cutout\(im\)\s*else\s*sample_edge_colour/)
  })
})
