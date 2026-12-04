# Blink classroom pilot

Students use the virtual Uno’s built-in L LED and finish with an Arduino sketch they can explain and take to another workstation. The lesson runs offline with a keyboard and no physical board. A separate hardware station can repeat the experiment on an Uno R3.

## Local Apple Silicon kit

Extract the full classroom kit into a writable folder and open **Start Arduino Blocks Lab.command**. Keep the app, launcher, Arduino data, and Tools in that folder. The local kit targets macOS 26 or later. First Blink can open, run in Quick Preview, save, reopen, and export offline on a clean profile. The seven baseline sketches and Tone Timing can compile locally with the included Uno core and pinned libraries.

The pilot kit is available in ZIP and compact `.tar.xz` formats. Check the build named on the archive before handing it out. To extract a compact archive with the macOS tools, run `/usr/bin/tar -xf` followed by the quoted archive path from the folder where you want to put the kit.

To assemble a fresh local archive from a verified kit, run `sh scripts/archive-classroom-kit.sh` with the kit directory and a new destination ending in `.zip` or `.tar.xz`. The script checks the app signature, launcher and archive contents before placing the archive at the destination.

The kit is ad-hoc signed for the local pilot. Public redistribution and Developer ID signing remain open. The earlier compiler compatibility check below records a historical experiment.

## Before the lesson

- **Teacher** — Open Arduino Blocks Lab on the teaching computer. Identify the student’s project storage and download location. On a shared device, give each student a separate browser profile or export the editable project before the next class.
- **IT** — Confirm that the approved app, project storage and downloads are available in the student role. Rehearse the Mac kit through export with networking disconnected. For the hosted web app, visit it online once and allow the service worker to activate before trying the offline rehearsal.
- **Hardware station** — Identify the physical Uno R3 and USB data cable. Check local helper status, the pinned Uno compiler and the selected board port. If any check fails, reserve the physical portion for an approved workstation and use sketch export during class.
- **Accessibility** — Try the keyboard sequence below on the actual classroom device. For a student who uses spoken feedback, include them or their accessibility specialist in a VoiceOver, ChromeVox or NVDA rehearsal. Record whether focus, block edits, simulator status, and export are understandable.

## Fifteen minutes with Blink

| Time | Teacher and student | Observable result |
|---|---|---|
| 0–3 min | Choose **Start with Blink**. If returning to a previous project, resume it or start another project and select Blink. Identify the two LED actions and the two waits. | The canvas shows four blocks. The built-in LED uses digital pin 13. |
| 3–6 min | Tab to **Skip to block editor** and press Enter. Press Down once to reach the first Wait, Right to reach its number, then Enter to edit it. Replace `1000` with `500` and press Enter. Repeat from **Skip to block editor** with three Down presses to reach the second Wait. | Both Wait blocks show 500 ms. Ask the student to predict how the blink changes. |
| 6–9 min | Open **Project tools → Save project**. Change the first Wait again, then choose **Project tools → Open project** and reopen the saved `.ablk.json` file. Open **Arduino C++** and find the HIGH and LOW writes and two `delay(500)` calls. | Both saved Wait values return to 500 ms, and the generated C++ matches the blocks. |
| 9–12 min | Choose **Test → Quick Preview → Run**. Watch D13 go On, Off, then On. Select **Pause**. | The virtual LED repeats the faster blink. The student can explain which Wait sets the time at each level. |
| 12–15 min | Choose **Upload → Download sketch (.ino)**. Open the downloaded file and find the same two delays. Keep the `.ino` and the saved `.ablk.json`. | The sketch can open in the Arduino IDE. The project file keeps the blocks editable in Arduino Blocks Lab. |

To edit the waits with standard form controls, choose **Build → Icon blocks**. Tab to the Wait fields for blocks 2 and 4 and enter `500` in each. Enter or Tab saves the new duration. Escape cancels an edit. Continue with the same **Save project**, **Test**, and **Download sketch** steps.

Opening a saved project starts a fresh simulation with its saved input settings. If the exact sketch already has verified firmware in the browser cache, **Compiled firmware** can reuse it offline.

