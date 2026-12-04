import type { ProjectDocument } from "@abl/block-schema";
import { starterProjects } from "@abl/catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deleteCircuitWire } from "../circuitDocument";
import {
  COMPILER_CONTRACT_VERSION,
  type FirmwareArtifact,
} from "../compilerAdapter";
import type { PreparedFirmwareSimulationSessionConfig } from "./protocol";
import { CompiledUnoFirmwareRuntime } from "./runtime";

type TestTransition = {
  pin: "D5" | "D6";
  cycle: number;
  microseconds: number;
  value: boolean;
};

type Rgb = readonly [red: number, green: number, blue: number];

const UNO_CYCLES_PER_MICROSECOND = 16;
const COMPILED_NEO_PIXEL_HEX = `
:100000000C945E000C9486000C9486000C94860080
:100010000C9486000C9486000C9486000C94860048
:100020000C9486000C9486000C9486000C94860038
:100030000C9486000C9486000C9486000C94860028
:100040000C9468020C9486000C9486000C94860034
:100050000C9486000C9486000C9486000C94860008
:100060000C9486000C9486000000000024002700F9
:100070002A0000000000250028002B0004040404CE
:100080000404040402020202020203030303030342
:10009000010204081020408001020408102001021F
:1000A00004081020000000080002010000030407FB
:1000B0000000000000000000A403B40311241FBED0
:1000C000CFEFD8E0DEBFCDBF21E0A6E0B1E001C0B8
:1000D0001D92AF33B207E1F711E0A0E0B1E0E4E236
:1000E000FAE002C005900D92A630B107D9F710E0F2
:1000F000CDE5D0E004C02197FE010E94D303CC35AA
:10010000D107C9F70E940E030C9405050C9400005A
:1001100090E0FC01EC55FF4F2491FC01E057FF4FAC
:100120003491FC01E458FF4FE491EE23B9F022230F
:1001300039F02330F1F098F4213009F1223019F12F
:10014000F0E0EE0FFF1FEE58FF4FA591B4918FB76F
:10015000F894EC9130953E233C938FBF089527305F
:10016000A9F02830C9F0243059F7809180008F7DA4
:1001700003C0809180008F7780938000E1CF84B5A9
:100180008F7784BDDDCF84B58F7DFBCF8091B000AC
:100190008F778093B000D4CF8091B0008F7DF9CF5E
:1001A000CF93DF9390E0FC01E057FF4F24918458F8
:1001B0009F4FFC0184918823D1F090E0880F991F14
:1001C000FC01E859FF4FA591B491FC01EE58FF4F97
:1001D000C591D49161110EC09FB7F8948C91E22F14
:1001E000E0958E238C932881E223E8839FBFDF91E3
:1001F000CF9108958FB7F894EC91E22BEC938FBFD9
:10020000F6CF3FB7F8948091370190913801A091D3
:100210003901B0913A0126B5A89B05C02F3F19F0CE
:100220000196A11DB11D3FBFBA2FA92F982F882776
:10023000BC01CD01620F711D811D911D42E0660F51
:10024000771F881F991F4A95D1F708958F929F9223
:10025000AF92BF92CF92DF92EF92FF92CF93DF9354
:10026000FC014A01AA24BB24C32ED42EE52EFF2470
:10027000DC2DC22F8085982D882391F0C82FD0E0E7
:10028000C89DD001C99DB00DD89DB00D11249B2FE4
:100290008C9D60011124DD2D829F90011124C32FBC
:1002A000A685218532858385A81321C0AB01440F23
:1002B000551F640F751F620F731FA385A60FB72FFD
:1002C000B11D9C93A485A60FB72FB11DDC93858526
:1002D000680F711DFB01C083DF91CF91FF90EF90FC
:1002E000DF90CF90BF90AF909F908F900895660F52
:1002F000771F660F771F620F731FA60FB72FB11DF1
:100300001C92DBCFCF92DF92EF92FF920F931F935D
:10031000CF93DF93CDB7DEB729970FB6F894DEBF42
:100320000FBECDBF8C010E940101D8011F96CD9058
:10033000DD90ED90FC9052976C157D058E059F0524
:1003400028F4F8016787708B818B928BD8011F96F8
:10035000CD90DD90ED90FC9052976C197D098E093F
:100360009F096C32714081059105E8F2F894F8011B
:10037000848195819A8389830184F285E02D7F01B0
:100380002FEFE21AF20A80818F83D8019C91539655
:10039000ED91FC91549755968C91992309F448C09E
:1003A0009081982B9887908180958923898789856A
:1003B0008B8388E08C83588569854F813C812B81B4
:1003C00089819A81D701508347FD252F3A95208353
:1003D000262F39F0441F00C000006083000000C0D9
:1003E000F2CF38E04D9160830000019761F7D801AA
:1003F0005496FC93EE9353974F833C832B839A83BD
:10040000898378940E940101F8016787708B818B42
:10041000928B29960FB6F894DEBF0FBECDBFDF9149
:10042000CF911F910F91FF90EF90DF90CF900895A3
:100430009081982B988790818095892389878985D9
:100440008D8388E08E83588569854F813E812D811B
:1004500089819A81D701508347FD252F00C000C0B4
:10046000208300C000C000C000C000C06083000046
:10047000262F3A9541F0441F000000C000C000C084
:1004800000C000C0E8CF38E04D9100C0608300C0DC
:10049000019709F7D8015496FC93EE9353974F8335
:1004A0003E832D83ACCFCF93DF93EC018E819F8170
:1004B00097FD0BC061E00E94D0008E810E948800F1
:1004C00081E08983DF91CF910895198280E0FACF8E
:1004D0001F920F920FB60F9211242F933F938F9379
:1004E0009F93AF93BF938091330190913401A0917A
:1004F0003501B09136013091320123E0230F2D37C1
:1005000058F50196A11DB11D20933201809333014E
:1005100090933401A0933501B09336018091370157
:1005200090913801A0913901B0913A010196A11D35
:10053000B11D8093370190933801A0933901B09396
:100540003A01BF91AF919F918F913F912F910F9061
:100550000FBE0F901F90189526E8230F0296A11D3D
:10056000B11DD2CFCF92DF92EF92FF920F931F93E4
:10057000CF93DF93EC016B01F42EE52E19821886E0
:100580001F86188A198A1A8A81E08E878B871C86B3
:1005900092E09D8788838B01000F111F060F171FA4
:1005A0001D830C83C8010E94D9039A87898700970D
:1005B00081F1A80170E060E00E94FE04DB82CA8243
:1005C000FE82EF828981882339F061E08F2D0E94BD
:1005D000D0008F2D0E9488008F2D9E2DFC01E458A5
:1005E000FF4FE491F0E0EE0FFF1FEE58FF4F259113
:1005F00034913C8B2B8BFC01E057FF4FE491ED8B4A
:10060000DF91CF911F910F91FF90EF90DF90CF90EE
:1006100008951D821C821B821A82D2CF789484B5E1
:10062000826084BD84B5816084BD85B5826085BDEE
:1006300085B5816085BD80916E00816080936E007C
:10064000109281008091810082608093810080916E
:10065000810081608093810080918000816080931F
:1006600080008091B10084608093B1008091B000DF
:1006700081608093B00080917A00846080937A00DA
:1006800080917A00826080937A0080917A00816004
:1006900080937A0080917A00806880937A0010922B
:1006A000C1008CE191E00E94530286E091E00E943B
:1006B000530280911E0190911F01892B51F026E574
:1006C00034E342E150E070E060E08CE191E00E94B0
:1006D000260180911E0190911F01029750F023EC9A
:1006E0003AE545EA50E061E070E08CE191E00E947B
:1006F00026018091250190912601892B21F08CE122
:1007000091E00E9482018091080190910901892B5A
:1007100051F021EF30E847E050E070E060E086E023
:1007200091E00E94260180910F0190911001892B88
:1007300021F086E091E00E948201C0E0D0E02097A5
:10074000F1F30E940000FBCF45E050E062E070E072
:100750008CE191E00E94B20246E050E061E070E07E
:1007600086E091E00C94B20280910F01909110010B
:100770000E94750480910C0190910D0197FD03C0BA
:1007800060E00E94D00080912501909126010E9496
:100790007504809122019091230197FD03C060E0D0
:1007A0000C94D0000895EE0FFF1F0590F491E02DFA
:1007B00009940F931F93CF93DF938230910510F428
:1007C00082E090E0E0913D01F0913E0130E020E0D8
:1007D000B0E0A0E0309799F42115310509F44AC042
:1007E000281B390B24303105D8F58A819B8161158E
:1007F000710589F1FB0193838283FE0111C0408161
:1008000051810281138148175907E0F048175907B1
:1008100099F4109761F012960C93129713961C930B
:100820003296CF01DF91CF911F910F9108950093E0
:100830003D0110933E01F4CF2115310551F04217CF
:10084000530738F0A901DB019A01BD01DF01F8016E
:10085000C1CFEF01F9CF90933E0180933D01CDCF01
:10086000FE01E20FF31F81939193225031093983E6
:100870002883D7CF20913B0130913C01232B41F4B9
:10088000209102013091030130933C0120933B0100
:1008900020910001309101012115310541F42DB75E
:1008A0003EB74091040150910501241B350BE091A6
:1008B0003B01F0913C01E217F307A0F42E1B3F0B24
:1008C0002817390778F0AC014E5F5F4F24173507C2
:1008D00048F04E0F5F1F50933C0140933B018193C2
:1008E00091939FCFF0E0E0E09CCFCF93DF93009710
:1008F000E9F0FC01329713821282A0913D01B09180
:100900003E01ED0130E020E01097A1F4208131811B
:10091000820F931F20913B0130913C01281739072A
:1009200009F061C0F0933C01E0933B01DF91CF916E
:100930000895EA01CE17DF07E8F54A815B819E0141
:1009400041155105B1F7E901FB83EA8349915991BA
:10095000C40FD51FEC17FD0761F4808191810296C9
:10096000840F951FE90199838883828193819B83FA
:100970008A83F0E0E0E012968D919C9113970097A6
:10098000B9F52D913C911197CD010296820F931FDD
:1009900020913B0130913C012817390739F63097F7
:1009A00051F510923E0110923D01B0933C01A0938D
:1009B0003B01BCCFD383C28340815181840F951FFB
:1009C000C817D90761F44E5F5F4F88819981480F3E
:1009D000591F518340838A819B8193838283211590
:1009E000310509F0B0CFF0933E01E0933D019ECF79
:1009F000FD01DC01C0CF13821282D7CFDC0101C020
:100A00006D9341505040E0F7089510E0CDE5D0E0FF
:100A100004C0FE010E94D3032196CE35D107C9F749
:040A2000F894FFCF78
:060A240000003F0180000C
:00000001FF
`;

