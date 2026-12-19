# Focus-blur motion (binding for modals)

Owner decision 2026-12-19: every modal in eigenEnterprise opens and closes like the
in-place action launcher in the reference clip (godly.design, post 651). The content of
that clip is irrelevant; what we take is how it moves, how it changes state and how clean
it is.

## Where it lives

- CSS: `src/routes/layout.css`, the `.focus-scrim` / `.focus-panel` block at the end.
- Applied by the shared shadcn primitives, so every `Dialog` and `AlertDialog` gets it
  with no per-module code (the calendar event dialog included):
  - `src/lib/components/ui/dialog/dialog-overlay.svelte` / `dialog-content.svelte`
  - `src/lib/components/ui/alert-dialog/alert-dialog-overlay.svelte` / `alert-dialog-content.svelte`
- Open and close are CSS transitions on bits-ui's `data-starting-style` / `data-ending-style`,
  not keyframes. A transition reverses from wherever it is, so closing a dialog that is still
  opening never jumps. The stagger of the panel's sections is the one keyframe animation
  (enter only).

## How it maps onto a modal

| Launcher in the clip | Modal in eigenEnterprise |
| --- | --- |
| The page behind blurs (0→18px) and drifts toward the surface colour; no dark scrim | `.focus-scrim`: backdrop blur 0→18px plus a light veil (background mixed with 20 % `--overlay`, 50 % alpha), 260 ms in / 220 ms out |
| Tiles condense out of the blur: scale .92, −12px, blur 8px → rest | `.focus-panel`: same values, 420 ms `cubic-bezier(.16,1,.3,1)`, 60 ms after the veil starts |
| Tiles stagger left→right, ~40 ms apart | The panel's direct children (header, body, footer) rise in 40 ms apart (−6px, blur 4px) |
| Close: tiles blur out, shrink, drift up; the page refocuses at the same time | `[data-ending-style]`: blur 8px, scale .95, −8px, 200 ms; the veil unblurs alongside |
| `+` morphs into `×` | Not part of the primitives; a module may adopt it for its own trigger |
| Reduced motion: crossfade only | The global reduced-motion rule plus no transform/blur/stagger |

## The design prompt (verbatim, content-agnostic)

```
Implement a design language and one signature interaction: an in-place
action launcher. Don't copy any specific content; apply this to whatever
UI it's used in. Use placeholder labels and icons.

## Visual cleanliness
- Calm, light, close to Apple's look. Lots of air, very little colour,
  soft depth.
- No dividers, hairlines or borders anywhere. Separate things only
  through surface tone and spacing:
  - page surface: warm off-white (~#EFEEEC)
  - cards: slightly lighter (~#FAFAFA)
  - active/hovered elements: pure white
- Shapes come in three kinds only:
  - pills (radius 999px) for controls
  - circles for icon buttons
  - large soft rectangles (radius 24–28px) for cards and tiles
  - the outer container at ~40px
- Shadows are almost invisible at rest (a wide blur at 3–5% opacity).
  They show up properly only when an element is lifted on hover.
- Spacing on an 8px grid with generous gutters (24–32px). Elements never
  crowd each other.
- One neutral grotesk (Inter/Geist/SF). Mostly regular weight. Large
  type has tight tracking. Labels on tiles are big (~24–26px), sentence
  case, on two short lines, aligned bottom-left.
- Colour: near-black text (#1A1A1A), grey secondary (#8A8A8A), and one
  warm accent used sparingly. At most one dark-filled element on screen
  at any time.
- Icons: 1.5px-stroke line icons, ~18px, near-black, top-left in tiles.
- Behind the app: a soft blurred gradient (pastel blue → pink → deep
  plum), like an out-of-focus photo.

## The launcher
- Trigger. A round white icon button with a "+" glyph. The same
  button is both the trigger and the close control.
- Tiles. Opening reveals a horizontal row of 3–5 action tiles in
  place, over the current view. It is not a modal box and not a
  dropdown. Each tile is about 180×230px with radius ~24px, the icon
  top-left and the label bottom-left.

### Tile states
- Resting: frosted glass.
  - Semi-transparent warm grey (rgba(225,222,222,0.7)) with
    backdrop-filter: blur(24px).
  - Whatever sits behind shows through as a soft smear.
  - No border, no shadow.
- Hover:
  - becomes solid white
  - lifts with a soft, wide shadow (0 20px 40px rgba(0,0,0,.08))
  - scales to ~1.03
  - transition: 180ms ease-out
- Un-hover: fades back over ~220ms, slightly slower than the
  hover-in. When the cursor sweeps across tiles, the old one and the
  new one cross-fade for a moment. Never snap.

### Trigger morph
On open, the "+" rotates 45° into "×" while the button's fill changes
from white to near-black. The button stays exactly where it is
(200ms, cubic-bezier(.2,.8,.2,1)). Closing plays the morph in reverse.

### Open sequence (~500ms total)
1. t=0: the trigger starts its morph.
2. t=0–200ms: everything behind the launcher animates
   filter: blur(0→18px) and fades slightly toward the surface colour
   (opacity ~0.85).
   - Focus moves by defocusing the background. Nothing gets dimmed with
     a dark scrim.
   - Only the trigger stays sharp.
3. t≈200ms: the tiles enter, staggered left→right ~40ms apart.
   - Each tile starts at scale 0.92, translateY(-12px), opacity 0 and
     filter: blur(8px).
   - It settles to identity over ~300ms
     (cubic-bezier(.16,1,.3,1), no overshoot you can see).
   - The tiles should look like they condense out of the blur near the
     trigger, not slide in from far away.

### Close sequence (~300ms; exits ~30% faster than entries)
- The trigger morphs back to "+".
- The tiles reverse: blur(0→8px), scale to 0.95, drift up ~8px, fade
  out. All together, or with a tiny reverse stagger (~20ms).
- The background un-blurs (18→0px) at the same time. The tiles
  dissolving and the background sharpening overlap, so there is never
  an empty frame.
- Escape, clicking outside, or clicking ×: all of them close it.

## Motion principles
- Show focus with blur. Use opacity and scale only a little and
  position only a few pixels.
- No bounces, no long slides, no rotation except the +→× morph.
- Ease-out curves everywhere. Entrances are staggered; exits are
  quicker and nearly simultaneous.
- Animate only transform, opacity and filter. Put the blurred
  background on its own compositing layer.
- prefers-reduced-motion: plain crossfade, no blur ramp, no stagger.
```

The timings were read off the clip frame by frame (30 fps) and are estimates.
