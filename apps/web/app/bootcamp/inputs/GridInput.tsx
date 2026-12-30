"use client";

import { MAX_THINGS_IN_DETAIL, type AnswerValue, type QuestionId } from "@platform/contracts";
import { useT } from "@platform/ui";
import { inputClass } from "../../meetings/ui";
import type { InputProps } from "./BasicInputs";
import type { Named } from "./ListInput";
import { NeedsEarlier } from "./NeedsEarlier";

const cell = "border-b border-line px-3 py-2";

/** One of the named things, or none. */
export function PickOne({ label, options, value, onChange, disabled }: { label: string; options: readonly Named[]; value: string | null; onChange: (id: string | null) => void; disabled?: boolean }) {
  // Something picked earlier may have been removed since.
  const known = options.some((o) => o.id === value) ? value : null;
  return (
    <select aria-label={label} disabled={disabled} value={known ?? ""} onChange={(e) => onChange(e.target.value === "" ? null : e.target.value)} className={inputClass}>
      <option value="">—</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
}

/** Question 8: teams down, tools across. */
export function UsageInput({ teams, systems, value, onChange, onGo }: InputProps<AnswerValue<"q8">> & { teams: readonly Named[]; systems: readonly Named[]; onGo: (position: string) => void }) {
  const { t } = useT();
  const missing: QuestionId[] = [];
  if (teams.length === 0) missing.push("q6");
  if (systems.length === 0) missing.push("q7");
  if (missing.length > 0) return <NeedsEarlier ids={missing} onGo={onGo} />;
  const has = (teamId: string, systemId: string) => value.uses.some((u) => u.teamId === teamId && u.systemId === systemId);
  const toggle = (teamId: string, systemId: string) =>
    onChange({ uses: has(teamId, systemId) ? value.uses.filter((u) => u.teamId !== teamId || u.systemId !== systemId) : [...value.uses, { teamId, systemId }] });
  return (
    <div className="overflow-x-auto">
      <table className="border-separate border-spacing-0 text-[14px]">
        <thead>
          <tr>
            <th className={`${cell} text-left`}>{t("bootcamp.team")}</th>
            {systems.map((s) => (
              <th key={s.id} scope="col" className={`${cell} max-w-[140px] font-semibold break-words`}>
                {s.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {teams.map((team) => (
            <tr key={team.id}>
              <th scope="row" className={`${cell} text-left font-semibold`}>
                {team.name}
              </th>
              {systems.map((s) => (
                <td key={s.id} className={`${cell} text-center`}>
                  <input type="checkbox" aria-label={t("bootcamp.teamUses", { team: team.name, tool: s.name })} checked={has(team.id, s.id)} onChange={() => toggle(team.id, s.id)} className="size-5 cursor-pointer accent-brand" />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Question 11: where each record is kept and who keeps it correct, for at most eight things. */
export function RecordsInput({
  things,
  teams,
  systems,
  value,
  onChange,
  onGo,
}: InputProps<AnswerValue<"q11">> & { things: readonly Named[]; teams: readonly Named[]; systems: readonly Named[]; onGo: (position: string) => void }) {
  const { t } = useT();
  if (things.length === 0) return <NeedsEarlier ids={["q10"]} onGo={onGo} />;
  const rows = value.records.filter((r) => things.some((x) => x.id === r.thingId) && (r.systemId !== null || r.teamId !== null));
  const full = rows.length >= MAX_THINGS_IN_DETAIL;
  const missing: QuestionId[] = [];
  if (systems.length === 0) missing.push("q7");
  if (teams.length === 0) missing.push("q6");
  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-left text-[14px]">
          <thead>
            <tr>
              <th className={cell}>{t("bootcamp.thing")}</th>
              <th className={cell}>{t("bootcamp.keptIn")}</th>
              <th className={cell}>{t("bootcamp.keptBy")}</th>
            </tr>
          </thead>
          <tbody>
            {things.map((thing) => {
              const row = rows.find((r) => r.thingId === thing.id) ?? { thingId: thing.id, systemId: null, teamId: null };
              const closed = full && !rows.some((r) => r.thingId === thing.id);
              const change = (next: typeof row) => onChange({ records: [...rows.filter((r) => r.thingId !== thing.id), next] });
              return (
                <tr key={thing.id}>
                  <th scope="row" className={`${cell} font-semibold`}>
                    {thing.name}
                  </th>
                  <td className={cell}>
                    <PickOne label={t("bootcamp.keptInOf", { name: thing.name })} disabled={closed} options={systems} value={row.systemId} onChange={(systemId) => change({ ...row, systemId })} />
                  </td>
                  <td className={cell}>
                    <PickOne label={t("bootcamp.keptByOf", { name: thing.name })} disabled={closed} options={teams} value={row.teamId} onChange={(teamId) => change({ ...row, teamId })} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {full && things.length > rows.length && <p className="text-[13px] text-muted">{t("bootcamp.listFull", { n: MAX_THINGS_IN_DETAIL })}</p>}
      {missing.length > 0 && <NeedsEarlier ids={missing} onGo={onGo} />}
    </div>
  );
}
