# Personal agent avatars

[简体中文](avatar.zh-CN.md) · [Workbench](workbench.md) · [Interactive study](../../../prototype/delivery/chat-avatar.html)

Use the [desktop picker](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/components/ui/avatar-picker.tsx) in Settings after the accent swatches. Keep its 52px animated preview, white eyes, eight colors and six shapes. Keep the steward’s crown on real avatars. The heading includes the color and shape switch. A member selector and single-member reset sit beside the preview. The palette moves below both on narrow screens. Use the existing light and dark tokens and honor reduced motion.

The two sets of [radio controls](https://www.w3.org/WAI/ARIA/apg/patterns/radio/) support Tab, arrow keys and Space. Announce color and shape names, mark selection with an outline and distinguish keyboard focus. Choosing an option immediately updates the preview, navigation, conversation, composer and member lists. Reset returns only the selected member to the deterministic default. Loading and empty lists show text without active controls. If a member disappears, select the first available member.

This preference belongs to the renderer on the web and in the desktop shell. The same editor works with either Host, including read-only access and zero installed Apps. It needs no App permission, server command or SDK access. Scope browser storage to the origin, user ID, project ID and agent ID. Store only palette choices. Ignore invalid values, including arbitrary CSS. A restricted browser keeps edits in memory for the current project view and shows a warning. A new scope starts with its own saved choices. The interactive study uses illustrative data in memory.

Check both themes at desktop and 320–360px widths, including keyboard changes, long names, reset, reload, switching users and projects, denied storage, reduced motion and the preserved crown.
