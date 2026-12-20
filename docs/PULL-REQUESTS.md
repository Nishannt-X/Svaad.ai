# Pull requests merged into main

How each pull request reached `main`. Most went through GitHub's merge button. Two went in together through an `integ` branch, which GitHub did not record for #4; this file keeps that record.

| PR | Title | Branch | How it reached `main` | Merged |
|---|---|---|---|---|
| [#1](https://github.com/Nishannt-X/Svaad.ai/pull/1) | Merge the cooking perception workflow, speech fix and sample replay | `feat/web-app-shell` | GitHub merge, `1726305` | 17 Dec 2026 |
| [#3](https://github.com/Nishannt-X/Svaad.ai/pull/3) | Feat/web app shell | `feat/web-app-shell` | GitHub merge, `f507cac` | 19 Dec 2026 |
| [#2](https://github.com/Nishannt-X/Svaad.ai/pull/2) | Stop Svaad talking over the cook and ask open questions by voice | `t3/stop-voice-agent-interruptions` | `integ` branch, `865570f` (`Merge branch 'pr2' into integ`); GitHub marked it merged | 19 Dec 2026 |
| [#4](https://github.com/Nishannt-X/Svaad.ai/pull/4) | Suggest fridge dishes by craving and time of day | `t3/craving-time-dish-suggestions` | `integ` branch, `2bf572c` (`Merge branch 'pr4' into integ`); closed by merging this note | 19 Dec 2026 (code), 20 Dec 2026 (PR) |

Still open when this note was written: [#7](https://github.com/Nishannt-X/Svaad.ai/pull/7), *Order missing fridge ingredients on Swiggy Instamart*.

## #2 and #4: the stack and the `integ` merge

- **The stack.** #4 was built on top of #2: its branch started at #2's tip (`07c188c`) and its base was `t3/stop-voice-agent-interruptions`. The two were linked as a GitHub stack (stack #5, based on `feat/web-app-shell`). To point #2 at `main`, the stack was removed and linked again as stack #6, based on `main`, with #2 at the bottom and #4 on top.
- **The merge.** On 19 Dec at 22:16 IST, both branches were merged into an `integ` branch, #2 first (`865570f`) and #4 second (`2bf572c`), and `main` moved forward to include them. Both of #4's commits are in `main`:
  - `9cf34ca` Suggest fridge dishes by craving and time of day
  - `ac8911f` Let users set their own meal times in Profile
- **Why #4 stayed open.** GitHub marks a pull request merged only when its head reaches its own base. #2's base was `main`, so it was marked. #4's base was still #2's branch, so it was not. Its base could not be moved to `main` either, because GitHub refuses a base with no new commits. #4 was therefore taken out of stack #6, given this note as its one new commit, pointed at `main` and merged, so its record matches the code.
- **After the `integ` merge**, `main` gained a **Get N missing on Instamart** button on each fridge result (`5a20438`). Nothing in the craving, meal-time or hidden-tag logic changed.
