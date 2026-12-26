"use client";

import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import {
  answerTo,
  BOOTCAMP_QUESTIONS,
  isQuestionId,
  numberOfQuestion,
  questionOf,
  type AnswerState,
  type BootcampAnswers,
  type BootcampDetail,
  type BootcampMap,
  type BootcampStage,
  type FollowUp,
  type MapItem,
  type StageReview as Review,
} from "@platform/contracts";
import { useT } from "@platform/ui";
import { buttonClass, inputClass, primaryClass, textareaClass } from "../meetings/ui";
import type { Leave } from "./Interview";
import { StatusBadge } from "./ItemDetails";
import { SaveProblem } from "./SaveProblem";
import type { Bootcamp, SaveResult } from "./useBootcamp";

/** What a person still has to look at after a stage: follow-ups without an answer, and suggestions nobody decided on. */
export function openIn(review: Review | undefined, answers: BootcampAnswers, map: BootcampMap) {
  const followUps = review?.followUps.filter((f) => answers.followUps?.[f.id] === undefined) ?? [];
  const suggestions = map.items.filter((i) => i.status === "suggested" && review?.suggested.includes(i.id) === true);
  return { followUps, suggestions, count: followUps.length + suggestions.length };
}

const lastOf = (stage: BootcampStage) => BOOTCAMP_QUESTIONS.findLast((q) => q.stage === stage)?.id ?? "q27";
/** Where Continue leads: the next stage, or the plan. */
const after = (stage: BootcampStage) => BOOTCAMP_QUESTIONS.find((q) => q.stage === stage + 1)?.id ?? "done";

const linkClass = "cursor-pointer border-0 bg-transparent p-0 text-left text-[13px] text-brand underline underline-offset-2";

function About({ id, onGo }: { id: string; onGo: (position: string) => void }) {
  const { t, lang } = useT();
  if (!isQuestionId(id)) return null;
  return (
    <button type="button" onClick={() => onGo(id)} className={linkClass}>
      {t("bootcamp.goTo", { n: numberOfQuestion(id), question: questionOf(id).text[lang] })}
    </button>
  );
}

interface FollowUpProps {
  followUp: FollowUp;
  state: AnswerState | undefined;
  text: string;
  onType: (text: string) => void;
  onSave: (state: AnswerState) => void;
  onGo: (position: string) => void;
  busy: boolean;
}

function FollowUpCard({ followUp, state, text, onType, onSave, onGo, busy }: FollowUpProps) {
  const { t } = useT();
  return (
    <li className="rounded-[12px] border border-line bg-canvas p-4">
      <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[12px] font-semibold text-brand">{t("bootcamp.followUp")}</span>
      <h3 id={followUp.id} className="mt-2 text-[16px] font-bold break-words">
        {followUp.question}
      </h3>
      <div className="mt-1 mb-2 flex flex-col items-start gap-0.5">
        {followUp.about.map((id) => (
          <About key={id} id={id} onGo={onGo} />
        ))}
      </div>
      <textarea rows={3} maxLength={4000} aria-labelledby={followUp.id} value={text} onChange={(e) => onType(e.target.value)} className={textareaClass} />
      <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label={followUp.question}>
        <button type="button" disabled={busy || text.trim() === ""} onClick={() => onSave("answered")} className={buttonClass}>
          {t("bootcamp.edit.save")}
        </button>
        <button type="button" disabled={busy} onClick={() => onSave("skipped")} className={buttonClass}>
          {t("bootcamp.skip")}
        </button>
        <button type="button" disabled={busy} onClick={() => onSave("unknown")} className={buttonClass}>
          {t("bootcamp.unknown")}
        </button>
        <span role="status" className="text-[13px] text-muted">
          {state !== undefined && t(`bootcamp.followUpState.${state}`)}
        </span>
      </div>
    </li>
  );
}