/**
 * Captured from Adafruit_NeoPixel 1.15.5 compiled for arduino:avr:uno and
 * executed by the installed AVR8js 0.21.0 runtime: each 800 kHz bit starts 20
 * cycles after the prior bit, with the falling edge at +5 cycles for zero and
 * +13 cycles for one. Optional +/-1 cycle offsets exercise instruction-boundary
 * tolerance without accepting timings that overlap the two pulse classes.
 */
function compiledFrameTransitions(
  pin: TestTransition["pin"],
  firstRiseCycle: number,
  pixels: readonly Rgb[],
  jitter = false,
): TestTransition[] {
  const bytes = pixels.flatMap(([red, green, blue]) => [green, red, blue]);
  const bits = bytes.flatMap((byte) =>
    Array.from({ length: 8 }, (_, bit) =>
      (byte & (0x80 >> bit)) === 0 ? 0 : 1,
    ),
  );
  let riseCycle = firstRiseCycle;
  return bits.flatMap((bit, index) => {
    const highJitter = jitter ? ([-1, 0, 1][index % 3] ?? 0) : 0;
    const periodJitter = jitter ? ([1, 0, -1][index % 3] ?? 0) : 0;
    const highCycles = (bit === 0 ? 5 : 13) + highJitter;
    const transitions: TestTransition[] = [
      {
        pin,
        cycle: riseCycle,
        microseconds: riseCycle / UNO_CYCLES_PER_MICROSECOND,
        value: true,
      },
      {
        pin,
        cycle: riseCycle + highCycles,
        microseconds: (riseCycle + highCycles) / UNO_CYCLES_PER_MICROSECOND,
        value: false,
      },
    ];
    riseCycle += 20 + periodJitter;
    return transitions;
  });
}

