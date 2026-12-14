# Ship or Sink: launch film storyboard

## PAGE
- **Problem:** people launch AI-built apps (Lovable, Bolt, Cursor) without knowing a stranger can read their users' data.
- **Audience:** indie builders scrolling X/LinkedIn/Reddit, often with the sound off, who know Supabase and agents.
- **Goal:** install the skill (`npx skills add soumyaswarrup/ship-or-sink`).
- **Emotion:** starts at "my app is basically done", ends at relief: the same app shipped at 95.

**One true thing:** in the real Tasklet example run, a read-only request with the app's public key returned the `profiles` table with `email` and `full_name` columns. The skill caught it, said SINK, and after the fixes said SHIP 95.

## Brand inventory
| Look at | Found |
|---|---|
| Logo / mark | the scorecard's boat: upright on SHIP, tilted and half under water on SINK |
| Core control | the agent's input: you type `ship or sink?` |
| Signature material | the report: CRITICAL rows, the live-probe response, the verdict line |
| Key verb | sink / ship, performed by the boat |
| Success moment | the SHIP card, 0 → 95 |
| Voice | plain and direct: "Do not launch yet." |
| Colour logic | red = exposed or failing, green = fixed. Navy ground from the card |
| Type | Inter for the card, mono for the agent session (it is a log) |
| Would never | shields, padlocks, hacker hoodies, matrix rain |

## Ideas
1. First association (rejected): a cartoon boat sinking in a sea. The name's costume.
2. Typographic essay on "ship" vs "sink" (rejected): no proof, any checker could run it.
3. **Picked: UI documentary of one real check.** Open on the leaked response, then show the one prompt that found it, the findings, the verdict, the fix and the second verdict. Only this skill has this report, this card and this boat. Covering the name, the card's boat still says which tool it is.

## World
Navy ground lit from above (the card's own gradient), the agent session as a large panel cropped by the frame edge, grain 0.03 on the final render. One accent pair with one meaning each: red exposed, green fixed. Hero moment: the real SINK card arrives from oversize and its own boat sinks.

## Beats (30 fps, 19 s = 570 f)
| # | Role | Frames | Buys: the viewer… | Picture | Handoff |
|---|---|---|---|---|---|
| 1 | hook | 0-90 | …sees their users' emails are public right now | macro on the real probe: `GET /rest/v1/profiles → 200`, keys `email`, `full_name` lit red; "Anyone can read this." | the red row becomes finding 1 |
| 2 | turn | 90-150 | …learns one sentence finds it | the agent input, `ship or sink?` typed, Enter pressed | the prompt slides up to the session top |
| 3 | proof | 150-300 | …watches real findings land | six real rows from the report drop in, critical count steps to 11 | camera pans down to the verdict line |
| 4 | proof | 300-375 | …gets the verdict | `SINK · 0/100 Do not launch yet.` then the real SINK card crashes in, its boat sinks | hard cut to the input |
| 5 | turn | 375-480 | …sees the fix is one more sentence | `fix them` typed; rows flip to FIXED one by one, count steps 11 → 0, verdict becomes SHIP 95 | verdict word grows into the card |
| 6 | proof | 480-520 | …sees the outcome | the real SHIP card, 0 → 95, boat rises | hard cut to the input |
| 7 | cta | 520-570 | …knows how to get it | `npx skills add soumyaswarrup/ship-or-sink` typed into the same input; caret blinks | end |
