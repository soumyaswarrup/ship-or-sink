# NOTE: Ship or Sink launch film (19 s, 1920×1080, 30 fps)

## Idea, and why
A UI documentary of one real check. It opens on the leak itself, the live probe that read the `profiles` table with only the app's public key, then shows the one prompt that found it, the findings, the verdict, the fix and the second verdict. Only this skill has this report, this scorecard and this boat. With the name covered, the boat on the card still says which tool it is. Rejected: a cartoon ship sinking at sea (the name's first association) and a type-only "ship vs sink" essay (no proof).

## Beats and what each buys
| Beat | Frames | Buys: the viewer… |
|---|---|---|
| Hook: the live probe, `email` and `full_name` lit red, "Anyone can read this." | 0–90 | …sees users' emails are public right now |
| Turn: `ship or sink?` typed into the agent input, Enter | 90–150 | …learns one sentence finds it |
| Proof: six real findings land, count steps to 11 critical | 150–300 | …watches the real report build |
| Proof: "SINK Do not launch yet.", the real SINK card crashes in, its boat sinks | 300–375 | …gets the verdict, performed by the card's own boat |
| Turn: `fix them`; rows flip to FIXED, count 11 → 0, "SHIP Nothing blocks the launch." | 375–480 | …sees the fix is one more sentence |
| Proof: the real SHIP card, 0 → 95, boat rises | 480–520 | …sees the outcome |
| CTA: `npx skills add soumyaswarrup/ship-or-sink` typed into the same input | 520–570 | …knows how to get it |

## Real vs illustrative
- **Real output of the skill:** both scorecards (the SVGs it rendered), the finding titles, the 11-critical count, the 0 → 95 scores, and the probe's columns (`id, email, full_name, role`).
- **Illustrative:** Tasklet is a demo app built for the example, and its probe ran against a local copy. The probe values are shown as dots because the skill never records values. The agent input and session panel are drawn in the skill's own look, not screenshots of a specific agent. The two verdict sentences are the report's own wording, shortened: the SHIP line reads "Nothing blocks the launch."
- **Sound:** no ElevenLabs key was available, so the score was synthesised in code: an A-minor pad and pulse, silence before the SINK hit, a rising A-major figure on SHIP, typing ticks, and Enter thumps on the presses.

## Gates (numbers from the scripts)
- G0 render exists: PASS. 19.00 s matches the expected 19 s; audio stream present (look.py).
- G2 no empty frame: PASS. No run of more than 3 flat frames (look.py).
- G3 end card: PASS. End hold 1.20 s; final shot 1.60 s = 8 % of the film (look.py).
- G5 no page chrome: PASS (lint.mjs). The scorecards are marked `data-ui="captured"` because they are the product's own output. Before that, lint flagged their small caps and the "label · value" verdict lines; I rewrote the verdict lines.
- G1 proof readable, by eye: session rows at 46 px (0.043 H), input text at 96 px, probe at 58–62 px. The panels span about 0.9 W or are cropped by the frame edge.
- G4 one hero per frame, by eye: yes. One panel or one card per shot.
- Audio: integrated −14.2 LUFS, true peak −1.0 dBFS, LRA 3.8 LU; 8 of 16 cuts land within ±80 ms of a sound onset.
- Motion: mean luma change 1.2/255, below the human band (6.8). This is a calm UI film on a dark ground, and most motion is small text. It is the main thing I'd push further.

## Frames, one sentence each (look-final/sheet.jpg)
Probe panel arriving mid-move with the red status line · the probe with `email` and `full_name` in red and "Anyone can read this." beneath · the same, settled · the agent input with "ship or sink?" just typed · the session header with the counter at 11 · two findings landed · five findings, the fifth mid-smear · all six findings · the list panned up to "SINK Do not launch yet." · the SINK card just after the crash · the SINK card with its boat going under · "fix them" typed · rows flipped to FIXED with "1 critical" left · all fixed with "SHIP Nothing blocks the launch." · the SHIP card · the install command typing.

## What I'd still improve
- More motion in the session (a slow camera travel along the rows instead of a mostly static panel), to lift the motion number toward the human band.
- A matched cut from the red `email` key in the hook to finding 1, so the hook's object visibly becomes the first row.
- A designed voiceover if an ElevenLabs key is added.
