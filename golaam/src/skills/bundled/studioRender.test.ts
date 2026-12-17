import { describe, expect, test } from 'bun:test'
import { STUDIO_COMMANDS, STUDIO_HELPERS } from './studioContent.ts'

/**
 * Covers render.py's contract — the invariants that make a render survivable —
 * by reading the seeded source rather than executing it. Running it for real
 * needs ffmpeg and takes minutes, which does not belong in a unit run; these
 * assert the properties whose loss would be silent and expensive.
 *
 * Hermetic by construction: no network, no ambient credential, no dependence on
 * whether this machine has ffmpeg, a venv, or a provisioned workspace.
 */

const render = STUDIO_HELPERS['render.py'] ?? ''
const probe = STUDIO_HELPERS['video_setup.py'] ?? ''
const narrate = STUDIO_HELPERS['narrate.py'] ?? ''
const build = STUDIO_HELPERS['build_video.py'] ?? ''

describe('studio render helper', () => {
  test('is embedded in the generated content module', () => {
    // Seeded at invocation from this string, not read from the source tree —
    // which will not exist next to dist/golaam.js.
    expect(render.length).toBeGreaterThan(0)
    expect(render).toContain('def main()')
  })

  test('spawns detached on both platform families', () => {
    // The whole point of the job directory. web-ui/server.js kills the worker
    // on Stop and on any provider/model/permission-mode change; the terminal
    // ends its process group on exit. A render that is a child of either dies
    // with it, so both detach paths must be present.
    expect(render).toContain('DETACHED_PROCESS')
    expect(render).toContain('CREATE_NEW_PROCESS_GROUP')
    expect(render).toContain('start_new_session')
  })

  test('never reports a part-written file as output', () => {
    // ffmpeg writes the container as it encodes, so a stopped or crashed job
    // leaves megabytes of MP4 with no moov atom — measured: ffprobe reports
    // "moov atom not found". Handing that to a caller as `output` invites
    // presenting a broken video as finished work.
    expect(render).toContain('if status == DONE and output.exists()')
    expect(render).toContain('partial_bytes')
  })

  test('a crashed renderer fails rather than passing off partial output', () => {
    // Liveness is why `pid` is written at all: without it a killed render
    // leaves "running" on disk forever, and a reader cannot tell a slow job
    // from a dead one.
    expect(render).toContain('def pid_alive')
    expect(render).toContain('progress=end')
  })

  test('`progress=end` alone is not success', () => {
    // Measured, and it had been wrong since the job directory was written:
    // ffmpeg writes `progress=end` when it stops for ANY reason, and creates
    // an empty output.mp4 before it discovers the encoder is unusable. A job
    // asking for h264_nvenc on a machine without it produced progress=end
    // plus a 0-byte output.mp4 — and state() called that "done", reporting a
    // failed render as a finished video.
    //
    // `frame=` comes from the encoder rather than the shutdown path, so it is
    // the honest signal that something was actually written.
    expect(render).toContain('def _frames_written')
    expect(render).toContain('_frames_written(progress) > 0')
  })

  test('a dead hardware encoder falls back to libx264 instead of losing the render', () => {
    // video_setup.py probes encoders at SETUP time, but a GPU that answered a
    // two-frame probe can still fail minutes into a real encode — driver
    // reset, another process taking the session, thermal limits.
    // MoneyPrinterTurbo does the same (video.py: run_concat retries on
    // _DEFAULT_VIDEO_CODEC, then _disable_runtime_video_codec).
    expect(render).toContain('def _retry_on_cpu')
    expect(render).toContain('CPU_ENCODER = "libx264"')

    // Once only. cmd_state is polled every couple of seconds by both the CLI
    // and the web UI, so without a durable marker a doomed job would be
    // restarted forever.
    expect(render).toContain("(job / \"retried\").exists()")

    // NVENC spellings are fatal to libx264, so the flag and its value both go.
    expect(render).toContain('"-rc:v"')
    expect(render).toContain('"-cq"')

    // And the substitution is reported: the render finishes slower than the
    // estimate implied, and the user watching the bar should know why.
    expect(render).toContain('result["retried"]')
  })

  test('liveness works on Windows, which has no kill(0)', () => {
    // This repo grew on one Windows machine and everything reading ambient
    // state was shaped by it; os.kill(pid, 0) is exactly the POSIX-ism that
    // would pass review and fail there.
    expect(render).toContain('tasklist')
    expect(render).toContain('os.kill(pid, 0)')
  })

  test('status is written atomically', () => {
    // Both surfaces poll this folder while the renderer writes it. A reader
    // that catches a half-written status file sees neither the old value nor
    // the new one.
    expect(render).toContain('os.replace')
  })

  test('progress comes from -progress, not scraped stderr', () => {
    // ffmpeg's stderr is human-formatted and changes between builds; -progress
    // emits stable key=value lines. Scraping the former is how a progress bar
    // silently stops working after an ffmpeg upgrade.
    expect(render).toContain('-progress')
    expect(render).toContain('out_time_ms=')
  })

  test('the renderer cannot block on a prompt nobody can answer', () => {
    // Detached means no console. ffmpeg asks before overwriting; with stdin
    // open and no reader that is an invisible hang, not an error.
    expect(render).toContain('stdin=subprocess.DEVNULL')
  })
})

