"use client";

import { useCallback, useEffect, useEffectEvent, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import {
  answerTo,
  BOOTCAMP_METHODS,
  BOOTCAMP_QUESTIONS,
  isEmptyAnswer,
  isQuestionId,
  QUESTION_IDS,
  questionOf,
  stageOfPosition,
  tidyAnswer,
  type AnswerState,
  type AnyAnswerValue,
  type BootcampDetail,
  type BootcampQuestion,
  type QuestionId,
} from "@platform/contracts";
import { useT } from "@platform/ui";
import { buttonClass, primaryClass } from "../meetings/ui";
import { ChipsTextInput, ChoiceTextInput, LeadInput, MeasureInput, TextInput } from "./inputs/BasicInputs";
import { DuplicatesInput, ItemsInput, PerThingInput } from "./inputs/ChipsInput";
import { ConnectionsInput } from "./inputs/ConnectionsInput";
import { RecordsInput, UsageInput } from "./inputs/GridInput";
import { TeamsInput } from "./inputs/ListInput";
import { CausesInput, EffectsInput, FiguresInput, ProblemsInput } from "./inputs/ProblemsInput";
import { RankInput } from "./inputs/RankInput";
import { ApprovalsInput, StepPicker, StepsPicker } from "./inputs/StepPicker";
import { StepsInput } from "./inputs/StepsInput";
import { DraftNote } from "./DraftNote";
import { figureProblems } from "./figureProblems";
import { MapView } from "./MapView";
import { SaveProblem } from "./SaveProblem";
import { StageBar } from "./StageBar";
import { StageReview } from "./StageReview";
import type { Bootcamp, SaveResult } from "./useBootcamp";

const TOTAL = BOOTCAMP_QUESTIONS.length;

/** Where Continue and Skip lead: the next question, or the step at the end of the stage. */
const nextOf = (id: QuestionId): string => {
  const following = QUESTION_IDS[QUESTION_IDS.indexOf(id) + 1];
  const { stage } = questionOf(id);
  return following === undefined || questionOf(following).stage !== stage ? `end${stage}` : following;
};
/** Where Back leads; undefined at the first question. */
const previousOf = (id: QuestionId): string | undefined => QUESTION_IDS[QUESTION_IDS.indexOf(id) - 1];

/** Leaves the question on screen for another position, saving what was typed first. */
export type Leave = (to: string) => void;

/** Goes to another question from anywhere on the page, saving what was typed in the one on screen. */
export function useGo(bootcamp: Bootcamp) {
  const leave = useRef<Leave | undefined>(undefined);
  const onLeave = useCallback((f: Leave | undefined) => {
    leave.current = f;
  }, []);
  const go = (to: string) => {
    if (leave.current) leave.current(to);
    else void bootcamp.move(to);
  };
  return { go, onLeave };
}

/** The interview: one question at a time, with the map growing beside it. It opens where the person left it. */
export function Interview({ bootcamp, detail, go, onLeave, visible, onDone }: { bootcamp: Bootcamp; detail: BootcampDetail; /** False while another tab is open. */ visible: boolean; /** The last question was just left. */ onDone: () => void } & ReturnType<typeof useGo>) {
  const { t } = useT();
  const { position } = detail.bootcamp;
  const [mapOpen, setMapOpen] = useState(false);
  const id: QuestionId | undefined = position === "prep" ? "q1" : isQuestionId(position) ? position : undefined;
  const ended = position.startsWith("end") ? stageOfPosition(position) : null;
  // The focus follows the interview to the next question, but isn't taken when the page first opens.
  const shown = useRef(position);
  const finished = useEffectEvent(onDone);
  useEffect(() => {
    if (shown.current === position) return;
    shown.current = position;
    if (position === "done") finished();
    document.getElementById(`question-${position}`)?.focus();
  }, [position]);
  return (
    <div>
      <StageBar detail={detail} onGo={go} />
      <button type="button" aria-expanded={mapOpen} onClick={() => setMapOpen(!mapOpen)} className={`${buttonClass} mb-4 lg:hidden`}>
        {t(mapOpen ? "bootcamp.hideMap" : "bootcamp.showMap")}
      </button>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="min-w-0">
          {id !== undefined && <Question key={`${id}-${bootcamp.loadKey}`} id={id} bootcamp={bootcamp} detail={detail} onLeave={onLeave} />}
          {ended !== null && <StageReview key={`${ended}-${bootcamp.loadKey}`} stage={ended} bootcamp={bootcamp} detail={detail} onLeave={onLeave} />}
          {id === undefined && ended === null && <Finished detail={detail} onBack={() => void bootcamp.move("q27")} />}
        </div>
        <div className={`min-w-0 ${mapOpen ? "max-lg:order-first" : "max-lg:hidden"}`}>
          {visible && <MapView bootcamp={bootcamp} map={detail.map} onQuestion={go} />}
        </div>
      </div>
    </div>
  );
}

function Finished({ detail, onBack }: { detail: BootcampDetail; onBack: () => void }) {
  const { t } = useT();
  return (
    <section className="max-w-[760px] rounded-[16px] border border-line bg-surface p-6">
      <h2 id="question-done" tabIndex={-1} className="text-[20px] font-bold outline-none">
        {t("bootcamp.finished")}
      </h2>
      <p className="mt-1 text-ink-2">{t("bootcamp.finishedText")}</p>
      <div className="mt-4 flex gap-2">
        <button type="button" onClick={onBack} className={buttonClass}>
          {t("bootcamp.back1")}
        </button>
        <Link href={`/bootcamp/${detail.bootcamp.id}?tab=plan`} className={`${primaryClass} inline-flex items-center !text-on-brand no-underline`}>
          {t("bootcamp.openPlan")}
        </Link>
      </div>
    </section>
  );
}

interface QuestionProps {
  id: QuestionId;
  bootcamp: Bootcamp;
  detail: BootcampDetail;
  /** Tells the interview how to leave this question. */
  onLeave: (leave: Leave | undefined) => void;
}

/** Picks the input for a question; each input gets the value its question's schema describes. */
function Question(props: QuestionProps) {
  const { id, detail } = props;
  const { answers } = detail;
  const { drafts } = detail.preparation;
  // What later questions build on: also what is only a draft so far.
  const known = { ...drafts, ...answers };
  const question = questionOf(id);
  const label = `question-${id}`;
  const teams = answerTo(known.q6)?.teams ?? [];
  const systems = answerTo(known.q7)?.items ?? [];
  const things = answerTo(known.q10)?.items ?? [];
  const steps = answerTo(known.q16)?.steps ?? [];
  const problems = answerTo(answers.q20)?.problems ?? [];
  switch (id) {
    case "q1":
    case "q3":
    case "q9":
    case "q27":
      return <AnswerForm {...props} saved={answers[id]} draft={drafts[id]} empty={{ text: "" }} render={(p) => <TextInput {...p} labelledBy={label} />} />;
    case "q2":
    case "q25":
      return <AnswerForm {...props} saved={answers[id]} draft={drafts[id]} empty={{ chips: [], text: "" }} render={(p) => <ChipsTextInput {...p} question={question} />} />;
    case "q4":
      return <AnswerForm {...props} saved={answers.q4} draft={drafts.q4} empty={{ choice: null, text: "" }} render={(p) => <ChoiceTextInput {...p} question={question} />} />;
    case "q5":
      return <AnswerForm {...props} saved={answers.q5} draft={drafts.q5} empty={{ measure: "", now: "", target: "" }} render={(p) => <MeasureInput {...p} />} />;
    case "q6":
      return <AnswerForm {...props} saved={answers.q6} draft={drafts.q6} empty={{ teams: [] }} render={(p) => <TeamsInput {...p} />} />;
    case "q7":
    case "q10":
      return <AnswerForm {...props} saved={answers[id]} draft={drafts[id]} empty={{ items: [] }} render={(p) => <ItemsInput {...p} question={question} />} />;
    case "q8":
      return <AnswerForm {...props} saved={answers.q8} draft={drafts.q8} empty={{ uses: [] }} render={(p) => <UsageInput {...p} teams={teams} systems={systems} />} />;
    case "q11":
      return <AnswerForm {...props} saved={answers.q11} draft={drafts.q11} empty={{ records: [] }} render={(p) => <RecordsInput {...p} things={things} teams={teams} systems={systems} />} />;
    case "q12":
      return (
        <AnswerForm
          {...props}
          saved={answers.q12} draft={drafts.q12}
          empty={{ fields: [] }}
          render={({ value, onChange, onGo }) => (
            <PerThingInput question={question} things={things} onGo={onGo} rows={value.fields.map((r) => ({ thingId: r.thingId, items: r.fields }))} onChange={(rows) => onChange({ fields: rows.map((r) => ({ thingId: r.thingId, fields: r.items })) })} />
          )}
        />
      );
    case "q13":
      return (
        <AnswerForm
          {...props}
          saved={answers.q13} draft={drafts.q13}
          empty={{ stages: [] }}
          render={({ value, onChange, onGo }) => (
            <PerThingInput question={question} things={things} onGo={onGo} rows={value.stages.map((r) => ({ thingId: r.thingId, items: r.stages }))} onChange={(rows) => onChange({ stages: rows.map((r) => ({ thingId: r.thingId, stages: r.items })) })} />
          )}
        />
      );
    case "q14":
      return <AnswerForm {...props} saved={answers.q14} draft={drafts.q14} empty={{ links: [] }} render={(p) => <ConnectionsInput {...p} things={things} />} />;
    case "q15":
      return <AnswerForm {...props} saved={answers.q15} draft={drafts.q15} empty={{ thingIds: [], text: "" }} render={(p) => <DuplicatesInput {...p} question={question} things={things} />} />;
    case "q16":
      return <AnswerForm {...props} saved={answers.q16} draft={drafts.q16} empty={{ name: "", start: "", steps: [], receiver: "" }} render={(p) => <StepsInput {...p} teams={teams} things={things} />} />;
    case "q17":
      return <AnswerForm {...props} saved={answers.q17} draft={drafts.q17} empty={{ stepId: null, text: "" }} render={(p) => <StepPicker {...p} question={question} steps={steps} />} />;
    case "q18":
      return <AnswerForm {...props} saved={answers.q18} draft={drafts.q18} empty={{ stepIds: [], text: "" }} render={(p) => <StepsPicker {...p} question={question} steps={steps} />} />;
    case "q19":
      return <AnswerForm {...props} saved={answers.q19} draft={drafts.q19} empty={{ approvals: [] }} render={(p) => <ApprovalsInput {...p} question={question} steps={steps} />} />;
    case "q20":
      return <AnswerForm {...props} saved={answers.q20} draft={drafts.q20} empty={{ problems: [] }} render={(p) => <ProblemsInput {...p} />} />;
    case "q21":
      return <AnswerForm {...props} saved={answers.q21} draft={drafts.q21} empty={{ figures: [] }} render={(p) => <FiguresInput {...p} problems={figureProblems(detail.map, answerTo(answers.q21)?.figures ?? [])} />} />;
    case "q22":
      return <AnswerForm {...props} saved={answers.q22} draft={drafts.q22} empty={{ effects: [] }} render={(p) => <EffectsInput {...p} question={question} problems={problems} />} />;
    case "q23":
      return <AnswerForm {...props} saved={answers.q23} draft={drafts.q23} empty={{ causes: [] }} render={(p) => <CausesInput {...p} problems={problems} />} />;
    case "q24":
      return <AnswerForm {...props} saved={answers.q24} draft={drafts.q24} empty={{ problemIds: [] }} render={(p) => <RankInput {...p} question={question} problems={problems} />} />;
    case "q26":
      return <AnswerForm {...props} saved={answers.q26} draft={drafts.q26} empty={{ text: "", hours: null }} render={(p) => <LeadInput {...p} />} />;
  }
}

/** Leaves the field in use, also a dropdown, so that what isn't added yet is added. */
const finishTyping = () => {
  document.querySelector<HTMLElement>("input:focus, select:focus")?.blur();
};

interface AnswerInputProps<V> {
  value: V;
  onChange: (value: V) => void;
  onGo: (position: string) => void;
}
type RenderInput<V> = (props: AnswerInputProps<V>) => ReactNode;

function AnswerInput<V>({ render, ...props }: AnswerInputProps<V> & { render: RenderInput<V> }) {
  return render(props);
}

type Stored<V> = { state: "answered"; value: V } | { state: "skipped" | "unknown" } | undefined;

/** One question with its note, its input and Back, Skip and Continue. */
function AnswerForm<V extends AnyAnswerValue>({
  id,
  bootcamp,
  detail,
  onLeave,
  saved,
  draft,
  empty,
  render,
}: QuestionProps & { saved: Stored<V>; draft: Stored<V>; empty: V; render: RenderInput<V> }) {
  const { t, lang } = useT();
  const question = questionOf(id);
  const drafted = saved === undefined ? answerTo<V>(draft) : undefined;
  /** The person began typing before there was a draft; it then waits until they take it. */
  const [ownStart, setOwnStart] = useState(false);
  const usesDraft = drafted !== undefined && !ownStart;
  const before = answerTo<V>(saved) ?? (usesDraft ? drafted : empty);
  /** What was typed here; undefined until then. */
  const [typed, setTyped] = useState<V>();
  /** The same as of now; `typed` is as of the last render, which a click can be ahead of. */
  const latest = useRef<V>(undefined);
  const setLatest = (next: V | undefined) => {
    latest.current = next;
    setTyped(next);
  };
  const change = (next: V) => {
    if (latest.current === undefined) setOwnStart(drafted === undefined);
    setLatest(next);
  };
  const now = () => latest.current ?? before;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Exclude<SaveResult, "saved"> | "empty">();
  /** What to do again when a save failed. */
  const [retry, setRetry] = useState<{ state: AnswerState; to: string }>();

  const isEmpty = () => isEmptyAnswer(tidyAnswer(id, now()));
  const isChanged = () => JSON.stringify(now()) !== JSON.stringify(before);
  const send = async (state: AnswerState, to: string) => {
    setBusy(true);
    setProblem(undefined);
    const result = await bootcamp.saveAnswer(id, state === "answered" ? { state, value: now() } : { state }, to);
    setBusy(false);
    if (result === "saved") return;
    setRetry({ state, to });
    setProblem(result);
  };
  const move = async (to: string) => {
    setBusy(true);
    const result = await bootcamp.move(to);
    setBusy(false);
    if (result === "saved") return;
    setProblem("failed");
    setRetry(undefined);
  };
  /** Skipping never throws a saved answer away; "I don't know" replaces it. */
  const skip = () => (saved?.state === "answered" ? move(nextOf(id)) : send("skipped", nextOf(id)));
  const clearDraft = async () => {
    setBusy(true);
    const result = await bootcamp.clearDraft(id);
    setBusy(false);
    if (result !== "saved") {
      setRetry(undefined);
      setProblem(result);
      return;
    }
    if (usesDraft) setLatest(undefined);
    document.getElementById(`question-${id}`)?.focus();
  };
  /** Leaving keeps what was typed; there is nothing to save when nothing changed. */
  const go = (to: string) => {
    if (busy) return;
    finishTyping();
    void (isChanged() && !isEmpty() ? send("answered", to) : move(to));
  };
  const leaveNow = useEffectEvent(go);
  useEffect(() => {
    onLeave((to) => leaveNow(to));
    return () => onLeave(undefined);
  }, [onLeave]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    finishTyping();
    if (isEmpty()) setProblem("empty");
    else void (isChanged() || saved?.state !== "answered" ? send("answered", nextOf(id)) : move(nextOf(id)));
  };
  const previous = previousOf(id);

  return (
    <form onSubmit={submit} className="max-w-[760px] rounded-[16px] border border-line bg-surface p-6">
      <Progress question={question} />
      <h2 id={`question-${id}`} tabIndex={-1} className="mt-2 text-[21px] leading-snug font-bold tracking-tight outline-none">
        {question.text[lang]}
      </h2>
      <WhyWeAsk question={question} />
      {saved !== undefined && saved.state !== "answered" && <p className="mb-3 text-[13.5px] text-muted">{t(saved.state === "skipped" ? "bootcamp.wasSkipped" : "bootcamp.wasUnknown")}</p>}
      {drafted !== undefined && (
        <DraftNote
          quote={detail.preparation.quotes[id] ?? ""}
          used={usesDraft}
          busy={busy}
          onUse={() => {
            setLatest(undefined);
            setOwnStart(false);
          }}
          onClear={() => void clearDraft()}
        />
      )}
      <AnswerInput render={render} value={typed ?? before} onChange={change} onGo={go} />
      <SaveProblem problem={problem} onRetry={retry && (() => void send(retry.state, retry.to))} onReload={bootcamp.reload} />
      {/* Pressing a button leaves the focus where it is: a field that adds its text when left would move the button away under the pointer. */}
      <div className="mt-6 flex flex-wrap items-center gap-2" onMouseDown={(e) => e.preventDefault()}>
        {previous !== undefined && (
          <button type="button" disabled={busy} onClick={() => go(previous)} className={buttonClass}>
            {t("bootcamp.back1")}
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => void skip()} className={buttonClass}>
          {t("bootcamp.skip")}
        </button>
        <button type="button" disabled={busy} onClick={() => void send("unknown", nextOf(id))} className={buttonClass}>
          {t("bootcamp.unknown")}
        </button>
        <button type="submit" disabled={busy} className={`${primaryClass} ml-auto`}>
          {t("bootcamp.continue")}
        </button>
      </div>
    </form>
  );
}

function Progress({ question }: { question: BootcampQuestion }) {
  const { t } = useT();
  const text = t("bootcamp.progress", { n: question.number, total: TOTAL });
  return (
    <div className="flex items-center gap-3">
      <p role="status" className="text-[13px] font-semibold whitespace-nowrap text-muted">
        {text}
      </p>
      <div role="progressbar" aria-label={t("bootcamp.progressLabel")} aria-valuemin={0} aria-valuemax={TOTAL} aria-valuenow={question.number} aria-valuetext={text} className="h-1.5 w-full max-w-[220px] overflow-hidden rounded-full bg-panel">
        <div className="h-full bg-brand" style={{ width: `${(question.number / TOTAL) * 100}%` }} />
      </div>
    </div>
  );
}

function WhyWeAsk({ question }: { question: BootcampQuestion }) {
  const { t, lang } = useT();
  return (
    <details className="mt-1.5 mb-4 text-[13.5px] text-muted">
      <summary className="w-fit cursor-pointer font-semibold">{t("bootcamp.why")}</summary>
      <p className="mt-1 text-ink-2">{question.why[lang]}</p>
      <p className="mt-0.5">{t("bootcamp.method", { method: BOOTCAMP_METHODS[question.method][lang] })}</p>
    </details>
  );
}