function SuggestionRow({ item, onEdit, onGo }: { item: MapItem; onEdit: Bootcamp["editMap"]; onGo: (position: string) => void }) {
  const { t } = useT();
  const [name, setName] = useState<string>();
  const [busy, setBusy] = useState(false);
  const editButton = `suggestion-${item.id}`;
  const act = async (edit: Parameters<Bootcamp["editMap"]>[0]) => {
    if (busy) return;
    setBusy(true);
    const saved = (await onEdit(edit)) === "saved";
    setBusy(false);
    // The row is gone; the focus goes to what is left.
    if (saved) document.getElementById("suggestions")?.focus();
  };
  const rename = (e: FormEvent) => {
    e.preventDefault();
    if (name !== undefined && name.trim() !== "") void act({ op: "rename", id: item.id, name });
  };
  const cancel = () => {
    document.getElementById(editButton)?.focus();
    setName(undefined);
  };
  return (
    <li aria-label={item.name} className="rounded-[12px] border border-dashed border-warn-line bg-surface p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold wrap-anywhere">{item.name}</span>
        <span className="text-[13px] text-muted">{t(`bootcamp.kind.${item.kind}`)}</span>
        <StatusBadge status={item.status} />
        <div className="ml-auto flex flex-wrap gap-1.5">
          <button type="button" disabled={busy} aria-label={t("bootcamp.review.keep", { name: item.name })} onClick={() => void act({ op: "confirm", id: item.id })} className={buttonClass}>
            {t("bootcamp.edit.keep")}
          </button>
          <button id={editButton} type="button" aria-expanded={name !== undefined} aria-label={t("bootcamp.review.edit", { name: item.name })} onClick={() => setName(name === undefined ? item.name : undefined)} className={buttonClass}>
            {t("bootcamp.edit.edit")}
          </button>
          <button type="button" disabled={busy} aria-label={t("bootcamp.review.remove", { name: item.name })} onClick={() => void act({ op: "delete", id: item.id })} className={buttonClass}>
            {t("bootcamp.edit.remove")}
          </button>
        </div>
      </div>
      {name !== undefined && (
        <form onSubmit={rename} onKeyDown={(e) => e.key === "Escape" && cancel()} className="mt-2 flex flex-wrap gap-2">
          <input autoFocus aria-label={t("bootcamp.edit.name")} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className={`${inputClass} min-w-0 flex-1 basis-[200px]`} />
          <button type="submit" disabled={busy || name.trim() === ""} className={primaryClass}>
            {t("bootcamp.edit.save")}
          </button>
          <button type="button" onClick={cancel} className={buttonClass}>
            {t("bootcamp.cancel")}
          </button>
        </form>
      )}
      <div className="mt-1">
        {item.sources.map((s) => (
          <About key={s} id={s} onGo={onGo} />
        ))}
      </div>
    </li>
  );
}

interface ReviewProps {
  stage: BootcampStage;
  bootcamp: Bootcamp;
  detail: BootcampDetail;
  /** Tells the interview how to leave this step. */
  onLeave: (leave: Leave | undefined) => void;
}

