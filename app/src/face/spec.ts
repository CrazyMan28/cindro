/**
 * The living bot face, as one spec shared with Core: `design/face-spec.json` (Core's
 * `face_state` follows its `truthfulStates`, and `design/face-fixtures.json` pins its motion).
 * This is bot identity and behaviour, not look: the app's colours, type and motion tokens
 * stay in `app/design/` (Rule 0).
 */
import raw from "../../../design/face-spec.json" with { type: "json" };

export type Pair = readonly [number, number];
export type Curve = readonly [number, number, number, number];

export interface Frame {
  readonly t: number;
  readonly tx?: number;
  readonly ty?: number;
  readonly sx?: number;
  readonly sy?: number;
  readonly rot?: number;
}

export interface Loop {
  readonly ms: number;
  readonly tempo?: boolean;
  readonly once?: boolean;
  readonly frames: readonly Frame[];
  readonly curve: Curve;
}

export interface Trick {
  readonly ms: number;
  readonly frames?: readonly Frame[];
  readonly same?: TrickName;
  readonly repeat?: number;
  readonly pivot?: Pair;
  /** The layer the trick moves: the whole face (react, default) or just the eyes and mouth (look). */
  readonly layer?: "react" | "look";
  readonly curve: Curve;
}

export type StateName =
  | "idle" | "listening" | "thinking" | "talking" | "working" | "happy" | "surprised"
  | "blocked" | "alert" | "sleeping" | "offline" | "approval" | "using_tool";
export type BodyName = "blob" | "star" | "flower" | "drop" | "circle" | "cloud" | "clover";
export type PersonalityName = "calm" | "zippy" | "curious" | "dramatic" | "shy" | "bouncy" | "steady";
export type TrickName =
  | "hop" | "hop2" | "bigjump" | "spin" | "wiggle" | "tilt" | "squish" | "nod" | "peek"
  | "zoom" | "swoon" | "scan" | "breathe" | "love" | "blush" | "wink" | "dizzy";
export type Expression = "normal" | "happy" | "sleep" | "wide" | "wink" | "love" | "dizzy";

export interface PathBody { readonly path: string; readonly strokeRound: number }
export interface CircleBody { readonly circles: readonly (readonly [number, number, number])[] }
export type Body = PathBody | CircleBody;
type Circle = readonly [number, number, number];
type Ellipse4 = readonly [number, number, number, number];
interface Badge { readonly badge: Circle; readonly color: string; readonly glyph: string }

