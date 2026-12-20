# Interactive prototypes in a design revision

## Goal and references

[Penpot](https://help.penpot.app/user-guide/prototyping-testing/prototyping/) connects screens through actions. Storybook separates [viewports](https://storybook.js.org/docs/essentials/viewport) and [interaction tests](https://storybook.js.org/docs/writing-tests/interaction-testing). Use a bounded sequence of screens and an observable outcome for each change. VibeOne offers a low-fidelity prototype to check flow and wording before work starts. Keep existing evidence fields for high-fidelity designs, accessibility and engineering checks.

## Input and authority

A design may include 1–6 ordered `screens`. A screen has a title, caption, kind (list, form, summary), 1–8 label/value samples, primary action, empty copy and error copy. Its action advances to the next screen, or completes the demo. All values are bounded plain text. Never execute markup, remote resources, handlers, CSS or code from a screen. A form uses local sample values, clears them on leaving the screen and never includes preview entries in the save request. A designer may supply `screens` using the existing official SDK output schema. Empty means no UI. Technical roles cannot add executable controls, stamp evidence or change scope.

## Workbench and review

Add the editor below the design text. Use a numbered page picker, editable field pairs and add, reorder and remove controls. Retain drafts across pages. AI adoption includes the same editor. Display the revision, screen count, verification status and a preview action near the saved solution. In the dialog use the established typography, quiet device frame, progress, four states (ready, loading, empty, error), desktop and phone selectors and reset. The screen below occupies the available width up to the selected size. All actions are keyboard accessible. Only the latest unsubmitted version in design can be signed by product, development or review. Earlier versions remain previewable.

## Evidence and gates

Render every screen and state at fixed 320 and 720 CSS pixels in an inert measurement region. Wait for fonts, check horizontal overflow and report any affected frame. To attest a pass, complete the primary path, retry an error, have all layout checks pass and enter actual notes. Allow a needs-changes verdict on an incomplete manual pass. The service checks revision, permissions, frame coverage and the declared result. Store who, when, notes and coverage on that revision. Only one signed verdict per version. It is a member's browser report, not an independent server replay or proof of visual quality. A revision resets evidence. Block design submission for attached screens without a pass or `requirePrototype` projects without screens. Existing API-only workflows retain text evidence.

## Acceptance

Verify `#wireflow` before integrating. Exercise keyboard navigation, retry, multiple pages, editing and field limits, both themes and 320–1440 px. Test malicious-looking text, accidental form submission, failure notes, stale reports, role permissions, version invalidation, AI-suggested screens, and identical review content after reload.

## Keyboard handoff and sample projects

When a primary action, back or retry replaces the clicked control, move focus to the new preview region with an accessible page title. The next Tab enters its first control. Device and state buttons keep focus. Verify first in the shared preview study. Seed a completed three-page order flow in VO-128 and a two-page replenishment draft in VO-125 only in newly initialized demo data. Clearly mark sample verdicts, never backfill historical records.
