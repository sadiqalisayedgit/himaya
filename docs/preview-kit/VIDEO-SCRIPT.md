# 60-second video script (draft for Sadiq to edit)

A screen recording of the terminal with a voice-over. Everything on screen is the real output in
[SCREEN-RUN.md](SCREEN-RUN.md): record it on a fresh temporary copy of the demo shop, never on a
real app. Times are approximate; about 150 spoken words fit in a minute.

Rules for any edit: no "secure", "safe" or "proved"; numbers only from `docs/PRECISION.md`; say the bar
was set before testing and missed by one item; the shop is a made-up demo with fake keys.

| Time | On screen | Voice-over |
|---|---|---|
| 0:00–0:06 | Title card: **Himaya** · "a security check for apps built with AI" · *v0.1.0* | "You built an app with AI. Before strangers use it, here's a free check that runs on your own machine." |
| 0:06–0:18 | Type `npx himaya scan` in the demo shop. The summary line appears, then **FIX NOW**. Hold on item 1. | "One command. No account, nothing uploaded. On this demo shop it finds three things to fix now. The first: anyone on the internet can read every order." |
| 0:18–0:26 | Scroll to **NEEDS YOUR ANSWER**. Highlight "Any customer can make themselves an admin. Is that intended?" | "Some things only you can know, so it asks instead of guessing." |
| 0:26–0:38 | `npx himaya fix DATA-01 --plan`. Highlight the attack-test list. | "Ask for a fix, and Himaya first writes the attack tests the fix must stop, plus checks that real customers still get in." |
| 0:38–0:48 | `--patch`, `git apply` on a `himaya/` branch, then `npx himaya verify DATA-01`. Green ticks scroll; hold on "Passed 8 of 8 attack tests". | "The fix goes on a branch for you to review. Himaya never merges anything. Verify runs the tests: 8 of 8 blocked, and customers can still see their own orders." |
| 0:48–0:56 | Text card: "On 40 apps it had never seen: 8 of 10 Fix now items were real · 17 of 22 questions useful · missed problems not measured" | "On forty apps it had never seen, eight of ten Fix now items were real. We set the bar before testing and missed it by one item, so every number is published. It can be wrong, and a clean scan doesn't mean your app is safe." |
| 0:56–1:00 | `npx himaya feedback`, then end card with the repository link. | "Try it, and tell us what it got right and wrong. Nothing is sent unless you post it." |

## Notes

- The README and launch posts use the same numbers. If PRECISION.md changes, change the 0:48 card.
- Leave out the file paths if you want a cleaner screen; they belong to the made-up shop, not to a
  real person.
- Before recording, set the terminal to a large font and a plain theme; the scan's first screen is
  about 40 lines.