In **Quick Preview**, use **Step** to reach a Wait, then choose **Finish wait** to advance to its end. The LED stays at its current level until **Step** executes the next LED block.

Use **Build → Checks** when a project has external wiring. Arduino Blocks Lab flags a direct connection between a regulated supply rail and a pin that the sketch or a component configures as an output. Remove the direct wire before driving the pin. If the pin only reads the rail, keep it in INPUT mode.

To compare ADC readings without hardware, connect a single Uno analog input directly to 5V or 3.3V and read it with an analog-to-serial block. With the default 5 V ADC reference, Quick Preview and compiled Uno firmware report 1023 counts at 5 V and 675 counts at 3.3 V. The simulator uses the nominal rail voltages.

In **Test**, open the bench test’s prediction worksheet to compare the expected count with the Execution Trace or Sketch Serial. The circuit fixes this input voltage. To try a different voltage, rewire the input to the other rail.

At a qualified hardware station, select the Uno target and check USB boards. Compile the same sketch and run or step the firmware in **Test**. Follow the local upload confirmation for the approved board. Record the upload receipt and the physical L LED cadence independently. The 500 ms classroom edit produces an expected half-cycle of 500 ms. Use the timing and tolerance recorded for the specific hardware bench fixture when qualifying the release.

## Try a serial message without a board

1. In **Project tools → New project**, choose **Serial Echo**. The starter opens in Blocks with the echo block already in place.
2. In **Test**, select **Compiled firmware** and choose **Compile firmware**. Choose **Step** once so the sketch can start serial.
3. Under **Sketch Serial**, open **Send to sketch**, type `ping`, and keep **Newline (LF)** selected. Press Enter to queue the message.
4. Choose **Run**. The serial status shows when the virtual Uno has received the bytes. The sketch sends `ping` back as a separate timestamped line. Open the exercise in Test to try sending two fragments as one line.

## Compare LED current without a board

1. In **Project tools → New project**, choose **External LED + Resistor**.
2. In **Test → Quick Preview**, choose **Run** and pause while D8 shows **HIGH**. The **External LEDs** card estimates 13.6 mA with the 220 Ω resistor.
3. In **Build → Hardware**, find **LED Resistor** and set **Resistance (ohms)** to `1000`. Return to **Test**, run again and pause while D8 is high. The estimate falls to 3 mA.
4. In **Circuit diagram and wiring tools**, select and delete the ground wire between the LED and the Uno. Run again. D8 keeps changing while the LED stays off, and the current row disappears. Reconnect the LED’s ground terminal to Uno GND to restore the reading.

Select the wire between D8 and the resistor to see its live D8 level in the **Wire inspector**. The inspector shows **No digital reading** when the simulator has no digital sample for that pin.

In the **Voltage Divider** starter, select the wire joining the resistors to see the modeled junction voltage relative to GND. In either simulator, **Adjust A0 divider** can apply a temporary change now or queue it for a delay in simulated time. Use **Run** or **Step** to advance that time. **Reset** clears queued changes and restores the project values from **Build → Hardware**.

Keep A0 in **INPUT** mode for the unloaded divider experiment. If the sketch drives A0 as a digital output, the simulator reads the modeled output level and the divider controls are unavailable until the sketch returns A0 to INPUT.

The readout models one Uno output, one series resistor and an LED with a fixed 2 V forward drop. Quick Preview reports current when the sketch drives a digital level. A pin configured as an input can show **HIGH** while the virtual LED stays off and the current row shows **No reading**. Use this exercise to explain why a pin reading and an output drive are different, and how resistance and a complete path to ground affect the LED.

## Device and recovery matrix

