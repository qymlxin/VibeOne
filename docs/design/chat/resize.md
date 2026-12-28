# Resizable chat sidebars

[简体中文](resize.zh-CN.md) · [Interactive prototype](resize.html) · [Original interaction](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/resizable-sidebars.md) · [Original layout](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/App.tsx)

The browser and Electron share the React workspace. Keep the four-bar mark, two utility rails, palette and existing navigation controls. Resizing belongs to the layout. It needs no App grant, native window access, Host command or Agent. Leave native tools and settings untouched.

## Layout

| Panel                                | First inline width of window | Expanded width                         | Fold at or below |
| ------------------------------------ | ---------------------------: | -------------------------------------- | ---------------: |
| Conversations                        |                       760 px | 200–480 px besides the fixed icon rail |           100 px |
| Details with a selected conversation |                      1000 px | At least 280 px                        |           140 px |
| Read-only comparison                 |                      1180 px | At least 280 px                        |           140 px |

Keep 400 px for the main conversation after allowing for both rails and the gap beside a comparison. Bound the active handle by the space left by the other pane. When the window shrinks, constrain displayed widths without overwriting the saved choices. Keep the current drawer and sheets under the existing breakpoints. Never add a draggable edge to a sheet. Give the two right views separate saved widths. Folding the comparison leaves its selected conversation and scroll position in place while docked. Double-click or use its rail button to return. Its own close button still ends the comparison.

## Feedback and cancellation

- Always keep a focusable vertical separator at each available edge. Use a narrow neutral grip with a larger hit area. Hover, drag and keyboard focus reveal a high contrast line. Use the [WAI-ARIA splitter guidance](https://www.w3.org/WAI/ARIA/apg/patterns/windowsplitter/) for pane name, controlled element and numeric range. Report folded or pixel values. Arrow keys move left or right by 24 px. Home folds, End maximizes, Enter or Space toggles.
- On primary press, [capture the pointer](https://developer.mozilla.org/en-US/docs/Web/API/Element/setPointerCapture) on the handle. Compute width from total displacement. Between the minimum and half the minimum, fade the contents while the pane narrows. The fixed rails stay opaque. Keep capture through folding and reversing. Release above the threshold snaps to at least the minimum. Double-click restores the last expanded width or folds the pane.
- Escape, blur, [pointer cancellation](https://developer.mozilla.org/en-US/docs/Web/API/Element/pointercancel_event), lost capture or a layout/context change roll back the preview. Ignore secondary pointers. Do not persist previews. Coalesce movement into one animation frame and update CSS without repeatedly rendering the transcript. No width animation is needed, including with reduced motion.
- As in [react-resizable-panels](https://github.com/bvaughn/react-resizable-panels), distinguish dragging from a completed layout change. Save only validated integer widths to browser-local storage scoped to the current account and project on this origin. Existing rail and details open preferences stay in charge. Keep the comparison choice in memory. Fall back to current-session state if storage is unavailable. Never store conversation text, paths or credentials.

## Validation

The synthetic prototype keeps settings in memory. Chrome checks at 320, 760, 1024 and 1280 px in both themes exercised reversal, minimum snap, cancellation, double-click, arrows, extremes and responsive sheets. In a disposable browser and local Host, also check the stored values across reconnects, interrupted drags, folded comparison, keyboard focus, mobile actions and main pane width. Use only synthetic conversations, with no provider execution.