export interface FaceSpec {
  readonly viewBox: Ellipse4;
  readonly bodies: Readonly<Record<"blob" | "star" | "flower" | "drop", PathBody> & Record<"circle" | "cloud" | "clover", CircleBody>>;
  readonly bodyAliases: Readonly<Record<string, BodyName>>;
  readonly decor: {
    readonly shine: { cx: number; cy: number; rx: number; ry: number; rotate: number; opacity: number };
    readonly shadow: { cx: number; cy: number; rx: number; ry: number; opacity: number };
  };
  readonly personalities: Readonly<Record<PersonalityName, { readonly tempo: number; readonly tricks: readonly TrickName[]; readonly label: string }>>;
  readonly tapTricks: readonly TrickName[];
  readonly timers: {
    readonly blinkMs: Pair;
    readonly blinkCloseMs: number;
    readonly doubleBlinkChance: number;
    readonly doubleBlinkGapMs: number;
    readonly glanceMs: Pair;
    readonly glanceRange: Pair;
    readonly trickMs: Pair;
    readonly trickDurationMs: number;
    readonly tapTrickDurationMs: number;
    readonly trickStates: readonly StateName[];
    readonly minLiveSizePx: number;
    readonly minDecorSizePx: number;
  };
  readonly states: readonly StateName[];
  readonly stateLabels: Readonly<Record<StateName, string>>;
  readonly truthfulStates: { readonly rules: readonly { readonly when: string; readonly state: StateName }[] };
  readonly expressions: {
    readonly happy: { readonly arcs: readonly string[] };
    readonly sleep: { readonly arcs: readonly string[] };
    readonly wide: { readonly circles: readonly Circle[]; readonly glints: readonly Circle[] };
    readonly wink: { readonly rightArc: string };
    readonly love: { readonly hearts: readonly string[]; readonly beatMs: number };
    readonly dizzy: { readonly rings: readonly Circle[]; readonly spinMs: number };
    readonly mouth: { readonly talking: { readonly ellipse: Ellipse4; readonly flapMs: number }; readonly smile: string; readonly wide: { readonly ellipse: Ellipse4 } };
    readonly brows: { readonly blocked: readonly string[] };
    readonly blush: { readonly ellipses: readonly Ellipse4[]; readonly opacity: number };
    readonly thinkingLook: Pair;
  };
  readonly stateDecor: {
    readonly working: { readonly orbit: readonly Circle[]; readonly center: Pair; readonly spinMs: number };
    readonly using_tool: { readonly orbit: readonly Circle[]; readonly center: Pair; readonly spinMs: number };
    readonly thinking: { readonly dots: readonly Circle[]; readonly staggerMs: number; readonly cycleMs: number };
    readonly listening: { readonly waves: readonly string[]; readonly cycleMs: number; readonly staggerMs: number };
    readonly sleeping: { readonly zz: readonly Pair[]; readonly cycleMs: number };
    readonly blocked: Badge;
    readonly alert: Badge;
    readonly approval: Badge;
    readonly offline: { readonly grayscale: number; readonly brightness: number; readonly opacity: number };
  };
  readonly layers: { readonly pivot: Pair };
  readonly stateLoops: Readonly<Record<StateName, Loop>>;
  /** Every trick has frames except `hop2`, which borrows hop's (`same`). */
  readonly tricks: Readonly<Record<Exclude<TrickName, "hop2">, Trick & { readonly frames: readonly Frame[] }> & { readonly hop2: Trick }>;
  readonly interaction: {
    readonly hoverSquash: { readonly sx: number; readonly sy: number; readonly ms: number };
    readonly press: { readonly sx: number; readonly sy: number; readonly ms: number };
    readonly pointerTrack: { readonly x: number; readonly y: number };
    readonly lookTransitionMs: number;
  };
  readonly motionModel: { readonly defaults: { readonly tx: number; readonly ty: number; readonly sx: number; readonly sy: number; readonly rot: number } };
  readonly details: {
    readonly blinkScaleY: number;
    readonly blinkMs: number;
    readonly eyeNormal: { readonly rx: number; readonly ry: number; readonly at: readonly Pair[]; readonly cy: number; readonly glint: { readonly dx: number; readonly cy: number; readonly r: number; readonly opacity: number } };
    readonly arcStroke: number;
    readonly arcStrokeThin: number;
    readonly mouthFlap: Pair;
    readonly heartBeatScale: number;
    readonly dizzyDash: number;
    readonly dizzyStroke: number;
    readonly orbitOpacity: number;
    readonly edge: { readonly stroke: number; readonly opacity: number };
    readonly dotOpacity: Pair;
    readonly dotCurve: Curve;
    readonly wave: { readonly stroke: number; readonly peakAt: number; readonly peak: number; readonly dx: Pair; readonly curve: Curve };
    readonly zz: { readonly size: number; readonly peakAt: number; readonly peak: number; readonly drift: Pair; readonly curve: Curve };
    readonly zzStaggerMs: number;
    readonly badgeStroke: number;
    readonly badgeGlyph: { readonly size: number; readonly baseline: number };
    readonly badgeMinPx: number;
    readonly lookCurve: Curve;
    readonly hoverCurve: Curve;
    readonly pressCurve: Curve;
    readonly blinkCurve: Curve;
    readonly mouthCurve: Curve;
    readonly heartCurve: Curve;
  };
}

export const faceSpec = raw as unknown as FaceSpec;
