# Accessibility Support and Known Limits

Arduino Blocks Lab is designed so a beginner can navigate the main web shell,
open setup flows, operate ordinary controls, and edit a circuit without relying
only on a mouse or on color. This document records implemented behavior and
remaining limits; it is not a WCAG conformance claim.

## Implemented in the web editor

- Native buttons, links, inputs, selects, headings, and labelled regions are
  used for the application shell and circuit controls.
- New Project and Local Agent dialogs move focus inside on open, keep Tab and
  Shift+Tab inside, close with Escape, lock background scrolling, and restore
  focus to the opener.
- Local Agent platform choices use tab, tablist, and tabpanel semantics with
  arrow-key, Home, and End navigation. Every copy control has an accessible
  name; the setup flow has no unlabelled form field.
- Circuit parts can be moved with arrow keys (Shift moves in larger steps), and
  terminals, wires, reconnect actions, undo, and redo are keyboard operable.
  A polite atomic live region announces movement coordinates, wire connection
  and reconnection results, and history actions.
- Focus indicators, statuses, controls, terminals, and wires have explicit
  `prefers-contrast: more` and Windows forced-colors treatments. Status text and
  borders remain available when application colors are replaced by system
  colors.
- Reduced-motion preferences shorten animation and transition effects.

## Explicit Blockly limitation

The bundled upstream Blockly workspace is a visual SVG editor. Arduino Blocks
Lab does **not** claim that Blockly block creation, rearrangement, or field
editing is fully screen-reader-editable. The rest of the page remains
keyboard-operable, but full nonvisual block editing needs a supported upstream
interaction model or a separate accessible structured editor. Until one of
those paths is implemented and tested with assistive technology, this remains
an external-library limitation and a release disclosure.

## Verification

Automated tests cover dialog semantics and focus behavior, tab keyboard
navigation, circuit live announcements, and the high-contrast stylesheet
contract. Release accessibility checks should also include manual keyboard-only
use, browser zoom, Windows High Contrast, macOS Increase Contrast, VoiceOver,
and NVDA. Those manual checks must be reported as performed or pending rather
than inferred from automated tests.
