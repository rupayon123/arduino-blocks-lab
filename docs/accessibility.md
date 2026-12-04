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
- The Blockly canvas installs Blockly's keyboard-navigation plugin, exposes a
  labelled focus target, supports keyboard traversal of the toolbox, flyout,
  blocks, connections, and fields, and provides an in-product **Keyboard help**
  dialog for the active shortcuts.
- In **Build → Icon blocks**, the First Blink Wait blocks have separately named
  numeric fields. Enter or Tab saves a valid duration and Escape restores the
  current value. Students can edit both waits without entering the SVG canvas.
- The generated-code viewer exposes its selected language and read-only text to
  assistive technology. Tab enters the viewer and continues to the next control.
- In First Blink, the Test status includes the D13 LED reading after Step or
  Pause. During Run, the board monitor shows the changing value and the live
  status reports that the simulator is running.
- Focus indicators, statuses, controls, terminals, and wires have explicit
  `prefers-contrast: more` and Windows forced-colors treatments. Status text and
  borders remain available when application colors are replaced by system
  colors.
- Reduced-motion preferences shorten animation and transition effects.

## Explicit Blockly screen-reader limitation

The bundled upstream Blockly workspace is still a visual SVG editor. The
keyboard-navigation plugin makes block creation and manipulation available
without a pointer, but Arduino Blocks Lab does **not** claim that the complete
Blockly authoring flow is understandable or efficient with a screen reader.
Full nonvisual block editing still needs upstream assistive-technology support
or a separate accessible structured editor, followed by real VoiceOver and
NVDA testing. This remains an external-library limitation and release
disclosure rather than being presented as WCAG conformance.

## Verification

Automated tests cover dialog semantics and focus behavior, tab keyboard
navigation, Blockly plugin setup and recovery, circuit live announcements, and
the high-contrast stylesheet contract. Release accessibility checks should
also include manual keyboard-only use, browser zoom, Windows High Contrast,
macOS Increase Contrast, VoiceOver, and NVDA. Those manual checks must be
reported as performed or pending rather than inferred from automated tests.