describe('studio video capability probe', () => {
  test('is embedded in the generated content module', () => {
    expect(probe.length).toBeGreaterThan(0)
    expect(probe).toContain('def main()')
  })

  test('exercises every encoder instead of trusting the list', () => {
    // The finding this whole helper exists for. Measured on the development
    // machine: ffmpeg LISTED h264_nvenc, h264_amf and h264_qsv; nvenc failed
    // (driver API 12.1 against the encoder's required 13.1), amf failed
    // (amfrt64.dll would not load), and only qsv ran. A probe that reads
    // `ffmpeg -encoders` and stops there picks an encoder that dies at the
    // encode step, minutes into a render.
    expect(probe).toContain('def encoder_works')
    // The exercise is a real two-frame encode discarded to the null muxer.
    expect(probe).toContain('"-frames:v", "2"')
    expect(probe).toContain('"-f", "null"')
  })

  test('recommends by measurement, never by hardware-sounding name', () => {
    // Also measured: libx264 encoded the benchmark in 2.03s against
    // h264_qsv's 3.7s, because a short vertical clip is dominated by the
    // zoompan filter rather than by encoding. "Prefer the GPU when present"
    // would have chosen the slower path on that machine.
    expect(probe).toContain('min(timed, key=lambda e: e["seconds"])')
  })

  test('reports why a listed encoder was rejected', () => {
    // "Your NVIDIA driver is too old for NVENC" is actionable; an option
    // silently missing from a list is not.
    expect(probe).toContain('rejected')
    expect(probe).toContain('"reason"')
  })

  test('names a per-platform ffmpeg install command', () => {
    // ffmpeg is a system binary, not a pip package, and a wrong command reads
    // as a broken feature. Same shape as setup.py's no-python fix line.
    expect(probe).toContain('brew install ffmpeg')
    expect(probe).toContain('winget install')
    expect(probe).toContain('apt install ffmpeg')
  })

  test('adds edge-tts and nothing heavier', () => {
    // Measured: edge-tts costs 5MB against moviepy's ~140MB, which is a
    // bundled second ffmpeg (84MB) plus numpy (55MB) wrapping a binary this
    // probe has already located. The studio venv already sits at 477MB.
    // Assert the dependency LIST, not the file text: the comment above it
    // names moviepy to explain the choice, so a bare `not.toContain` could
    // never pass.
    const packages = probe.match(/^PACKAGES = \[(.*)\]$/m)?.[1] ?? ''
    expect(packages).toBe('"edge-tts"')
  })

  test('probes ffmpeg by running it, not by finding a file', () => {
    // A PATH entry may be a stub, a wrapper or a broken symlink — the same
    // reasoning that makes setup.py probe interpreters rather than trust
    // `python3` (a Microsoft Store stub on Windows).
    expect(probe).toContain('-version')
    expect(probe).toContain('shutil.which')
  })
})

describe('studio narration helper', () => {
  test('is embedded and asks for word-level timings explicitly', () => {
    // edge-tts 7.x defaults to SentenceBoundary. Measured: without this the
    // same script yields 2 cues instead of 18, so a caption sits on screen for
    // five seconds. Nothing errors — it just reads as bad subtitling.
    expect(narrate.length).toBeGreaterThan(0)
    expect(narrate).toContain('boundary="WordBoundary"')
  })

  test('recovers sentence ends by aligning source text to cues', () => {
    // Two compounding facts. Word cues carry no punctuation, so sentence ends
    // must come from the source; and the two sequences are NOT parallel —
    // measured, "handmade — gold" gives 32 source tokens against 31 cues,
    // because the em-dash is written but not spoken. Indexing one by the
    // other shifted every later break and produced captions that ran past the
    // full stop ("...wearing it We finish...").
    expect(narrate).toContain('def sentence_end_flags')
    expect(narrate).toContain('re.sub(r"[^0-9a-z]", "", token.lower())')
  })

  test('writes ASS with a real PlayRes, not SRT force_style', () => {
    // libass renders against a 384x288 canvas by default and scales up, so
    // FontSize/MarginV in force_style are not pixels. Measured: FontSize=17,
    // MarginV=210 placed captions mid-frame, on top of the product.
    expect(narrate).toContain('PlayResX:')
    expect(narrate).toContain('PlayResY:')
  })

  test('defaults to a current-generation voice', () => {
    // The first-generation voices (en-US-AriaNeural above all) are why free
    // TTS sounds cheap. The Multilingual set is audibly better at no cost.
    expect(narrate).toContain('DEFAULT_VOICE = "en-US-AndrewMultilingualNeural"')
  })

  test('never leaves a single word alone on a caption line', () => {
    expect(narrate).toContain('def pack')
    expect(narrate).toContain('len(lines[-1]) == 1')
  })
})