const firstStripFrame = compiledFrameTransitions("D5", 6_018, [
  [0x12, 0x34, 0x56],
  [0xa5, 0x5a, 0xc3],
]);
const secondStripFrame = compiledFrameTransitions("D6", 7_396, [
  [0x07, 0x80, 0xf1],
]);
const incompleteFrame = compiledFrameTransitions("D5", 18_000, [
  [0xff, 0x00, 0xff],
]);
const noisyPulse: TestTransition[] = [
  { pin: "D5", cycle: 25_000, microseconds: 1_562.5, value: true },
  { pin: "D5", cycle: 25_005, microseconds: 1_562.8125, value: false },
  // A 35-cycle bit period is not an 800 kHz WS2812 bit.
  { pin: "D5", cycle: 25_035, microseconds: 1_564.6875, value: true },
  { pin: "D5", cycle: 25_048, microseconds: 1_565.5, value: false },
];
const recoveredFrame = compiledFrameTransitions(
  "D5",
  31_000,
  [
    [0x01, 0x23, 0x45],
    [0x67, 0x89, 0xab],
  ],
  true,
);
const maximumBoundedFramePixels: Rgb[] = Array.from(
  { length: 64 },
  (_, index) => [index, 255 - index, (index * 17) & 0xff],
);
const maximumBoundedFrame = compiledFrameTransitions(
  "D5",
  50_000,
  maximumBoundedFramePixels,
);

