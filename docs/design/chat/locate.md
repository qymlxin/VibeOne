# Reading a match in its conversation

[简体中文](locate.zh-CN.md) · [Lookup](lookup.md) · [Prototype](locate.html) · [Original timeline](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/workbench-redesign.md)

Keep the original immediate title and in-memory message shortcuts. An explicit project search may locate a message in a different session, thousands of turns away. Reuse Host history with a window of 40 turns centred near the result. The requested sequence is stable across reorder, cancellation and new arrivals. Do not fetch every intervening page.

- Show a compact bar with range, previous and next window, and a route to live chat. Move keyboard focus to the matching article once. Later refreshes never steal focus. Opening the same match again refocuses it.
- Replace the window on each navigation. Stop reading on session or project change, latest, or successfully sending a new turn. Keep the ordinary composer and draft available. The active queue and latest turns refresh separately.
- Reject missing, stale or archived targets and offer a return to the conversation. Show a loading state, retry and recovery for transport errors. Cancel old reads and discard stale results. Do not pass results or navigation to Apps.
- Verify focus and reading order across sessions, live activity while reading, return to bottom, short histories, light and dark modes and 320 px. Requests are bounded by the page size regardless of distance.