describe('studio video builder', () => {
  test('gives zoompan exactly one input frame', () => {
    // `d` is output frames PER INPUT FRAME, not clip length. Measured: a
    // 30-frame looped still with d=30 produced 900 output frames, so a 10.7s
    // narration rendered 12.4s of video and the second and third photos never
    // appeared at all. trim=end_frame=1 is what makes `d` mean the clip.
    expect(build).toContain('trim=end_frame=1')
    expect(build).not.toContain('"-loop", "1"')
  })

  test('upscales before zooming', () => {
    // zoompan samples its input once per output frame, so zooming a
    // frame-sized image steps visibly as the crop window lands between pixels.
    expect(build).toContain('scale={width * 2}:-1')
  })

  test('times the images to the narration, never the reverse', () => {
    // Now carries the transition compensation too; the invariant is that
    // the NARRATION is the numerator, never a per-image constant.
    expect(build).toContain('/ len(images)')
    expect(build).toContain('duration + joins * tsec')
    expect(build).toContain('-shortest')
  })

  test('escapes the subtitle path for the filter parser', () => {
    // ffmpeg's filter graph treats ':' and '\' as syntax, so an un-escaped
    // Windows path (C:\Users\...) breaks the whole graph.
    expect(build).toContain(String.raw`replace("\\", "/").replace(":", "\\:")`)
  })

  test('only passes x264 knobs to x264', () => {
    // Hardware encoders reject or silently ignore -crf/-preset.
    expect(build).toContain('if args.encoder == "libx264"')
  })
})

describe('studio video — browser playability', () => {
  test('converts JPEG full-range to broadcast range', () => {
    // Decoding a JPEG yields yuvj420p (full range), and that range survives
    // BOTH `format=yuv420p` in the graph and `-pix_fmt yuv420p` on the output
    // — measured, ffprobe still reported yuvj420p. Every browser <video>
    // refuses it while desktop players open it happily, so the failure only
    // appears in the web UI. out_range=tv on the scale actually converts.
    expect(build).toContain('out_range=tv')
  })

  test('moves the index to the front of the file', () => {
    // ffmpeg writes moov (the index) after the media, because sizes are not
    // known until encoding ends. Desktop players seek to the end and read it;
    // a browser streaming over HTTP does not. Measured on a working render:
    // ftyp, free, mdat (620KB), THEN moov.
    expect(build).toContain('+faststart')
  })

  test('registers each job so both surfaces can find it', () => {
    // Renders land beside the user's photos, anywhere on disk. The index is
    // how the web UI finds them at all, and doubles as its allow-list.
    expect(build).toContain('def register_job')
    expect(build).toContain('renders.index')
  })

  test('a failed registration does not fail the render', () => {
    // The terminal path does not need the index; only the browser does. A
    // read-only config home must not stop a video being made.
    expect(build).toContain('except OSError:')
  })
})

const footage = STUDIO_HELPERS['footage.py'] ?? ''
const reel = STUDIO_HELPERS['build_reel.py'] ?? ''

