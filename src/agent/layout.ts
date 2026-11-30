/**
 * Layouts for the agent CLI: the JSON shapes a caller may write, share codes and links, pictures.
 *
 * A layout is one plot: plants that stand there ("inputs") and empty cells labelled with the
 * mutation expected to spawn there ("targets"). The site carries it as a share code
 * (utilities/designEncoding.ts). Cells are [row, col], both 0..9, row 0 at the top; a plant or
 * target larger than 1 x 1 is named once, by its top-left cell.
 */
import { decodeDesign, encodeDesign, extractLayoutCode, GROUND_TYPES, type GroundTile, type GroundType } from "../utilities/designEncoding";
import { layoutFromDecoded } from "../simulator/share/layoutFromShare";
import { transformLayout, type LayoutTransform } from "../utilities/layoutTransform";
import { SHARE_BASE_URL } from "../utilities/shareLink";
import { CliError, data, isRecord, kindId, mutationId, readInput, SITE_URL, type Ctx } from "./core";

export type Cell = [number, number];

/** The form the CLI prints and accepts: kinds mapped to their cells. */
export interface LayoutJson {
  inputs: Record<string, Cell[]>;
  targets: Record<string, Cell[]>;
  /** Painted ground on cells nothing stands on (a plant or target brings its own ground). */
  ground?: { ground: string; row: number; col: number }[];
}

/**
 * The other form a caller may write: ten strings of ten characters and a legend. "." is empty; a
 * legend letter is a plant (legend value = kind id) or, when the value starts with "target:" or
 * the letter is upper case and the kind is a mutation listed under `targets`, a target.
 * A kind larger than 1 x 1 may be drawn as its top-left cell only or with every cell filled.
 */
export interface PictureJson {
  rows: string[];
  /** letter -> kind id for plants. */
  inputs?: Record<string, string>;
  /** letter -> mutation id for target cells. */
  targets?: Record<string, string>;
}

const sizeOf = (kind: string): number => data.crops[kind]?.size ?? data.mutations[kind]?.size ?? 1;

const sortCells = (cells: Cell[]): Cell[] => [...cells].sort((a, b) => a[0] - b[0] || a[1] - b[1]);

/** Share code (or any link carrying one) -> layout. Throws a CliError for a bad code. */
export function decodeLayout(codeOrLink: string): LayoutJson {
  const code = extractLayoutCode(codeOrLink);
  let decoded;
  try {
    decoded = decodeDesign(code);
  } catch (e) {
    const why = e instanceof Error ? e.message.replace(/^Failed to decode design: /, "") : String(e);
    // A truncated code fails inside the decompressor or the parser with a message that means nothing to a reader.
    const asId = code.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (data.mutations[asId]) {
      throw new CliError(`"${code}" is a mutation, not a layout.`, { hint: `For the catalog's layout of it: "data layouts --save ${asId}=${asId}.flows.json", then pass that file (with --plots 3 for three plots). "data layouts" lists the codes.` });
    }
    const readable = /^(Invalid format|Invalid grid|Invalid ground|Unknown ground)/.test(why) ? why : "it does not decode";
    const shown = code.length > 60 ? `${code.slice(0, 40)}...` : code;
    throw new CliError(`"${shown}" is not a layout code or link (${readable}). A code that was cut short or mistyped looks like this.`, {
      hint: `A layout is the whole "layout=" part of a Designer link, the end of an api.skyshards.com/share/ link, or a layout JSON file. Copy it again in full.`,
    });
  }
  const out: LayoutJson = { inputs: {}, targets: {} };
  for (const p of decoded.inputs) (out.inputs[p.cropId] ??= []).push(p.position);
  for (const t of decoded.targets) (out.targets[t.cropId] ??= []).push(t.position);
  for (const k of Object.keys(out.inputs)) out.inputs[k] = sortCells(out.inputs[k]);
  for (const k of Object.keys(out.targets)) out.targets[k] = sortCells(out.targets[k]);
  if (decoded.groundTiles.length) out.ground = decoded.groundTiles.map((g) => ({ ground: g.ground, row: g.position[0], col: g.position[1] }));
  return out;
}

function readCells(raw: unknown, where: string): Cell[] {
  if (!Array.isArray(raw)) throw new CliError(`${where} must be a list of [row, col] cells.`);
  return raw.map((c, i) => {
    if (!Array.isArray(c) || c.length !== 2 || !Number.isInteger(c[0]) || !Number.isInteger(c[1])) throw new CliError(`${where}[${i}] must be [row, col] with whole numbers.`);
    return [c[0] as number, c[1] as number] as Cell;
  });
}

