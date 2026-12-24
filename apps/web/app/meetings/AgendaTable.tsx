"use client";

import type { AgendaPlan, AgendaTopic } from "@platform/contracts";
import { useT } from "@platform/ui";
import { buttonClass, dangerClass, inputClass, textareaClass } from "./ui";

const label = "flex min-w-0 flex-col gap-1 text-[12px] font-semibold text-ink-2";
const small = "min-h-8 cursor-pointer rounded-lg border border-line-strong bg-surface px-2 text-[12px] text-ink hover:bg-panel disabled:cursor-default disabled:opacity-50";

const EMPTY_TOPIC: AgendaTopic = { title: "", owners: [], attendees: "", goal: "", duration: "", until: "" };

const names = (v: string[]) => v.flatMap((x) => (x.trim() ? [x.trim()] : []));

/** The plan as the API accepts it: empty names dropped and topics without a title left out. */
export function cleanPlan(plan: AgendaPlan): AgendaPlan {
  return {
    ...plan,
    participants: names(plan.participants),
    topics: plan.topics.flatMap((t) => (t.title.trim() ? [{ ...t, owners: names(t.owners) }] : [])),
  };
}

/**
 * The agenda as a table to check and correct: place, participants, the three roles, and per topic
 * its title, owners, attendees, goal, duration and end time. Topics can be added, removed and
 * moved; the protocol has one point per topic, in this order.
 */
export function AgendaTable({
  plan,
  onChange,
  onRemove,
  disabled,
}: {
  plan: AgendaPlan;
  onChange: (p: AgendaPlan) => void;
  /** Drops the table: the protocol then finds its points itself again. */
  onRemove: () => void;
  disabled?: boolean;
}) {
  const { t } = useT();
  const setTopic = (i: number, change: Partial<AgendaTopic>) => onChange({ ...plan, topics: plan.topics.map((x, j) => (j === i ? { ...x, ...change } : x)) });
  const move = (i: number, by: -1 | 1) => {
    const topics = [...plan.topics];
    const [topic] = topics.splice(i, 1);
    if (!topic) return;
    topics.splice(i + by, 0, topic);
    onChange({ ...plan, topics });
  };
  const role = (k: keyof AgendaPlan["roles"]) => (
    <label className={label}>
      {t(`meetings.agenda.${k}`)}
      <input type="text" value={plan.roles[k]} disabled={disabled} onChange={(e) => onChange({ ...plan, roles: { ...plan.roles, [k]: e.target.value } })} className={inputClass} />
    </label>
  );

  return (
    <section aria-label={t("meetings.agenda.title")} className="flex flex-col gap-3 rounded-lg border border-line bg-canvas p-3">
      <div>
        <h4 className="m-0 text-[13px] font-bold">{t("meetings.agenda.title")}</h4>
        <p className="m-0 text-[12px] text-muted">{t("meetings.agenda.hint")}</p>
      </div>
      <label className={label}>
        {t("meetings.agenda.place")}
        <input type="text" value={plan.place} disabled={disabled} onChange={(e) => onChange({ ...plan, place: e.target.value })} className={inputClass} />
      </label>
      <label className={label}>
        {t("meetings.agenda.participants")}
        <textarea
          rows={4}
          value={plan.participants.join("\n")}
          disabled={disabled}
          onChange={(e) => onChange({ ...plan, participants: e.target.value.split("\n") })}
          className={textareaClass}
        />
      </label>
      <div className="grid grid-cols-1 gap-2">
        {role("chair")}
        {role("secretary")}
        {role("timekeeper")}
      </div>

      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {plan.topics.map((topic, i) => (
          // Topics have no id of their own; the position is what people move.
          <li key={i} className="flex flex-col gap-1.5 rounded-lg border border-line bg-surface p-2">
            <div className="flex items-center gap-1.5">
              <b className="text-[13px]">{i + 1}.</b>
              <input
                type="text"
                aria-label={t("meetings.agenda.topicTitle")}
                placeholder={t("meetings.agenda.topicTitle")}
                value={topic.title}
                disabled={disabled}
                onChange={(e) => setTopic(i, { title: e.target.value })}
                className={`${inputClass} font-semibold`}
              />
            </div>
            <label className={label}>
              {t("meetings.agenda.owners")}
              <input
                type="text"
                value={topic.owners.join(", ")}
                disabled={disabled}
                onChange={(e) => setTopic(i, { owners: e.target.value.split(",").map((x) => x.trimStart()) })}
                className={inputClass}
              />
            </label>
            <label className={label}>
              {t("meetings.agenda.attendees")}
              <input type="text" value={topic.attendees} disabled={disabled} onChange={(e) => setTopic(i, { attendees: e.target.value })} className={inputClass} />
            </label>
            <label className={label}>
              {t("meetings.agenda.goal")}
              <input type="text" value={topic.goal} disabled={disabled} onChange={(e) => setTopic(i, { goal: e.target.value })} className={inputClass} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className={label}>
                {t("meetings.agenda.duration")}
                <input type="text" value={topic.duration} disabled={disabled} onChange={(e) => setTopic(i, { duration: e.target.value })} className={inputClass} />
              </label>
              <label className={label}>
                {t("meetings.agenda.until")}
                <input type="text" value={topic.until} disabled={disabled} onChange={(e) => setTopic(i, { until: e.target.value })} className={inputClass} />
              </label>
            </div>
            {!disabled && (
              <div className="flex flex-wrap gap-1.5">
                <button type="button" className={small} disabled={i === 0} onClick={() => move(i, -1)} aria-label={t("meetings.agenda.moveUp")}>
                  ↑
                </button>
                <button type="button" className={small} disabled={i === plan.topics.length - 1} onClick={() => move(i, 1)} aria-label={t("meetings.agenda.moveDown")}>
                  ↓
                </button>
                <button type="button" className={`${small} ml-auto text-danger`} onClick={() => onChange({ ...plan, topics: plan.topics.filter((_, j) => j !== i) })}>
                  {t("meetings.agenda.removeTopic")}
                </button>
              </div>
            )}
          </li>
        ))}
      </ol>
      {!disabled && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} onClick={() => onChange({ ...plan, topics: [...plan.topics, EMPTY_TOPIC] })}>
            {t("meetings.agenda.addTopic")}
          </button>
          <button type="button" className={dangerClass} onClick={onRemove}>
            {t("meetings.agenda.clear")}
          </button>
        </div>
      )}
    </section>
  );
}
