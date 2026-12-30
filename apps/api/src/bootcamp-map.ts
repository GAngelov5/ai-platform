import {
  answerTo,
  MAP_KINDS,
  type BootcampAnswers,
  type BootcampLanguage,
  type BootcampMap,
  type MapDetail,
  type MapEdit,
  type MapItem,
  type MapKind,
  type MapLink,
  type MapLinkKind,
  type MapMark,
  type MapStatus,
} from "@platform/contracts";
import { sameName, type Suggestion } from "./bootcamp-analysis.js";
import { blankItem, touches, withEdits } from "./bootcamp-map-edits.js";

/**
 * The business map, calculated from the answers every time. Things keep the id they got when they
 * were typed, so correcting a name changes nothing else, and removing one removes what was attached
 * to it.
 */

/** The verbs of the connections that follow from the answers. */
const VERBS = {
  uses: { en: "uses", bg: "работи с" },
  record: { en: "is kept in", bg: "се пази в" },
  owner: { en: "keeps correct", bg: "отговаря за" },
  does: { en: "does", bg: "извършва" },
  handles: { en: "works with", bg: "работи с" },
  next: { en: "then", bg: "след това" },
} as const satisfies Record<Exclude<MapLinkKind, "relation">, Record<BootcampLanguage, string>>;

/** One or many at each end of those connections. */
const ENDS = {
  uses: [true, true],
  record: [true, false],
  owner: [false, true],
  does: [false, true],
  handles: [true, false],
  next: [false, false],
} as const satisfies Record<keyof typeof VERBS, readonly [fromMany: boolean, toMany: boolean]>;

class MapBuilder {
  private readonly items = new Map<string, MapItem>();
  private readonly links: MapLink[] = [];
  constructor(
    private readonly language: BootcampLanguage,
    /** The questions that only have a draft: what follows from them is "suggested". */
    private readonly drafted: ReadonlySet<string>,
  ) {}

  isDraft(source: string): boolean {
    return this.drafted.has(source);
  }

  private statusOf(source: string): MapStatus {
    return this.drafted.has(source) ? "suggested" : "answered";
  }

  details(rows: readonly { id: string; name: string }[], source: string): MapDetail[] {
    return rows.map((r) => ({ ...r, status: this.statusOf(source) }));
  }

  add(kind: MapKind, id: string, name: string, source: string, extra: Partial<MapItem> = {}): void {
    this.items.set(`${kind}:${id}`, { ...blankItem({ id: `${kind}:${id}`, kind, name, status: this.statusOf(source), sources: [source] }), ...extra });
  }

  /** Changes an item another answer refers to, and records that answer as a source; nothing when the item is gone. */
  enrich(kind: MapKind, id: string, source: string, change: (item: MapItem) => void): void {
    const item = this.items.get(`${kind}:${id}`);
    if (item === undefined) return;
    change(item);
    if (!item.sources.includes(source)) item.sources.push(source);
  }

  /** Marks look like facts, so a draft makes none. */
  mark(kind: MapKind, id: string, source: string, mark: MapMark): void {
    if (this.drafted.has(source)) return;
    this.enrich(kind, id, source, (item) => item.marks.push(mark));
  }

  link(kind: keyof typeof VERBS, from: string, to: string, source: string): void {
    const [fromMany, toMany] = ENDS[kind];
    this.push({ id: `${kind}/${from}/${to}`, kind, from, to, verb: VERBS[kind][this.language], fromMany, toMany, sources: [source] }, source);
  }

  push(link: Omit<MapLink, "status">, source: string): void {
    if (this.items.has(link.from) && this.items.has(link.to) && !this.links.some((l) => l.id === link.id)) this.links.push({ ...link, status: this.statusOf(source) });
  }

  /** Adds what the model found, marked "suggested", unless a person has written it down since. */
  suggest({ id, name, kind, source }: Suggestion, reviewed: boolean): void {
    if (!reviewed && [...this.items.values()].some((i) => sameName(i.name) === sameName(name))) return;
    this.items.set(id, blankItem({ id, kind, name, status: "suggested", sources: [source] }));
  }

  build(): BootcampMap {
    return { items: [...this.items.values()], links: this.links };
  }
}

/** Questions 6 to 8: teams and tools. */
function addPeople(map: MapBuilder, a: BootcampAnswers): void {
  for (const t of answerTo(a.q6)?.teams ?? []) map.add("team", t.id, t.name, "q6", { people: t.people });
  for (const s of answerTo(a.q7)?.items ?? []) map.add("system", s.id, s.name, "q7");
  for (const u of answerTo(a.q8)?.uses ?? []) map.link("uses", `team:${u.teamId}`, `system:${u.systemId}`, "q8");
}

