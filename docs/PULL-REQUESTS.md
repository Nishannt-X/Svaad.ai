# Pull requests merged into main

How each pull request reached `main`. Most went through GitHub's merge button. Two went in together through an `integ` branch, which GitHub did not record for #4; this file keeps that record.

| PR | Title | Branch | How it reached `main` | Merged |
|---|---|---|---|---|
| [#1](https://github.com/Nishannt-X/Svaad.ai/pull/1) | Merge the cooking perception workflow, speech fix and sample replay | `feat/web-app-shell` | GitHub merge, `1726305` | 17 Dec 2026 |
| [#3](https://github.com/Nishannt-X/Svaad.ai/pull/3) | Feat/web app shell | `feat/web-app-shell` | GitHub merge, `f507cac` | 19 Dec 2026 |
| [#2](https://github.com/Nishannt-X/Svaad.ai/pull/2) | Stop Svaad talking over the cook and ask open questions by voice | `t3/stop-voice-agent-interruptions` | `integ` branch, `865570f` (`Merge branch 'pr2' into integ`); GitHub marked it merged | 19 Dec 2026 |
| [#4](https://github.com/Nishannt-X/Svaad.ai/pull/4) | Suggest fridge dishes by craving and time of day | `t3/craving-time-dish-suggestions` | `integ` branch, `2bf572c` (`Merge branch 'pr4' into integ`); closed by merging this note | 19 Dec 2026 (code), 20 Dec 2026 (PR) |
| [#7](https://github.com/Nishannt-X/Svaad.ai/pull/7) | Order missing fridge ingredients on Swiggy Instamart | `t3/swiggy-instamart-fridge-cart` | Code adapted into `main` as `5a20438` (via `feat/instamart-live`); then merged with a merge commit, which adds the original commits, the docs and the agent rule | 20 Dec 2026 |
| [#8](https://github.com/Nishannt-X/Svaad.ai/pull/8) | Calmer app header and fridge filters | `t3/fridge-filters-redesign` | GitHub merge (merge commit) | 20 Dec 2026 |

No pull request was open when #8 merged.

## #2 and #4: the stack and the `integ` merge

- **The stack.** #4 was built on top of #2: its branch started at #2's tip (`07c188c`) and its base was `t3/stop-voice-agent-interruptions`. The two were linked as a GitHub stack (stack #5, based on `feat/web-app-shell`). To point #2 at `main`, the stack was removed and linked again as stack #6, based on `main`, with #2 at the bottom and #4 on top.
- **The merge.** On 19 Dec at 22:16 IST, both branches were merged into an `integ` branch, #2 first (`865570f`) and #4 second (`2bf572c`), and `main` moved forward to include them. Both of #4's commits are in `main`:
  - `9cf34ca` Suggest fridge dishes by craving and time of day
  - `ac8911f` Let users set their own meal times in Profile
- **Why #4 stayed open.** GitHub marks a pull request merged only when its head reaches its own base. #2's base was `main`, so it was marked. #4's base was still #2's branch, so it was not. Its base could not be moved to `main` either, because GitHub refuses a base with no new commits. #4 was therefore taken out of stack #6, given this note as its one new commit, pointed at `main` and merged, so its record matches the code.
- **After the `integ` merge**, `main` gained a **Get N missing on Instamart** button on each fridge result (`5a20438`). Nothing in the craving, meal-time or hidden-tag logic changed.

## #7: adapted first, then merged for the record

- **The adaptation.** Nishant ported #7's Instamart work onto `feat/instamart-live` as one commit, `5a20438` (*Adapt the Instamart integration from PR #7 (c1a552b)*), and `main` moved forward to it. He also made the flow stricter:
  - A cart for another address is never cleared.
  - Payment status reads never change an order.
  - Finalizing rechecks the payment and only confirms a successful payment that was not confirmed.
  - The AWS stack is pinned to demo mode.
- **Why #7 was still merged.** `5a20438` has no co-author line, and #7's own commits were not in `main`'s history:
  - `cc248ea` feat(instamart): order missing fridge ingredients through Swiggy's Instamart MCP server
  - `9aff87d` feat(web): get a recipe's missing ingredients on Instamart from the fridge screen
  - `c1a552b` docs(instamart): design, live access status and a merge gate for agents
- **How it was merged.** The branch first merged `main` and kept `main`'s version of every Instamart file, so merging #7 with a merge commit (not squash) changed no code. It brought in those commits, so both authors are credited. It also brought in:
  - the Swiggy credit in `README.md`;
  - the roadmap item;
  - the step-by-step for trying live Instamart before Swiggy approval, in `docs/INSTAMART.md`;
  - the agent rule in `CLAUDE.md` and `AGENTS.md`: ask the maintainer before switching on real Swiggy.