describe('studio footage sourcing', () => {
  test('declares sources as an ordered list, not a comparison chain', () => {
    // Architecture from reach/helpers/channels.py, and the same principle as
    // the provider capability table: express capability as DATA. Stock APIs
    // decay the way reader services do, so the fix for a dead route should be
    // reordering a list. MoneyPrinterTurbo writes this as
    // `if source == "pixabay": ... elif "coverr":`, which has to be edited in
    // several places to add a source.
    expect(footage).toContain('SOURCES: list[Source] = [')
    expect(footage).not.toContain('elif source ==')
  })

  test("the user's own media is tried first", () => {
    // A seller with their own workshop footage should never be handed a
    // stranger's clip of someone else's.
    const first = footage.match(/SOURCES: list\[Source\] = \[\s*Source\(\s*name="(\w+)"/)
    expect(first?.[1]).toBe('local')
  })

  test('separates "never configured" from "configured and failed"', () => {
    // Two different problems with two different fixes: one is setup, the other
    // is a broken key. The old .env warning conflated them and accused a
    // perfectly good file of not existing.
    expect(footage).toContain('skipped.append')
    expect(footage).toContain('tried.append')
  })

  test('carries the attribution each licence asks for', () => {
    // Pexels asks for the videographer by name. Dropping it is not a small
    // thing when the user is about to post publicly.
    expect(footage).toContain('attribution')
    expect(footage).toContain('"credit"')
  })

  test('a failed download leaves no part-written file', () => {
    // A truncated clip would be treated as real by the next step and fail deep
    // inside ffmpeg, far from the cause.
    expect(footage).toContain('out.unlink(missing_ok=True)')
  })
})

describe('studio reel builder', () => {
  test('normalises every clip before concat', () => {
    // concat REQUIRES agreement on framerate, pixel format and sample aspect
    // ratio. Mismatched inputs do not error — they stutter, or play the first
    // clip and stop. Verified against 1920x1080@25, 720x1280@30 and 640x480@24
    // joined into one 1080x1920@30 file.
    expect(reel).toContain('fps={FPS},format=yuv420p,setsar=1')
  })

  test('fills the frame by cropping, never letterboxing', () => {
    expect(reel).toContain('force_original_aspect_ratio=increase')
    expect(reel).toContain('crop={width}:{height}')
  })

  test('resets timestamps on every clip', () => {
    // Without setpts the concatenated output carries each source's original
    // timestamps and seeking breaks.
    expect(reel).toContain('setpts=PTS-STARTPTS')
  })

  test('cannot stretch a clip past its own length', () => {
    // A clip has the length it has. Short clips leave the narration uncovered,
    // and the remainder goes to clips with headroom rather than freezing.
    expect(reel).toContain('min(max_clip, available - start)')
    expect(reel).toContain('covered < total')
  })

  test('stays browser-playable, like the stills path', () => {
    expect(reel).toContain('out_range=tv')
    expect(reel).toContain('+faststart')
  })
})

const music = STUDIO_HELPERS['music.py'] ?? ''

describe('studio background music', () => {
  test('ducks the bed under the voice instead of a fixed level', () => {
    // The quality gap MPT had, closed properly. They multiply the music by a
    // fixed 0.2 and composite; a fixed level cannot suit both halves of a
    // track, so quiet passages vanish and loud ones fight the narration.
    // sidechaincompress makes the VOICE drive the music's gain.
    // Measured on an isolated bed: fixed sits flat (1.0x movement) while the
    // ducked bed swings 4.3x — 0.004 under speech, 0.015 in the gaps.
    expect(music).toContain('sidechaincompress')
    expect(music).toContain('asplit=2[vmain][vkey]')
  })

  test('normalises loudness before setting the level', () => {
    // Tracks arrive at wildly different mastered levels, so one file at 0.18
    // is background and another at 0.18 is a nightclub.
    expect(music).toContain('loudnorm=I=')
  })

  test('fades out rather than stopping dead', () => {
    // 3 seconds, the same as MPT — they had this right.
    expect(music).toContain('afade=t=out')
  })

  test('loops a short track to cover the video', () => {
    expect(music).toContain('aloop=loop=-1')
  })

  test('ships no audio, and says where to put some', () => {
    // MPT bundles 56MB of tracks. Music taste is personal and a repo is a bad
    // place to keep audio, so this reads a user library and names free
    // sources when it is empty.
    expect(music).toContain('freepd.com')
    // Assert no bundled TRACK, not the absence of the string: .mp3 appears
    // legitimately in AUDIO_SUFFIXES, which is what reads the user library.
    expect(music).toContain('AUDIO_SUFFIXES')
    expect(music).toContain('music_dir()')
  })
})

describe('studio transitions', () => {
  test('cross-fades between shots, not within them', () => {
    // MPT applies fadein_transition to each clip independently, so the frames
    // never coexist and a join reads as a blink through black. xfade overlaps
    // the two streams — verified visually: mid-transition frames show both
    // shots at once.
    expect(build).toContain('xfade=transition=')
    expect(reel).toContain('xfade=transition=')
  })

  test('compensates for the runtime each join swallows', () => {
    // xfade CONSUMES its duration of overlap, so an N-shot video finishes
    // (N-1) x duration early and freezes on the last frame under the
    // remaining narration. Verified: 3 shots + 0.6s fades still lands on
    // 18.552s, exactly the narration.
    expect(build).toContain('joins * tsec')
    // The reel iterates to a FIXED POINT, because a longer budget produces
    // more segments and more segments means more joins. Measured: 24.0s of
    // narration planned 6 segments so it budgeted 5 joins, the larger budget
    // planned 7 segments with 6 joins, and the video finished 0.6s early —
    // cutting the last word of the narration in half.
    expect(reel).toContain('duration + joins * tsec')
    expect(reel).toContain('if len(candidate) == len(plan)')
  })

  test('offsets are measured on the output timeline', () => {
    // The output is shorter than the sum of its inputs, so an offset derived
    // from the clip index drifts — measured, the first join landed at 11.968s
    // instead of 5.984s.
    expect(build).toContain('elapsed - transition_seconds')
    expect(reel).toContain('elapsed - transition_seconds')
  })
})

describe('studio reel — segmentation', () => {
  test('slices each source into short segments', () => {
    // The mechanism an earlier version missed entirely, and the single biggest
    // reason a reel reads as a reel rather than a slideshow. MoneyPrinterTurbo
    // cuts every download into max_clip_duration chunks (video.py:590), so one
    // 20s clip yields four or five shots. Playing each download once, whole,
    // put 4.6 seconds on every shot of a 27s reel — measured, and it drags.
    expect(reel).toContain('min(max_clip, available - start)')
    expect(reel).toContain('MAX_CLIP_SECONDS')
  })

  test('interleaves segments across sources', () => {
    // Round-robin, not source order: two consecutive segments from the same
    // footage read as a jump cut within one scene, which is worse than not
    // cutting at all.
    // Least-used wins, and never the source that just played. A fixed
    // rotation was not enough: sources have different segment counts, so
    // three 5s clips give one segment each while an 11s clip gives three,
    // and the rotation left the long one playing 04 -> 04 -> 04.
    expect(reel).toContain('used[i] < len(segs)')
    expect(reel).toContain('i != last_index')
  })

  test('trims the last segment to the narration', () => {
    // Segments accumulate only until the audio is covered. Without the trim
    // the video overruns and the tail plays with no voice on it.
    expect(reel).toContain('length = total - covered')
  })

  test('never emits a flash frame', () => {
    // A sub-second tail is not a shot. Extend the previous segment instead of
    // cutting to something the eye cannot register.
    expect(reel).toContain('MIN_CLIP_SECONDS')
    expect(reel).toContain('prev_len + length')
  })

  test('the segment carries its own start offset', () => {
    // Several plan entries share one source path; each trims a different
    // range out of it, so the filter needs start AND duration.
    expect(reel).toContain('trim=start={start:.3f}:duration={seconds:.3f}')
  })
})

describe('studio footage — de-duplication and sources', () => {
  test('remembers clips already used in a batch', () => {
    // Each beat of a script is a separate search, so nothing in one call knows
    // what another took — and stock libraries return the same popular clip for
    // related queries. Measured: "smartphone battery closeup" and "phone
    // screen battery percentage" both returned Pexels 19162466, which would
    // have played the identical shot twice in one reel.
    expect(footage).toContain('def load_seen')
    expect(footage).toContain('def remember')
    expect(footage).toContain('.footage-seen')
  })

  test('over-fetches so de-duplication cannot empty the result', () => {
    // Asking for 1 and discarding it as already-seen would report "no results"
    // on a source that had plenty left.
    expect(footage).toContain('limit * 3 if seen else limit')
  })

  test('says when a duplicate was skipped', () => {
    // It explains why a narrow topic starts returning weaker clips as the
    // batch fills up — otherwise that reads as the search getting worse.
    expect(footage).toContain('skipped_duplicates')
  })

  test('a failed write never fails the search', () => {
    // De-duplication is a nicety. A read-only batch folder must not stop
    // someone making a video.
    expect(footage).toContain('pass  # de-duplication is a nicety')
  })

  test('carries three stock sources, still as an ordered list', () => {
    // Adding Coverr is one Source entry plus one searcher — no dispatch to
    // edit, which is the whole point of the ordered-list shape.
    expect(footage).toContain('name="coverr"')
    expect(footage).toContain('def search_coverr')
    expect(footage).toContain('"coverr": search_coverr')
  })

  test('coverr asks for direct mp4 links in the search itself', () => {
    // Without urls=true the response carries only ids, and each clip needs a
    // second request to resolve a download URL.
    expect(footage).toContain('"urls": "true"')
    expect(footage).toContain('Bearer')
  })
})

describe('studio reel — the second pass rotates', () => {
  test('the opening shot does not return as soon as sources run out', () => {
    // Measured on a real user-driven run: six clips over 26s needs seven
    // shots, and a plain restart made shot 7 the drone clip that OPENED the
    // video, four seconds from the end. It is a different segment, but the eye
    // reads it as the video repeating itself. Rotating the start of each pass
    // spreads reprises instead of stacking them at the front.
    expect(reel).toContain('key=lambda i: (used[i], i)')
  })
})

describe('studio reel — covering the narration', () => {
  test('cycles segments when the footage runs out', () => {
    // MoneyPrinterTurbo's answer (video.py, itertools.cycle(base_clips)), and
    // better than the two this file tried first. Extending the last segment
    // asked a clip for footage past its own end — measured, a tail starting at
    // 8.0s of an 11.157s file stretched to 3.985s when 3.157s remained, and
    // ffmpeg quietly produced 23.13s of a 24.0s video. Spreading the shortfall
    // over clips with headroom then ran out of headroom too: four clips
    // totalling 26.2s cannot fill 27.0s however the time is divided.
    expect(reel).toContain('source_index % len(plan)')
  })

  test('overshoots the audio by a small margin', () => {
    // Also theirs (_VIDEO_DURATION_SAFETY_MARGIN = 0.1). Landing exactly on the
    // audio lets frame-rate rounding finish a frame short, which is the
    // difference between a clean last word and a clipped one.
    expect(reel).toContain('duration + 0.1')
  })
})

describe('studio reel — unusable material', () => {
  test('existing on disk is not the same as usable', () => {
    // Stock footage arrives over the network from three different APIs, so a
    // truncated download is ordinary. ffprobe still reads a container header
    // out of one — `format=duration` answers for a file with no decodable
    // frames — so the check has to ask the STREAM for its dimensions.
    expect(reel).toContain('def probe_stream')
    expect(reel).toContain('-select_streams')
    expect(reel).toContain('stream=width,height')
  })

  test('bad material costs a shot, not the video', () => {
    // MoneyPrinterTurbo's behaviour (video.py: `skip unreadable local
    // material`, and the resolution warning under it). Losing one clip of six
    // to a dropped connection should not lose the render — but every skip is
    // reported, because a reel that is mysteriously short is worse than one
    // that says why.
    expect(reel).toContain('def usable_clips')
    expect(reel).toContain('"reason": "unreadable"')
    expect(reel).toContain('"reason": "low-resolution"')
    expect(reel).toContain('result["skipped"] = skipped')
  })

  test('the resolution floor has tolerance', () => {
    // 480 nominal, but encoders and messaging apps round down and rejecting
    // WhatsApp's 478x850 would be wrong. Theirs carries the same tolerance for
    // the same reason (_MIN_DIMENSION_TOLERANCE).
    expect(reel).toContain('MIN_DIMENSION = 480')
    expect(reel).toContain('DIMENSION_TOLERANCE')
  })
})

describe('studio audio — the voice must not set the output format', () => {
  test('both branches are normalised before they meet', () => {
    // Measured: edge-tts returns 24000 Hz MONO and music is 44100 Hz stereo.
    // Left to ffmpeg, the mix settled on the voice's format and the finished
    // file came out 24000 Hz mono — throwing away everything above 12 kHz,
    // which is the air and cymbal content that makes a bed sound produced
    // rather than muffled. Verified after the fix: 44100 Hz, 2 channels.
    //
    // Upsampling 24k speech costs nothing audible; downsampling 44.1k music
    // is a permanent loss. So the voice moves to meet the music.
    expect(music).toContain('AUDIO_RATE = 44100')
    expect(music).toContain('channel_layouts=stereo')
    expect(music).toContain('[vin]')
  })

  test('loudnorm does not undo the normalisation', () => {
    // loudnorm resamples to 192 kHz internally and emits its own layout, so
    // the aformat after it is not redundant — without it the bed reaches the
    // compressor in a different format from the key it is compared against.
    // Capture the whole bed chain, which begins at the music input label.
    const bed = music.match(/\[\{music_label\}\][\s\S]*?\[bed\]/)?.[0] ?? ''
    expect(bed).toContain('loudnorm')
    // aformat on both sides of it: once to enter at a known format, once to
    // leave at one.
    expect(bed.indexOf('aformat')).toBeLessThan(bed.indexOf('loudnorm'))
    expect(bed.lastIndexOf('aformat')).toBeGreaterThan(bed.indexOf('loudnorm'))
  })
})

describe('studio settings — the panel binds, it does not persuade', () => {
  const prefs = STUDIO_HELPERS['prefs.py'] ?? ''

  test('settings reach the helpers as a file, not as prompt text', () => {
    // Research settings can go straight into the run because that path is JS
    // calling JS. Studio is not that shape: you type /studio-short, the MODEL
    // reads the skill and calls these helpers several steps later. A setting
    // carried only in the prompt has to survive that trip, and "the model
    // usually honours it" is not a contract — it is the failure mode where a
    // setting looks applied and silently is not.
    expect(prefs.length).toBeGreaterThan(0)
    expect(prefs).toContain('def load()')
    expect(prefs).toContain('prefs.json')
  })

  test('an explicit flag always beats a preference', () => {
    // And comparing the parsed value against the default CANNOT detect this.
    // Measured: `--width 1080` where the default is also 1080 looked identical
    // to an untouched default, so a pref of 1920 overrode an explicit flag.
    // Re-parsing against all-None defaults is what actually answers it.
    expect(prefs).toContain('def explicitly_set')
    expect(prefs).toContain('if dest in explicit')
  })

  test('a missing or corrupt prefs file is not an error', () => {
    // The common case is that nobody has opened the panel. Failing loudly
    // would turn a cosmetic preference into a broken render.
    expect(prefs).toContain('except (OSError, json.JSONDecodeError)')
  })

  test('every helper that takes a preference reads them', () => {
    for (const helper of ['narrate.py', 'build_reel.py', 'size.py', 'compose.py']) {
      expect(STUDIO_HELPERS[helper] ?? '').toContain('prefs.apply(args,')
    }
  })
})

describe('studio — the same machinery on every platform', () => {
  test('every encoder the probe can recommend can also be fallen back FROM', () => {
    // Found by auditing rather than by a failure: video_setup.py probes
    // h264_vaapi (the Linux generic path) and render.py's retry table did not
    // list it, so a Linux machine using VAAPI would have failed permanently
    // where a Windows one recovered. Exactly the gap that only appears on the
    // platform nobody develops on, which is why this is asserted and not
    // merely fixed.
    const candidates = [...probe.matchAll(/"(h264_\w+|hevc_\w+)"/g)].map(m => m[1])
    const table = render.slice(render.indexOf('HW_ENCODERS'), render.indexOf('def argv_of'))
    for (const encoder of new Set(candidates)) {
      if (encoder === 'libx264') continue
      expect(table).toContain(`"${encoder}"`)
    }
  })

  test('every OS-specific branch has both sides', () => {
    // Golaam is meant to run on macOS and Windows alike. Windows has no
    // kill(0) and no SIGTERM-by-default; POSIX has no tasklist. Each of these
    // is a place where a POSIX-ism would pass review on this machine and fail
    // on the user's.
    expect(render).toContain('start_new_session')      // POSIX detach
    expect(render).toContain('CREATE_NEW_PROCESS_GROUP') // Windows detach
    expect(render).toContain('os.kill(pid, 0)')        // POSIX liveness
    expect(render).toContain('tasklist')               // Windows liveness
    expect(render).toContain('signal.SIGTERM')         // POSIX stop
    expect(render).toContain('taskkill')               // Windows stop
  })

  test('the venv interpreter is resolved per platform', () => {
    // Scripts/python.exe on Windows, bin/python everywhere else. Hard-coding
    // either one makes setup silently fail on the other.
    for (const helper of ['setup.py', 'video_setup.py']) {
      const src = STUDIO_HELPERS[helper] ?? ''
      expect(src).toContain('Scripts/python.exe')
      expect(src).toContain('bin/python')
    }
  })

  test('prefs resolve to the same path from Node and from Python', () => {
    // web-ui/server.js writes this file and prefs.py reads it. They are
    // different languages agreeing on a location by construction — both
    // honour GOLAAM_CONFIG_DIR and both fall back to the home directory.
    const prefs = STUDIO_HELPERS['prefs.py'] ?? ''
    expect(prefs).toContain('GOLAAM_CONFIG_DIR')
    expect(prefs).toContain('Path.home()')
  })
})

describe('studio script length — the content decides it', () => {
  const short = STUDIO_COMMANDS['studio-short'] ?? ''
  const video = STUDIO_COMMANDS['studio-video'] ?? ''

  test('no word-count constraint governs the writing', () => {
    // Three length RULES were tried here and all three were wrong: a
    // words-per-second table whose rate was out by 29%, a "beats" unit that
    // varied 95%, and a flat ~60-word default. Each produced a thin script on
    // a subject that needed room — measured, six consecutive videos ran 66,
    // 66, 66, 66, 69, 69 words because a table told them to.
    //
    // MoneyPrinterTurbo's script prompt mentions no length at all and its
    // output on the same brief was 293 words to Golaam's 72. The constraint
    // was the defect, not the model.
    expect(short).toContain('Let the subject decide the length')
    expect(short).not.toMatch(/Default to a SHORT video/)
    expect(short).not.toMatch(/\|\s*Runtime\s*\|\s*Words\s*\|/)
    expect(video).toContain('Let the product decide the length')
  })

  test('arithmetic survives only for a length the user names', () => {
    // Still needed: "make this 45 seconds" has to land. But it is a reference
    // consulted on request, not a rule governing every script.
    for (const src of [short, video]) {
      // Two terms, because one rate cannot fit both a staccato script and a
      // flowing one. And SPOKEN words: "1977" is one word written and four
      // said, so a number-heavy script runs far past its word count.
      // Fitted on eight real renders: worst 8%, against 22% for a flat rate.
      expect(src).toMatch(/spoken-words \/ 3\.0/)
      expect(src).toMatch(/0\.25 . sentences/)
      expect(src).toMatch(/when the user names a duration/)
    }
  })

  test('the prompt stays close to the size of the job', () => {
    // studio-short.md doubled from 1,014 to 2,184 words across nine bug-fix
    // commits, because each fix was written as a paragraph explaining the bug
    // rather than as a rule. The history belongs in /golaam; the rules belong
    // here. A prompt that lectures crowds out the instructions that matter.
    expect(short.split(/\s+/).length).toBeLessThan(1600)
  })
})

describe('studio voices — a name tells you nothing', () => {
  const voices = STUDIO_HELPERS['voices.py'] ?? ''

  test('the list comes from edge-tts, not a hardcoded handful', () => {
    // The web UI shipped eight voices, all US and UK, which quietly told every
    // other English speaker Golaam had nothing for them. edge-tts offers 322
    // voices — 47 English across 14 locales including Indian, Irish, Kenyan,
    // Nigerian, Singaporean and South African.
    expect(voices).toContain('def list_voices')
    expect(voices).toContain('edge_tts.list_voices')
  })

  test('a sample can be heard, and is cached per voice', () => {
    // The whole point. en-GB-SoniaNeural and en-GB-LibbyNeural are both
    // British women and sound nothing alike; no name conveys that, which is
    // why MoneyPrinterTurbo has a Preview Voice button.
    //
    // The sentence is FIXED so the result can be cached — measured 5.6s the
    // first time a voice is heard and 0.7s after. A sample tied to the current
    // script could never be reused.
    expect(voices).toContain('SAMPLE_TEXT')
    expect(voices).toContain('def render_sample')
    expect(voices).toContain('def cache_dir')
  })

  test('a failed sample leaves nothing behind', () => {
    // A zero-byte mp3 in the cache would be served forever as if it were a
    // real sample, and the button would look like it worked.
    expect(voices).toMatch(/target\.stat\(\)\.st_size == 0/)
    expect(voices).toContain('target.unlink()')
  })

  test('Microsoft ships personality tags, and they are surfaced', () => {
    // Every voice carries VoiceTag.VoicePersonalities — Andrew is "Warm,
    // Confident, Authentic, Honest". Showing a bare short-name throws that
    // away. It is shown but not relied upon: most non-US voices are tagged
    // the same bland "Friendly, Positive", so only listening settles it.
    expect(voices).toContain('VoicePersonalities')
    expect(voices).toContain('personalities')
  })
})

describe('studio subtitles — flags that never did anything', () => {
  test('to_ass actually receives the styling', () => {
    // A pre-existing bug, and a silent one. `to_ass(lines, width, height)` was
    // called with three arguments, so --colour, --position, --font-scale and
    // --caption-box had existed since the file was written and NONE of them
    // had ever changed an output. The hardcoded defaults happened to be the
    // right ones, which is exactly why nobody noticed.
    //
    // Verified after the fix by rendering a frame through libass: captions at
    // rows 288-388 of 1920 (top, as asked) in RGB(223,204,111) (yellow).
    expect(narrate).toMatch(/to_ass\(\s*lines,\s*args\.width,\s*args\.height,/)
    expect(narrate).toContain('colour=args.colour')
    expect(narrate).toContain('position=args.position')
    expect(narrate).toContain('box=args.caption_box')
  })

  test('the four exposed settings reach narrate through prefs', () => {
    // Four, not seven. --font, --outline and --outline-width stay as flags:
    // black outline at width 5 is right for essentially every video, and a
    // dropdown for something nobody adjusts is how a settings panel becomes a
    // four-column screen. Font FAMILY is absent because enumerating fonts
    // across three platforms is its own project.
    expect(narrate).toContain('"font_scale": "font_scale"')
    expect(narrate).toContain('"caption_position": "position"')
    expect(narrate).toContain('"caption_colour": "colour"')
    expect(narrate).toContain('"caption_box": "caption_box"')
  })
})

describe('studio narration — one cue can cover several words', () => {
  test('a sentence ending inside a merged cue is still detected', () => {
    // edge-tts merges numeric phrases into a SINGLE word-boundary cue:
    // "1,000 dollars." comes back as one cue "1,000 dollars". Matching one
    // source token per cue therefore never examined the token carrying the
    // full stop, and the caption ran straight through the sentence break —
    // measured, "of 1,000 dollars Roughly 2.3" on one line.
    //
    // MoneyPrinterTurbo guards the same class of edge case from the opposite
    // side (utils.split_string_by_punctuations must NOT break on the dot
    // inside "2.5"); ours must not MISS the dot after "dollars".
    expect(narrate).toContain('ONE CUE CAN COVER SEVERAL SOURCE TOKENS')
    expect(narrate).toMatch(/for i in range\(position, last \+ 1\)/)
  })
})

describe('studio footage — searching the same term twice is free', () => {
  test('results are cached to disk for a day', () => {
    // A stock search returns the same thing for everyone for hours, so paying
    // the API again for a term already searched is waste. It bites hardest on
    // exactly the runs where it hurt: a narrow subject whose first terms drift
    // off-target, where the fix is re-searching with the subject named —
    // measured on a real Giza run, two retries that re-queried terms already
    // paid for. Same 24h window MoneyPrinterTurbo uses.
    expect(footage).toContain('SEARCH_CACHE_TTL')
    expect(footage).toContain('def cache_load')
    expect(footage).toContain('def cache_save')
  })

  test('the API key is not part of the cache key', () => {
    // It authenticates the caller and does not change what a public search
    // returns, so including it would split the cache per key for no benefit —
    // and put a secret in a filename. Verified: no cache file contains the
    // key. Same reasoning as their _cache_key.
    const keyFn = footage.slice(footage.indexOf('def cache_key'),
                                footage.indexOf('def cache_load'))
    expect(keyFn).not.toMatch(/API_KEY|os\.environ/)
    expect(keyFn).toContain('sha256')
  })

  test('a bad cache never breaks a search', () => {
    // The cache is an optimisation. A corrupt file, an unwritable directory or
    // a stale entry must all fall through to the API rather than fail — each
    // verified by doing it.
    expect(footage).toContain('except (OSError, json.JSONDecodeError)')
    expect(footage).toContain('os.replace(tmp, path)')   // no half-written reads
    // An empty answer is never cached: the next attempt may differ.
    expect(footage).toMatch(/if not results:\s*\n\s*return/)
  })
})

describe('studio footage — sources accumulate, they do not race', () => {
  test('a source that partly fills the order does not end the search', () => {
    // The first source to return ANYTHING used to win, so Pixabay and Coverr
    // were unreachable unless Pexels returned literally nothing. Measured on a
    // real batch: Pexels exhausted, Pixabay answered 3 of 6, Coverr never
    // tried. That is precisely when the other sources are needed — a long
    // script over a narrow subject, where the alternative is the same clip
    // eight times.
    expect(footage).toContain('Results ACCUMULATE across sources')
    expect(footage).toMatch(/if len\(gathered\) >= limit:\s*\n\s*break/)
    expect(footage).toContain('"sources": answered')
  })

  test('one clip carried by two sources is not taken twice', () => {
    // Popular stock appears in more than one library, and a merged result
    // would otherwise play the same shot twice in one reel.
    expect(footage).toContain('taken = seen | {item["url"] for item in gathered}')
  })

  test('a short order is reported, not hidden', () => {
    // The caller is about to build a reel from fewer clips than it asked for.
    // Better it hears that before the shots start repeating.
    expect(footage).toContain('result["short"] = {"asked": limit, "got": len(gathered)}')
  })
})

describe('studio footage — Coverr needs different handling', () => {
  test('portrait is found by over-fetching, because there is no server filter', () => {
    // Coverr accepts `is_vertical` and `orientation` and IGNORES both, and its
    // catalogue is about 10% vertical — measured on "desert": 119 total, 5 of
    // the first 50 vertical. The shared `limit * 3` over-fetch returned ZERO
    // portrait results on a term with plenty.
    expect(footage).toContain('Coverr has NO server-side orientation filter')
    expect(footage).toMatch(/page = 50 if want_h > want_w/)
    expect(footage).toContain('hit.get("is_vertical")')
  })

  test('synthetic footage is flagged, not discovered on playback', () => {
    // 4 of 5 vertical Coverr clips are AI-generated, and the API says so. A
    // video about a real place illustrated with an AI desert is a claim the
    // user answers for.
    expect(footage).toContain('"ai_generated": bool(hit.get("is_ai_generated"))')
  })
})

describe('studio footage — a download is checked, not assumed', () => {
  test('a truncated file is caught by byte count, not by probing it', () => {
    // A truncated MP4 with faststart keeps its header at the front, so ffprobe
    // reports valid dimensions and a duration for it — measured, 1080x1920 and
    // 8.4s from a file ffmpeg then rejects as "partial file". Comparing what
    // arrived against Content-Length is the cheap check that actually works.
    expect(footage).toContain('Content-Length')
    expect(footage).toContain('f"truncated: got {size} of {expected} bytes"')
  })

  test('the reported dimensions are the file\'s, not the API\'s', () => {
    // An API describes the SOURCE asset. Measured: Coverr reported 1080x1920
    // for a file that is really 606x1080. MoneyPrinterTurbo validates every
    // download for the same reason (material.save_video opens the clip and
    // deletes it when duration or fps is zero); ffprobe answers it without
    // moviepy.
    expect(footage).toContain('def _probe')
    expect(footage).toContain('"width": width, "height": height')
  })

  test('a machine without ffprobe still downloads', () => {
    // Rejecting every clip because the check is unavailable would be worse
    // than the corruption it guards against.
    expect(footage).toContain('return (0, 0, 0.0)')
    expect(footage).toContain('ffprobe unavailable')
  })
})