const pulseTimeline = [
  ...firstStripFrame,
  ...secondStripFrame,
  ...incompleteFrame,
  ...noisyPulse,
  ...recoveredFrame,
  ...maximumBoundedFrame,
].sort((left, right) => left.cycle - right.cycle);

vi.mock("@abl/avr-simulator", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@abl/avr-simulator")>();

  class NeoPixelFixtureFirmwareRuntime {
    private readonly real:
      InstanceType<typeof actual.UnoFirmwareRuntime> | undefined;
    private timeUs = 0;

    constructor(intelHex: string) {
      this.real =
        intelHex === ":00000001FF\n"
          ? undefined
          : new actual.UnoFirmwareRuntime(intelHex);
    }

    reset() {
      if (this.real) return this.real.reset();
      this.timeUs = 0;
      return this.snapshot();
    }

    advanceMicroseconds(durationUs: number) {
      if (this.real) return this.real.advanceMicroseconds(durationUs);
      this.timeUs += durationUs;
      return this.snapshot();
    }

    scheduleDigitalInput(atUs: number, pin: string, value: boolean) {
      this.real?.scheduleDigitalInput(atUs, pin, value);
    }

    scheduleAnalogInput(atUs: number, pin: string, value: number) {
      this.real?.scheduleAnalogInput(atUs, pin, value);
    }

    snapshot() {
      if (this.real) return this.real.snapshot();
      const cycles = this.timeUs * UNO_CYCLES_PER_MICROSECOND;
      const transitions = pulseTimeline.filter(
        (transition) => transition.cycle <= cycles,
      );
      const pinValue = (pin: TestTransition["pin"]) =>
        [...transitions].reverse().find((transition) => transition.pin === pin)
          ?.value ?? false;

      return {
        cycles,
        virtualTimeUs: this.timeUs,
        digitalPins: {
          D5: { mode: "output" as const, value: pinValue("D5") },
          D6: { mode: "output" as const, value: pinValue("D6") },
        },
        analogInputs: {},
        serialLog: [],
        transitions,
        partialSerialLine: "",
        droppedEvents: 0,
      };
    }
  }

  return { ...actual, UnoFirmwareRuntime: NeoPixelFixtureFirmwareRuntime };
});

