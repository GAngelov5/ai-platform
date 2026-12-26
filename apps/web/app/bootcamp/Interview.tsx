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
  type AnswerState,
  type AnyAnswerValue,
  type BootcampDetail,
  type BootcampQuestion,
  type QuestionId,
} from "@platform/contracts";
import { useT } from "@platform/ui";
import { buttonClass, primaryClass } from "../meetings/ui";
import { ChipsTextInput, ChoiceTextInput, LeadInput, MeasureInput, TextInput } from "./inputs/BasicInputs";
import { StageBar } from "./StageBar";
import type { Bootcamp, SaveResult } from "./useBootcamp";

const TOTAL = BOOTCAMP_QUESTIONS.length;

/** Where Continue and Skip lead. */
const nextOf = (id: QuestionId): string => QUESTION_IDS[QUESTION_IDS.indexOf(id) + 1] ?? "done";
/** Where Back leads; undefined at the first question. */
const previousOf = (id: QuestionId): string | undefined => QUESTION_IDS[QUESTION_IDS.indexOf(id) - 1];

/** Leaves the question on screen for another position, saving what was typed first. */
type Leave = (to: string) => void;

/** The interview: one question at a time. It opens where the person left it. */
export function Interview({ bootcamp, detail }: { bootcamp: Bootcamp; detail: BootcampDetail }) {
  const { position } = detail.bootcamp;
  const leave = useRef<Leave | undefined>(undefined);
  const id: QuestionId | undefined = position === "prep" ? "q1" : isQuestionId(position) ? position : undefined;
  const onLeave = useCallback((f: Leave | undefined) => {
    leave.current = f;
  }, []);
  // The focus follows the interview to the next question, but isn't taken when the page first opens.
  const shown = useRef(position);
  useEffect(() => {
    if (shown.current === position) return;
    shown.current = position;
    document.getElementById(`question-${position}`)?.focus();
  }, [position]);
  const go = (to: string) => {
    if (leave.current) leave.current(to);
    else void bootcamp.move(to);
  };
  return (
    <div>
      <StageBar position={position} answers={detail.answers} onGo={go} />
      {id === undefined ? <Finished detail={detail} onBack={() => void bootcamp.move("q27")} /> : <Question key={`${id}-${bootcamp.loadKey}`} id={id} bootcamp={bootcamp} detail={detail} onLeave={onLeave} />}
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
  const question = questionOf(id);
  const label = `question-${id}`;
  switch (id) {
    case "q1":
    case "q3":
    case "q9":
    case "q27":
      return <AnswerForm {...props} saved={answers[id]} empty={{ text: "" }} render={(p) => <TextInput {...p} labelledBy={label} />} />;
    case "q2":
    case "q25":
      return <AnswerForm {...props} saved={answers[id]} empty={{ chips: [], text: "" }} render={(p) => <ChipsTextInput {...p} question={question} />} />;
    case "q4":
      return <AnswerForm {...props} saved={answers.q4} empty={{ choice: null, text: "" }} render={(p) => <ChoiceTextInput {...p} question={question} />} />;
    case "q5":
      return <AnswerForm {...props} saved={answers.q5} empty={{ measure: "", now: "", target: "" }} render={(p) => <MeasureInput {...p} />} />;
    case "q26":
      return <AnswerForm {...props} saved={answers.q26} empty={{ text: "", hours: null }} render={(p) => <LeadInput {...p} />} />;
    default:
      return <AnswerForm {...props} saved={undefined} empty={{ text: "" }} render={() => null} />;
  }
}

type Stored<V> = { state: "answered"; value: V } | { state: "skipped" | "unknown" } | undefined;

/** One question with its note, its input and Back, Skip and Continue. */
function AnswerForm<V extends AnyAnswerValue>({
  id,
  bootcamp,
  onLeave,
  saved,
  empty,
  render,
}: QuestionProps & { saved: Stored<V>; empty: V; render: (props: { value: V; onChange: (value: V) => void }) => ReactNode }) {
  const { t, lang } = useT();
  const question = questionOf(id);
  const before = answerTo<V>(saved) ?? empty;
  const [value, setValue] = useState<V>(before);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Exclude<SaveResult, "saved"> | "empty">();
  /** What to do again when a save failed. */
  const [retry, setRetry] = useState<{ state: AnswerState; to: string }>();

  const changed = JSON.stringify(value) !== JSON.stringify(before);
  const send = async (state: AnswerState, to: string) => {
    setBusy(true);
    setProblem(undefined);
    const result = await bootcamp.saveAnswer(id, state === "answered" ? { state, value } : { state }, to);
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
  /** Leaving keeps what was typed; there is nothing to save when nothing changed. */
  const go = (to: string) => {
    if (busy) return;
    void (changed && !isEmptyAnswer(value) ? send("answered", to) : move(to));
  };
  const leaveNow = useEffectEvent(go);
  useEffect(() => {
    onLeave((to) => leaveNow(to));
    return () => onLeave(undefined);
  }, [onLeave]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (isEmptyAnswer(value)) setProblem("empty");
    else void (changed || saved?.state !== "answered" ? send("answered", nextOf(id)) : move(nextOf(id)));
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
      {render({ value, onChange: setValue })}
      <Problem problem={problem} onRetry={retry && (() => void send(retry.state, retry.to))} onReload={bootcamp.reload} />
      <div className="mt-6 flex flex-wrap items-center gap-2">
        {previous !== undefined && (
          <button type="button" disabled={busy} onClick={() => go(previous)} className={buttonClass}>
            {t("bootcamp.back1")}
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => void send("skipped", nextOf(id))} className={buttonClass}>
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

/** What went wrong with a save, and the way on. The typed answer stays on screen. */
function Problem({ problem, onRetry, onReload }: { problem: Exclude<SaveResult, "saved"> | "empty" | undefined; onRetry?: () => void; onReload: () => void }) {
  const { t } = useT();
  if (problem === undefined) return null;
  return (
    <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-lg bg-alert-bg px-3 py-2 text-[13.5px] text-alert-ink">
      {problem === "empty" && <span>{t("bootcamp.emptyAnswer")}</span>}
      {problem === "failed" && (
        <>
          <span>{t("bootcamp.saveFailed")}</span>
          {onRetry && (
            <button type="button" onClick={onRetry} className={buttonClass}>
              {t("bootcamp.tryAgain")}
            </button>
          )}
        </>
      )}
      {problem === "conflict" && (
        <>
          <span>{t("bootcamp.conflictText")}</span>
          <button type="button" onClick={onReload} className={buttonClass}>
            {t("bootcamp.loadNewer")}
          </button>
        </>
      )}
    </div>
  );
}