function fromPicture(p: PictureJson): LayoutJson {
  if (!Array.isArray(p.rows) || p.rows.length !== 10 || p.rows.some((r) => typeof r !== "string")) throw new CliError(`"rows" must be 10 strings (one per plot row, top first).`);
  const rows = p.rows.map((r) => r.replace(/\s+/g, ""));
  rows.forEach((r, i) => {
    if (r.length !== 10) throw new CliError(`Row ${i} has ${r.length} cells; a plot row has 10. Use "." for an empty cell.`);
  });
  const inputsLegend = isRecord(p.inputs) ? (p.inputs as Record<string, unknown>) : {};
  const targetsLegend = isRecord(p.targets) ? (p.targets as Record<string, unknown>) : {};
  for (const key of [...Object.keys(inputsLegend), ...Object.keys(targetsLegend)]) {
    if (key.length !== 1 || key === ".") throw new CliError(`Legend key "${key}" must be one character other than ".".`);
  }
  for (const key of Object.keys(inputsLegend)) if (key in targetsLegend) throw new CliError(`Legend character "${key}" is used for both a plant and a target.`);
  const out: LayoutJson = { inputs: {}, targets: {} };
  const covered = new Map<string, string>();
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 10; c++) {
      const ch = rows[r][c];
      if (ch === ".") continue;
      const isTarget = ch in targetsLegend;
      const rawKind = isTarget ? targetsLegend[ch] : inputsLegend[ch];
      if (typeof rawKind !== "string") throw new CliError(`Row ${r}, col ${c}: "${ch}" is not in the legend ("inputs" or "targets").`);
      const kind = isTarget ? mutationId(rawKind) : kindId(rawKind);
      const tag = `${isTarget ? "T" : "I"}:${kind}`;
      const key = `${r},${c}`;
      if (covered.has(key)) {
        if (covered.get(key) !== tag) throw new CliError(`Row ${r}, col ${c}: "${ch}" sits inside the ${sizeOf(covered.get(key)!.slice(2))} x ${sizeOf(covered.get(key)!.slice(2))} ${covered.get(key)!.slice(2)} anchored above or left of it.`);
        continue;
      }
      const size = sizeOf(kind);
      for (let dr = 0; dr < size; dr++) for (let dc = 0; dc < size; dc++) covered.set(`${r + dr},${c + dc}`, tag);
      ((isTarget ? out.targets : out.inputs)[kind] ??= []).push([r, c]);
    }
  }
  return out;
}

/** A layout from parsed JSON in either form; kind names are normalised to ids. */
export function layoutFromJson(raw: unknown): LayoutJson {
  if (!isRecord(raw)) throw new CliError("A layout JSON must be an object.");
  if ("rows" in raw) return fromPicture(raw as unknown as PictureJson);
  // A flows-file step layout: { code } or the engine's { plants, slots }.
  if (typeof raw.code === "string") return decodeLayout(raw.code);
  // A result this tool wrote ("solve --out", "layout show --cells --out"): the layout is inside it.
  if (isRecord(raw.layout) && !("inputs" in raw) && !("rows" in raw)) return layoutFromJson(raw.layout);
  if (Array.isArray(raw.plants) || Array.isArray(raw.slots)) {
    const out: LayoutJson = { inputs: {}, targets: {} };
    for (const p of (raw.plants ?? []) as { kindId: string; row: number; col: number }[]) (out.inputs[kindId(String(p.kindId))] ??= []).push([p.row, p.col]);
    for (const s of (raw.slots ?? []) as { mutationId: string; row: number; col: number }[]) (out.targets[mutationId(String(s.mutationId))] ??= []).push([s.row, s.col]);
    if (Array.isArray(raw.groundTiles) && raw.groundTiles.length) out.ground = raw.groundTiles as LayoutJson["ground"];
    return out;
  }
  if (Array.isArray(raw.plots) || (isRecord(raw.payload) && Array.isArray(raw.payload.plots))) {
    throw new CliError("This is a flows file (it has plots and steps), and this command takes one layout.", {
      hint: `"check FILE" and "run FILE" take a flows file; "flows show FILE --step PLOT:STEP" prints one step's layout and its code.`,
    });
  }
  if (!isRecord(raw.inputs) && !isRecord(raw.targets)) {
    throw new CliError(`A layout JSON needs "inputs" and "targets" (kind -> [[row, col], ...]), or "rows" with a legend.`, { hint: `Run "help layout" for both forms.` });
  }
  const out: LayoutJson = { inputs: {}, targets: {} };
  for (const [k, cells] of Object.entries((raw.inputs ?? {}) as Record<string, unknown>)) {
    const id = kindId(k);
    out.inputs[id] = [...(out.inputs[id] ?? []), ...readCells(cells, `inputs.${k}`)];
  }
  for (const [k, cells] of Object.entries((raw.targets ?? {}) as Record<string, unknown>)) {
    const id = mutationId(k);
    out.targets[id] = [...(out.targets[id] ?? []), ...readCells(cells, `targets.${k}`)];
  }
  if (Array.isArray(raw.ground) && raw.ground.length) {
    out.ground = raw.ground.map((g, i) => {
      if (!isRecord(g) || typeof g.ground !== "string" || !Number.isInteger(g.row) || !Number.isInteger(g.col)) throw new CliError(`ground[${i}] must be { ground, row, col }.`);
      if (!GROUND_TYPES.includes(g.ground as GroundType)) throw new CliError(`ground[${i}]: unknown ground "${g.ground}".`, { hint: `Grounds: ${GROUND_TYPES.join(", ")}.` });
      return { ground: g.ground, row: g.row as number, col: g.col as number };
    });
  }
  return out;
}