function neoPixelComponent(id: string, signal: number, count: number) {
  return {
    id,
    componentId: "neopixel-strip",
    label: id,
    pins: { signal, count },
  };
}

function session(
  useCompiledHex = false,
  firstStripCount = 2,
): PreparedFirmwareSimulationSessionConfig {
  const components = [
    neoPixelComponent("strip-a", 5, firstStripCount),
    neoPixelComponent("strip-b", 6, 1),
  ];
  const project: ProjectDocument = {
    schemaVersion: "2.0.0",
    name: "Compiled NeoPixel pulses",
    boardId: "arduino-uno",
    components,
    program: [],
    simulationState: {
      componentState: Object.fromEntries(
        components.map((component) => [
          component.id,
          { NEOPIXEL: "rgb(9, 9, 9)", NEOPIXELPIXELS: "#090909" },
        ]),
      ),
    },
  };
  const sourceHash = "fixture-source-hash";
  const artifact: FirmwareArtifact = {
    contractVersion: COMPILER_CONTRACT_VERSION,
    requestId: "neopixel-pulse-fixture",
    format: "intel-hex",
    intelHex: useCompiledHex ? COMPILED_NEO_PIXEL_HEX : ":00000001FF\n",
    diagnostics: [],
    manifest: {
      sourceHash,
      fqbn: "arduino:avr:uno",
      toolchainProfile: "arduino-avr-1.8.8",
      compiler: "avr-g++",
      compilerVersion: "7.3.0-atmel3.6.1",
      core: "arduino:avr",
      coreVersion: "1.8.8",
      libraryVersions: { "Adafruit NeoPixel": "1.15.5" },
    },
  };
  return { project, artifact, expectedSourceHash: sourceHash };
}