/** Questions 10 to 15: the things the business works with. */
function addThings(map: MapBuilder, a: BootcampAnswers): void {
  for (const t of answerTo(a.q10)?.items ?? []) map.add("entity", t.id, t.name, "q10");
  for (const r of answerTo(a.q11)?.records ?? []) {
    map.enrich("entity", r.thingId, "q11", () => undefined);
    if (r.systemId !== null) map.link("record", `entity:${r.thingId}`, `system:${r.systemId}`, "q11");
    if (r.teamId !== null) map.link("owner", `team:${r.teamId}`, `entity:${r.thingId}`, "q11");
  }
  for (const r of answerTo(a.q12)?.fields ?? []) map.enrich("entity", r.thingId, "q12", (i) => i.fields.push(...map.details(r.fields, "q12")));
  for (const r of answerTo(a.q13)?.stages ?? []) map.enrich("entity", r.thingId, "q13", (i) => i.stages.push(...map.details(r.stages, "q13")));
  for (const l of answerTo(a.q14)?.links ?? []) {
    map.push({ id: `relation/${l.id}`, kind: "relation", from: `entity:${l.fromId}`, to: `entity:${l.toId}`, verb: l.verb, fromMany: l.fromMany, toMany: l.toMany, sources: ["q14"] }, "q14");
  }
  for (const id of answerTo(a.q15)?.thingIds ?? []) map.mark("entity", id, "q15", "duplicates");
}

/** Questions 16 to 19: the steps of the most important process. */
function addWork(map: MapBuilder, a: BootcampAnswers): void {
  const steps = answerTo(a.q16)?.steps ?? [];
  for (const s of steps) map.add("step", s.id, s.name, "q16");
  steps.forEach((s, i) => {
    if (s.teamId !== null) map.link("does", `team:${s.teamId}`, `step:${s.id}`, "q16");
    if (s.thingId !== null) map.link("handles", `step:${s.id}`, `entity:${s.thingId}`, "q16");
    const following = steps[i + 1];
    if (following !== undefined) map.link("next", `step:${s.id}`, `step:${following.id}`, "q16");
  });
  const waits = answerTo(a.q17)?.stepId ?? null;
  if (waits !== null) map.mark("step", waits, "q17", "waits");
  for (const id of answerTo(a.q18)?.stepIds ?? []) map.mark("step", id, "q18", "retyped");
  for (const { stepId, who } of answerTo(a.q19)?.approvals ?? []) {
    map.mark("step", stepId, "q19", "approval");
    if (!map.isDraft("q19")) map.enrich("step", stepId, "q19", (i) => (i.approver = who));
  }
}

/** Question 20: what goes wrong. */
function addProblems(map: MapBuilder, a: BootcampAnswers): void {
  for (const p of answerTo(a.q20)?.problems ?? []) map.add("problem", p.id, p.name, "q20", { description: p.description });
}

/** Question 21: how often each problem happens, by its id. */
const figuresIn = (a: BootcampAnswers) => new Map((answerTo(a.q21)?.figures ?? []).map(({ problemId, ...figures }) => [problemId, figures]));

/** The finished map: items in the order of their kinds, with an entity's record system and team read from the links. */
function complete(map: BootcampMap): BootcampMap {
  const links = map.links.filter((l) => l.status !== "suggested");
  const items = MAP_KINDS.flatMap((kind) => map.items.filter((i) => i.kind === kind)).map((item): MapItem => {
    if (item.kind !== "entity") return item;
    const systemId = links.find((l) => l.kind === "record" && l.from === item.id)?.to ?? null;
    const teamId = links.find((l) => l.kind === "owner" && l.to === item.id)?.from ?? null;
    return { ...item, systemId, teamId };
  });
  return { ...map, items };
}

export function buildMap(input: { answers: BootcampAnswers; language: BootcampLanguage; edits?: readonly MapEdit[]; suggestions?: readonly Suggestion[]; /** Answers nobody confirmed yet. */ drafts?: BootcampAnswers }): BootcampMap {
  const { edits = [], suggestions = [], drafts = {} } = input;
  const all: BootcampAnswers = { ...drafts, ...input.answers };
  const map = new MapBuilder(input.language, new Set(Object.keys(drafts)));
  addPeople(map, all);
  addThings(map, all);
  addWork(map, all);
  addProblems(map, all);
  for (const s of suggestions) {
    const reviewed = edits.some((e) => touches(e, s.id));
    // Without the answer it came from, there is nothing left to check it against.
    if (reviewed || input.answers[s.source]?.state === "answered") map.suggest(s, reviewed);
  }
  // After the suggestions: a problem that was suggested and kept can have figures too.
  const figures = figuresIn(all);
  for (const [problemId, given] of figures) map.enrich("problem", problemId, "q21", (i) => (i.figures = given));
  return complete(withEdits(map.build(), edits, (problemId) => figures.get(problemId)));
}