/** What is wrong with a layout: off the plot, overlaps, unknown kinds, targets that are not mutations. */
export function layoutIssues(layout: LayoutJson): string[] {
  const inputs = Object.entries(layout.inputs).flatMap(([cropId, cells]) => cells.map((position) => ({ cropId, position })));
  const targets = Object.entries(layout.targets).flatMap(([cropId, cells]) => cells.map((position) => ({ cropId, position })));
  const issues = layoutFromDecoded({ inputs, targets }, data).issues;
  for (const g of layout.ground ?? []) {
    if (!(g.row >= 0 && g.row <= 9 && g.col >= 0 && g.col <= 9)) issues.push(`ground tile at (${g.row},${g.col}) is outside the plot`);
  }
  return issues;
}

/** Layout -> share code. Throws a CliError listing every problem when the layout is not valid. */
export function encodeLayout(layout: LayoutJson): string {
  const issues = layoutIssues(layout);
  if (issues.length) throw new CliError(`The layout is not valid: ${issues.join("; ")}.`, { extra: { issues } });
  const covered = new Set<string>();
  for (const rec of [layout.inputs, layout.targets]) {
    for (const [kind, cells] of Object.entries(rec)) {
      const s = sizeOf(kind);
      for (const [r, c] of cells) for (let dr = 0; dr < s; dr++) for (let dc = 0; dc < s; dc++) covered.add(`${r + dr},${c + dc}`);
    }
  }
  // Ground is only stored on cells nothing covers; a plant or target implies its own ground.
  const ground: GroundTile[] = (layout.ground ?? []).filter((g) => !covered.has(`${g.row},${g.col}`)).map((g) => ({ ground: g.ground as GroundType, position: [g.row, g.col] }));
  const flat = (rec: Record<string, Cell[]>) => Object.entries(rec).flatMap(([cropId, cells]) => sortCells(cells).map((position) => ({ cropId, position })));
  return encodeDesign(flat(layout.inputs), flat(layout.targets), ground);
}

/**
 * A layout from a command-line argument: a file holding layout JSON (either form) or a code, "-"
 * for stdin, a share code, or any link that carries one.
 */
export function layoutArg(ctx: Ctx, arg: string): LayoutJson {
  const isFile = arg === "-" || (!/^https?:\/\//i.test(arg) && ctx.exists(ctx.resolve(arg)));
  if (!isFile) {
    if (/\.(json|txt)$/i.test(arg)) throw new CliError(`The layout file ${arg} does not exist.`, { hint: `Looked at ${ctx.resolve(arg)}.` });
    return decodeLayout(arg);
  }
  const text = readInput(ctx, arg, "layout file").trim();
  if (!text.startsWith("{")) return decodeLayout(text.replace(/^"|"$/g, ""));
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new CliError(`The layout file ${arg} is not valid JSON.`, { hint: e instanceof Error ? e.message : undefined });
  }
  return layoutFromJson(raw);
}

export function layoutCounts(layout: LayoutJson): { inputs: Record<string, number>; targets: Record<string, number>; cellsUsed: number } {
  const n = (rec: Record<string, Cell[]>) => Object.fromEntries(Object.entries(rec).filter(([, v]) => v.length).map(([k, v]) => [k, v.length]));
  let cellsUsed = 0;
  for (const rec of [layout.inputs, layout.targets]) for (const [kind, cells] of Object.entries(rec)) cellsUsed += cells.length * sizeOf(kind) ** 2;
  return { inputs: n(layout.inputs), targets: n(layout.targets), cellsUsed };
}

const INPUT_LETTERS = "abcdefghijklmnopqrstuvwxyz";

/**
 * The layout as text: a 10 x 10 grid with a legend. Plants are lower-case letters, targets upper
 * case, in the order the layout lists them; a larger plant fills every cell it covers.
 */