describe("compiled Uno NeoPixel pulse state", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(["neopixel-power-wire", "neopixel-ground-wire", "neopixel-data-wire"])("does not decode D5 pulses with %s open", (wire) => {
    const fixture = session(true);
    const project = starterProjects.neopixelAnimation;
    const strip = project.components.find((component) => component.componentId === "neopixel-strip")!;
    const wired = { ...project, components: [{ ...strip, pins: { ...strip.pins, count: 2 } }] };
    const disconnected = deleteCircuitWire(wired, wire);
    const runtime = new CompiledUnoFirmwareRuntime({ ...fixture, project: disconnected }, "main-thread");
    runtime.run();
    const snapshot = runtime.advanceMicroseconds(736);
    expect(snapshot.pinTransitions?.some((edge) => edge.pin === "D5")).toBe(true);
    expect(snapshot.componentState[strip.id]).not.toHaveProperty("neopixelPixels");
  });

  it("decodes complete GRB frames with multiple pixels only after the reset latch", () => {
    const runtime = new CompiledUnoFirmwareRuntime(
      session(true),
      "main-thread",
    );

    expect(runtime.snapshot().componentState["strip-a"]).not.toHaveProperty(
      "neopixel",
    );
    runtime.run();
    const beforeLatch = runtime.advanceMicroseconds(735);
    expect(beforeLatch.componentState["strip-a"]).not.toHaveProperty(
      "neopixel",
    );

    const latched = runtime.advanceMicroseconds(1);
    expect(latched.componentState["strip-a"]).toMatchObject({
      neopixel: "rgb(18, 52, 86)",
      neopixelPixels: "#123456,#A55AC3",
    });
  });

  it("tracks strips on separate GPIO pins independently", () => {
    const runtime = new CompiledUnoFirmwareRuntime(
      session(true),
      "main-thread",
    );
    runtime.run();
    const firstLatched = runtime.advanceMicroseconds(736);
    expect(firstLatched.componentState["strip-a"]?.neopixelPixels).toBe(
      "#123456,#A55AC3",
    );
    expect(firstLatched.componentState["strip-b"]).not.toHaveProperty(
      "neopixel",
    );

    const bothLatched = runtime.advanceMicroseconds(56);
    expect(bothLatched.componentState["strip-a"]?.neopixelPixels).toBe(
      "#123456,#A55AC3",
    );
    expect(bothLatched.componentState["strip-b"]).toMatchObject({
      neopixel: "rgb(7, 128, 241)",
      neopixelPixels: "#0780F1",
    });
  });

  it("preserves the last complete frame across incomplete and noisy pulse groups, then resynchronizes", () => {
    const runtime = new CompiledUnoFirmwareRuntime(session(), "main-thread");
    runtime.run();
    expect(
      runtime.advanceMicroseconds(792).componentState["strip-a"]
        ?.neopixelPixels,
    ).toBe("#123456,#A55AC3");

    expect(
      runtime.advanceMicroseconds(708).componentState["strip-a"]
        ?.neopixelPixels,
    ).toBe("#123456,#A55AC3");
    expect(
      runtime.advanceMicroseconds(400).componentState["strip-a"]
        ?.neopixelPixels,
    ).toBe("#123456,#A55AC3");

    const recovered = runtime.advanceMicroseconds(400);
    expect(recovered.componentState["strip-a"]).toMatchObject({
      neopixel: "rgb(1, 35, 69)",
      neopixelPixels: "#012345,#6789AB",
    });
  });

  it("clears completed and partial NeoPixel state on reset and replays deterministically", () => {
    const runtime = new CompiledUnoFirmwareRuntime(
      session(true),
      "main-thread",
    );
    runtime.run();
    expect(
      runtime.advanceMicroseconds(792).componentState["strip-a"]?.neopixel,
    ).toBe("rgb(18, 52, 86)");

    const reset = runtime.reset();
    expect(reset.running).toBe(false);
    expect(reset.componentState["strip-a"]).not.toHaveProperty("neopixel");
    expect(reset.componentState["strip-a"]).not.toHaveProperty(
      "neopixelPixels",
    );

    runtime.run();
    expect(
      runtime.advanceMicroseconds(735).componentState["strip-a"],
    ).not.toHaveProperty("neopixel");
    expect(
      runtime.advanceMicroseconds(1).componentState["strip-a"]?.neopixelPixels,
    ).toBe("#123456,#A55AC3");
  });

  it("bounds decoded frame memory and serialized state to the visual strip maximum", () => {
    const runtime = new CompiledUnoFirmwareRuntime(
      session(false, 64),
      "main-thread",
    );
    runtime.run();
    const frame =
      runtime.advanceMicroseconds(5_400).componentState["strip-a"]
        ?.neopixelPixels;

    expect(typeof frame).toBe("string");
    if (typeof frame !== "string") {
      throw new Error("Expected a serialized NeoPixel frame");
    }
    expect(frame.split(",")).toHaveLength(64);
    expect(frame).toHaveLength(511);
    expect(frame.startsWith("#00FF00,#01FE11")).toBe(true);
    expect(frame.endsWith("#3FC02F")).toBe(true);
  });
});