| Station | What was exercised in this pass | Pilot decision |
|---|---|---|
| Apple Silicon Mac, full classroom kit | Native Uno compilation, offline project round trip, Quick Preview, and helper recovery. | Run the no-board lesson locally. Keep the full kit together for offline compiled firmware. |
| Desktop Chrome on macOS | Production app with a fresh profile and no sign-in. After the app was cached, an offline reload, keyboard-only editing, Quick Preview and two real sketch downloads worked. | Rehearse with each student profile. Verify any school storage clearing or download policy. |
| Managed Chromebook | Product behavior on a managed ChromeOS device remains untested. Arduino documents Cloud Editor support for the official Uno R3 and an Arduino account workflow. | IT verifies browser storage, downloads, account policy, USB permissions and allowed services on a student account. Transfer the sketch to an approved desktop if local access is blocked. [Arduino Chromebook guidance](https://support.arduino.cc/hc/en-us/articles/360016495639-Use-Arduino-with-Chromebook) |
| Windows or Linux desktop | No student-facing package or classroom USB test on either OS in this pass. | Rehearse project storage, download, exact toolchain, USB port selection and student account permissions before scheduling physical upload. |
| Screen reader | Keyboard behavior was tested in Chrome on macOS. Spoken feedback and braille output remain unverified. | Rehearse the complete lesson with the intended assistive technology. |

**When the helper is blocked**, download the sketch from Upload. It contains the generated C++ and needs no helper. A teacher can open it in Arduino IDE on an approved computer, select Arduino Uno and the identified port, and verify the sketch. Upload there only with the school’s approval for that board. An external IDE upload produces its own result and has no Blocks Lab receipt.

**When browser downloads are blocked**, choose **Upload → View Arduino C++**. Select and copy the sketch into Arduino IDE or an approved text editor.

**When no board is identified**, check the USB data cable and run **Check USB boards** again. A serial entry can belong to another device. If the scan finds a different board, the project retains its target. If several matching boards appear, select the confirmed port under Advanced setup. Keep the sketch when the port identity is uncertain.

## Clean-room comparison

| Published behavior | Decision for this pilot |
|---|---|
| Tinkercad Circuits combines lessons, visual programming and circuit simulation. Autodesk describes simulating Arduino and breadboard components. | Start with the built-in LED and give students a portable sketch before the USB step. [Tinkercad Circuits](https://www.tinkercad.com/circuits) · [Autodesk circuit design overview](https://www.autodesk.com/solutions/circuit-design-software) |
| BlocklyDuino describes generated Arduino code and a local-server/Arduino IDE path to hardware. ArduBlock Studio documents an Arduino CLI dependency for compile and upload. | Expose the helper, compiler, board identity and sketch handoff as separate checks. [BlocklyDuino README](https://github.com/BlocklyDuino/BlocklyDuino) · [ArduBlock Studio README](https://github.com/iagolirapasssos/ArduBlock-Studio) |
| ElectroBlocks pairs Blockly with Arduino simulation. Brickwright documents virtual breadboard measurements, wiring diagnostics, and analog models with component-specific limits. | Compare the blocks-to-simulation workflow with ElectroBlocks and use Brickwright as a reference for showing why an output pin and its attached component can behave differently. [ElectroBlocks](https://github.com/ElectroBlocks/ElectroBlocks) · [Brickwright](https://github.com/CrispStrobe/brickwright) |
| Wokwi documents an Uno based on the ATmega328P with a built-in LED on pin 13. | Label block behavior and compiled HEX simulation separately. Use the physical LED and a verified upload receipt for the hardware observation. [Wokwi Uno reference](https://docs.wokwi.com/parts/wokwi-arduino-uno) |
| Blockly v13 documents built-in keyboard and screen-reader support. This project currently ships Blockly 12.5.1 plus keyboard navigation. | Keep the working dependency for the pilot. Qualify editable custom fields, focus restoration, tooltips and screen-reader output before any upgrade or accessibility claim. [Blockly accessibility](https://blockly.com/accessibility) |

## Evidence

The local screenshot gallery contains the running Mac package at full and compact window sizes. The wrong-board image uses a labeled synthetic detection reply. The no-board scan uses the bundled helper. No physical board was flashed in this pass. [Mac screenshots](../ui-evidence/index.html) · [Keyboard and offline receipt](../ui-evidence/keyboard-offline.log) · [Original exported sketch](../ui-evidence/Blink.ino) · [Edited exported sketch](../ui-evidence/Blink-edited.ino)

## Hosted helper permissions

The public site and the local helper have different jobs. Chrome asks the public site for access to applications on the computer. The helper then independently authenticates its RPC calls and events connection. School administrators should test both stages with the student’s actual policies. [Chrome 142 HTTP permission](https://developer.chrome.com/release-notes/142) · [Chrome 147 WebSocket permission](https://developer.chrome.com/release-notes/147)

On this Mac, Chrome 158 opened the published project in a clean, temporary profile. Choosing **Block** in Chrome’s own prompt denied loopback access and the health request failed. In the same profile, **Site settings → Reset permissions**, a reload, and **Allow** restored HTTP health with status 200. The published frontend then received HTTP 401 on its RPC. Its separate event WebSocket also failed authentication. The public client opens events without the paired-session protocol. In the isolated build, health returned 200, paired status succeeded and the events socket upgraded with HTTP 101 on localhost. Hosted-origin success with the isolated build still needs a compatible hosted client/helper pair. [Published client source](https://github.com/rupayon123/arduino-blocks-lab/blob/main/apps/web/src/agentClient.ts) · [Permission change receipt](../ui-evidence/hosted-reset.log) · [Hosted transport receipt](../ui-evidence/hosted-events.log) · [Local transport receipt](../ui-evidence/local-transports.log)

In local HTTPS testing, Chrome 158 and Playwright Firefox 153 paired with the helper, compiled Blink, and ran the verified firmware. Playwright WebKit 26.5 reached the helper only in the HTTP loopback comparison. In the HTTPS test, the **Compiled firmware** panel offered **Switch to Quick preview**. Blink ran there, and **Upload → Download sketch (.ino)** exported the same C++. Confirm helper access in the actual Safari installation and school browser before planning a lesson around Compiled firmware. [WebKit loopback issue](https://bugs.webkit.org/show_bug.cgi?id=171934)

On a managed machine, IT decides whether the site may use loopback and USB. If policy blocks either, students can continue Quick Preview and download the sketch for the approved station. Makeblock documents a separate direct serial-connection route on ChromeOS for Arduino Uno. That is a comparison point for a future managed-device pilot. [Makeblock direct connection guide](https://support.makeblock.com/hc/en-us/articles/19412317319191-Introduction-to-Direct-Connection-of-mBlock-5-on-the-web)

## Implementation and verification inventory

| Capability | Verified here | Remaining qualification |
|---|---|---|
| Block editing and accessible controls | The student reached Find blocks in two Tabs after **Skip to block editor**. The saved Blink project contains custom blocks `abl_led_write` with `COMPONENT` and `STATE`, and `abl_delay` with `MS`. Exported five blocks, added a sixth, reimported the saved file and recovered five. The generated sketch matched byte for byte. | Blockly 12.5.1 and keyboard-navigation 3.0.5 are pinned in the lockfile. Test the existing fields with a screen reader, then apply this same project round-trip to a separate v13 evaluation. |
| Quick Preview | Blink ran, paused and reset. The board’s D13 monitor displayed On and Off. | Classroom device, student keyboard and assistive technology rehearsal. |
| Compiled Uno execution | The Apple Silicon pilot kit compiled the seven Uno reference projects offline using Arduino CLI 1.5.1, native AVR GCC 15.1.0, Arduino AVR Boards 1.8.8 and the bundled libraries. The simulator ran the resulting Uno HEX images. The keyboard walkthrough separately compiled the exact edited Blink export and measured both D13 half-cycles at about 500 ms. | Qualify the physical Uno upload and LED cadence. Repeat the packaged workflow on the oldest supported macOS release before making a deployment claim for that release. |
| USB discovery | The real helper completed a scan with three unidentified serial entries and no identified board. Busy responses retained the connection and the check could be retried. A separate Mega fixture triggered a wrong-target message and left the port unselected. | Repeat with a named, approved Uno R3 and an actual mismatched board. |
| Physical programming | The implementation requires a matching artifact and runtime proof on the Uno path, local confirmation, and a helper receipt. | The physical upload and observed board LED are pending. A firmware hash, preview trace or USB scan alone cannot certify classroom hardware. |