export function picture(layout: LayoutJson): { rows: string[]; inputs: Record<string, string>; targets: Record<string, string>; text: string } {
  const grid = Array.from({ length: 10 }, () => Array<string>(10).fill("."));
  const inputs: Record<string, string> = {};
  const targets: Record<string, string> = {};
  const paint = (kind: string, cells: Cell[], ch: string) => {
    const s = sizeOf(kind);
    for (const [r, c] of cells) for (let dr = 0; dr < s; dr++) for (let dc = 0; dc < s; dc++) if (r + dr >= 0 && r + dr < 10 && c + dc >= 0 && c + dc < 10) grid[r + dr][c + dc] = ch;
  };
  Object.entries(layout.inputs).filter(([, cells]) => cells.length).forEach(([kind, cells], i) => {
    const ch = INPUT_LETTERS[i] ?? "?";
    inputs[ch] = kind;
    paint(kind, cells, ch);
  });
  Object.entries(layout.targets).filter(([, cells]) => cells.length).forEach(([kind, cells], i) => {
    const ch = INPUT_LETTERS[i]?.toUpperCase() ?? "#";
    targets[ch] = kind;
    paint(kind, cells, ch);
  });
  const rows = grid.map((r) => r.join(""));
  const legend = [...Object.entries(inputs).map(([ch, k]) => `${ch} = ${k} x${layout.inputs[k].length}`), ...Object.entries(targets).map(([ch, k]) => `${ch} = target ${k} x${layout.targets[k].length}`)];
  const text = ["    0 1 2 3 4 5 6 7 8 9", ...grid.map((r, i) => `${i} | ${r.join(" ")}`), legend.join(", ") || "(empty plot)"].join("\n");
  return { rows, inputs, targets, text };
}

/** Where a layout can be opened on the site. */
export function layoutLinks(code: string): { designer: string; share: string; simulator: string } {
  return { designer: `${SITE_URL}/designer?layout=${code}`, share: `${SHARE_BASE_URL}/${code}`, simulator: `${SITE_URL}/simulator?p1=${code}` };
}

/** Rotate, mirror or nudge a whole layout. Throws when a nudge would push something off the plot. */
export function transformed(layout: LayoutJson, t: LayoutTransform): LayoutJson {
  const pieces = (rec: Record<string, Cell[]>) => Object.entries(rec).flatMap(([kind, cells]) => cells.map((position) => ({ kind, position, size: sizeOf(kind) })));
  const res = transformLayout(
    { inputs: pieces(layout.inputs), targets: pieces(layout.targets), groundTiles: (layout.ground ?? []).map((g) => ({ ground: g.ground as GroundType, position: [g.row, g.col] as Cell })) },
    t
  );
  if (!res) throw new CliError("That move would push a plant or target off the plot.");
  const out: LayoutJson = { inputs: {}, targets: {} };
  for (const p of res.inputs) (out.inputs[p.kind] ??= []).push(p.position);
  for (const p of res.targets) (out.targets[p.kind] ??= []).push(p.position);
  for (const k of Object.keys(out.inputs)) out.inputs[k] = sortCells(out.inputs[k]);
  for (const k of Object.keys(out.targets)) out.targets[k] = sortCells(out.targets[k]);
  if (res.groundTiles.length) out.ground = res.groundTiles.map((g) => ({ ground: g.ground, row: g.position[0], col: g.position[1] }));
  return out;
}

/** Every cell a layout covers: "row,col" -> what covers it. */
export function coverage(layout: LayoutJson): Map<string, { kind: string; target: boolean; anchor: Cell }> {
  const out = new Map<string, { kind: string; target: boolean; anchor: Cell }>();
  const add = (rec: Record<string, Cell[]>, target: boolean) => {
    for (const [kind, cells] of Object.entries(rec)) {
      const s = sizeOf(kind);
      for (const anchor of cells) for (let dr = 0; dr < s; dr++) for (let dc = 0; dc < s; dc++) out.set(`${anchor[0] + dr},${anchor[1] + dc}`, { kind, target, anchor });
    }
  };
  add(layout.inputs, false);
  add(layout.targets, true);
  return out;
}

/** The compact description every layout-printing command shares. */
export function describeLayout(layout: LayoutJson): Record<string, unknown> {
  const issues = layoutIssues(layout);
  const counts = layoutCounts(layout);
  const pic = picture(layout);
  const out: Record<string, unknown> = { targets: counts.targets, inputs: counts.inputs, cellsUsed: counts.cellsUsed, picture: pic.text.split("\n") };
  if (layout.ground?.length) out.groundTiles = layout.ground.length;
  if (issues.length) out.issues = issues;
  else {
    const code = encodeLayout(layout);
    out.code = code;
    out.links = layoutLinks(code);
  }
  return out;
}