/** The step after a stage: the model's follow-up questions and suggestions. Nothing here holds the interview up. */
export function StageReview({ stage, bootcamp, detail, onLeave }: ReviewProps) {
  const { t } = useT();
  const { answers, plan } = detail;
  const review = detail.reviews.find((r) => r.stage === stage);
  const { suggestions, followUps: unanswered, count } = openIn(review, answers, detail.map);
  const last = stage === 6;
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Exclude<SaveResult, "saved">>();

  const savedText = (f: FollowUp) => answerTo(answers.followUps?.[f.id])?.text ?? "";
  const textOf = (f: FollowUp) => typed[f.id] ?? savedText(f);

  /** Runs saves one after another, up to the first that fails; says whether all worked. */
  const run = async (saves: readonly (() => Promise<SaveResult>)[]) => {
    setBusy(true);
    setProblem(undefined);
    let result: SaveResult = "saved";
    for (const save of saves) {
      result = await save();
      if (result !== "saved") {
        setProblem(result);
        break;
      }
    }
    setBusy(false);
    return result === "saved";
  };
  const saver = (f: FollowUp, state: AnswerState) => () => bootcamp.saveAnswer(f.id, state === "answered" ? { state, value: { text: textOf(f) } } : { state });
  const saveOne = async (f: FollowUp, state: AnswerState) => {
    if ((await run([saver(f, state)])) && state !== "answered") setTyped((all) => ({ ...all, [f.id]: "" }));
  };
  /** Leaving keeps what was typed but not saved yet. */
  const leave = (to: string) => {
    if (busy) return;
    const unsaved = (review?.followUps ?? []).filter((f) => textOf(f).trim() !== "" && textOf(f) !== savedText(f)).map((f) => saver(f, "answered"));
    const startPlan = to === "done" && plan.status === "none" ? [bootcamp.writePlan] : [];
    void run([...unsaved, ...startPlan, () => bootcamp.move(to)]);
  };

  // The stage is read when the person gets here; the server does nothing when it hasn't changed.
  const analyse = useEffectEvent(() => void bootcamp.analyse(stage));
  useEffect(() => {
    analyse();
  }, []);

  const leaveNow = useEffectEvent(leave);
  useEffect(() => {
    onLeave((to) => leaveNow(to));
    return () => onLeave(undefined);
  }, [onLeave]);

  // The first plan opens by itself as soon as it is being written, unless there was already one to go back to.
  const planStarted = last && plan.status !== "none";
  const waited = useRef(!planStarted);
  const showPlan = useEffectEvent(() => {
    if (waited.current || (plan.content === null && count === 0)) void bootcamp.move("done");
  });
  useEffect(() => {
    if (planStarted) showPlan();
  }, [planStarted]);

  const reading = review === undefined || review.status === "none" || review.status === "pending";
  return (
    <section className="max-w-[760px] rounded-[16px] border border-line bg-surface p-6">
      <h2 id={`question-end${stage}`} tabIndex={-1} className="text-[21px] leading-snug font-bold tracking-tight outline-none">
        {t("bootcamp.review.title", { stage: t(`bootcamp.stage.${stage}`) })}
      </h2>
      <div role="status" className="mt-2 text-[14.5px] text-ink-2">
        {reading && (
          <p className="flex items-center gap-3">
            <span aria-hidden className="size-5 shrink-0 animate-spin rounded-full border-3 border-line-strong border-t-brand motion-reduce:animate-none" />
            {t(last ? "bootcamp.review.readingLast" : "bootcamp.review.reading")}
          </p>
        )}
        {review?.status === "ready" && <p>{t(count === 0 ? "bootcamp.review.clear" : last && unanswered.length > 0 ? "bootcamp.review.foundLast" : "bootcamp.review.found")}</p>}
        {review?.status === "failed" && review.error !== null && (
          <p>
            {t("bootcamp.review.failed")} {t(`bootcamp.jobError.${review.error}`)}
          </p>
        )}
      </div>
      {review?.status === "failed" && review.error !== "fake_model" && (
        <button type="button" onClick={() => void run([() => bootcamp.analyse(stage)])} className={`${buttonClass} mt-3`}>
          {t("bootcamp.tryAgain")}
        </button>
      )}
      {review !== undefined && review.followUps.length > 0 && (
        <ul aria-label={t("bootcamp.followUps")} className="m-0 mt-5 flex list-none flex-col gap-3 p-0">
          {review.followUps.map((f) => (
            <FollowUpCard key={f.id} followUp={f} state={answers.followUps?.[f.id]?.state} text={textOf(f)} onType={(text) => setTyped((all) => ({ ...all, [f.id]: text }))} onSave={(state) => void saveOne(f, state)} onGo={leave} busy={busy} />
          ))}
        </ul>
      )}
      {review !== undefined && review.suggested.length > 0 && (
        <div className="mt-5">
          <h3 id="suggestions" tabIndex={-1} className="text-[16px] font-bold outline-none">
            {t("bootcamp.review.suggestions")}
          </h3>
          <p className="mb-2 text-[13.5px] text-muted">{t(suggestions.length === 0 ? "bootcamp.review.allDecided" : "bootcamp.review.suggestionsText")}</p>
          <ul aria-label={t("bootcamp.review.suggestions")} className="m-0 flex list-none flex-col gap-2 p-0">
            {suggestions.map((item) => (
              <SuggestionRow
                key={item.id}
                item={item}
                onGo={leave}
                onEdit={async (edit) => {
                  const result = await bootcamp.editMap(edit);
                  setProblem(result === "saved" ? undefined : result);
                  return result;
                }}
              />
            ))}
          </ul>
        </div>
      )}
      <SaveProblem problem={problem} onReload={bootcamp.reload} />
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} onClick={() => leave(lastOf(stage))} className={buttonClass}>
          {t("bootcamp.back1")}
        </button>
        <button type="button" disabled={busy} onClick={() => leave(after(stage))} className={`${primaryClass} ml-auto`}>
          {t(!last ? "bootcamp.continue" : plan.status === "none" ? "bootcamp.review.writePlan" : "bootcamp.openPlan")}
        </button>
      </div>
    </section>
  );
}
