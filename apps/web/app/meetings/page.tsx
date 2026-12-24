"use client";

import { Fragment, useEffect, useState } from "react";
import Link from "next/link";
import type { MeetingView } from "@platform/contracts";
import { useT, type MessageKey } from "@platform/ui";
import { api } from "../../lib/api";
import { useSession } from "../../lib/useSession";
import { Header } from "../Header";
import { afterwards, badgeOf, badgeText, inProgress, LANG_KEY, lengthText, LIST_FILTERS, matchesFilter, matchesSearch, platformName, sourceOf, titleOf, versionRows, type ListFilter, type MeetingRow } from "./meetingView";
import { buttonClass, primaryClass } from "./ui";

/** How often the list is checked again while a meeting in it is live, being transcribed, or its protocol is being written. */
const LIST_POLL_MS = 5000;

const FILTER_KEY = { all: "meetings.filter.all", attention: "meetings.filter.attention", approved: "meetings.filter.approved" } as const satisfies Record<ListFilter, MessageKey>;

const versionsOf = (row: MeetingRow) => (row.previous ? [row.meeting, row.previous] : [row.meeting]);
const inFilter = (row: MeetingRow, f: ListFilter) => versionsOf(row).some((m) => matchesFilter(m, f));

/** All of a person's meetings, newest first. Creating one is its own page. */
export default function MeetingsPage() {
  const { me, config, refresh } = useSession();
  const { t, when } = useT();
  const [meetings, setMeetings] = useState<MeetingView[]>();
  const [filter, setFilter] = useState<ListFilter>("all");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (me === null) window.location.href = "/";
  }, [me]);

  useEffect(() => {
    if (!me) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const list = await api<MeetingView[]>("/api/meetings");
        if (cancelled) return;
        setMeetings(list);
        if (list.some(inProgress)) {
          timer = setTimeout(() => {
            void load();
          }, LIST_POLL_MS);
        }
      } catch {
        if (!cancelled) setMeetings((m) => m ?? []);
      }
    };
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [me]);

  /** What a row shows under its title: the file name or link when the title is the meeting type. */
  const secondary = (m: MeetingView) => (m.title?.trim() ? (afterwards(m) ? m.meetingLink : sourceOf(t, m)) : afterwards(m) ? "" : sourceOf(t, m));
  const sourceText = (m: MeetingView) => `${platformName(t, m.platform)} · ${t(LANG_KEY[m.language])}`;
  // A row is shown (and counted once) when either of its versions fits: an approved protocol with a new draft is still approved.
  const rows = versionRows(meetings ?? []);
  const inSearch = (row: MeetingRow) => versionsOf(row).some((m) => matchesSearch([titleOf(t, m), secondary(m), sourceText(m), when(m.createdAt)], query));
  const shown = rows.filter((row) => inFilter(row, filter) && inSearch(row));
  const count = (f: ListFilter) => rows.filter((row) => inFilter(row, f)).length;
  const previousText = (m: MeetingView) => (m.approvedAt ? t("meetings.previousVersionRow", { n: m.version, when: when(m.approvedAt) }) : t("meetings.version", { n: m.version }));

  const badge = (m: MeetingView) => (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold whitespace-nowrap ${badgeOf(m)}`}>
      {m.status === "active" && <span className="size-2 animate-pulse rounded-full bg-live" aria-hidden />}
      {badgeText(t, m)}
    </span>
  );
  const newButton = config?.meetingsEnabled && (
    <Link href="/meetings/new" className={`${primaryClass} inline-flex items-center !text-on-brand no-underline`}>
      {t("meetings.newButton")}
    </Link>
  );

  return (
    <>
      <Header me={me} config={config} onLogout={() => void refresh()} active="meetings" />
      <main className="mx-auto max-w-[1400px] px-6 py-7">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-[26px] font-bold tracking-tight">{t("meetings.title")}</h1>
            <p className="mt-1 max-w-[760px] text-muted">{t("meetings.subtitle")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {config?.meetingBotEnabled && (
              <Link href="/meetings/new?source=invite" className={`${buttonClass} inline-flex min-h-10 items-center !text-ink no-underline`}>
                {t("meetings.invite.title")}
              </Link>
            )}
            {newButton}
          </div>
        </div>

        {meetings === undefined ? (
          <p className="text-muted">{t("common.loading")}</p>
        ) : meetings.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-[16px] border border-dashed border-line-strong p-8 text-center text-muted">
            <div>
              <p className="font-semibold text-ink-2">{t("meetings.emptyTitle")}</p>
              <p className="mt-1 text-[13.5px]">{t("meetings.emptyText")}</p>
            </div>
            {newButton}
          </div>
        ) : (
          <section aria-label={t("meetings.list")}>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <div role="group" aria-label={t("meetings.filter.label")} className="flex flex-wrap gap-1.5">
                {LIST_FILTERS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={filter === f}
                    onClick={() => setFilter(f)}
                    className={`min-h-9 cursor-pointer rounded-full px-3.5 text-[13px] font-semibold ${filter === f ? "border border-brand bg-brand-soft text-brand" : "border border-line bg-surface text-ink-2 hover:border-line-strong"}`}
                  >
                    {t(FILTER_KEY[f])} · {count(f)}
                  </button>
                ))}
              </div>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("meetings.search")}
                aria-label={t("meetings.search")}
                className="ml-auto min-h-9 w-full max-w-[320px] rounded-[10px] border border-line-strong bg-canvas px-3 text-[14px] text-ink outline-none focus:border-brand sm:w-auto sm:min-w-[260px]"
              />
            </div>

            {shown.length === 0 ? (
              <p className="rounded-[16px] border border-dashed border-line-strong p-6 text-center text-muted">{t("meetings.noMatch")}</p>
            ) : (
              <>
                <table className="hidden w-full border-separate border-spacing-0 overflow-hidden rounded-[16px] border border-line bg-surface text-left text-[14px] md:table">
                  <thead>
                    <tr className="text-[12px] tracking-wide text-muted uppercase">
                      <th className="border-b border-line px-4 py-2.5 font-bold">{t("meetings.col.meeting")}</th>
                      <th className="border-b border-line px-4 py-2.5 font-bold">{t("meetings.col.date")}</th>
                      <th className="border-b border-line px-4 py-2.5 font-bold">{t("meetings.col.source")}</th>
                      <th className="border-b border-line px-4 py-2.5 font-bold">{t("meetings.col.length")}</th>
                      <th className="border-b border-line px-4 py-2.5 font-bold">{t("meetings.col.protocol")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map(({ meeting: m, previous }) => (
                      <Fragment key={m.id}>
                      <tr className="relative hover:bg-panel [&:not(:last-child)>td]:border-b [&>td]:border-line">
                        <td className="max-w-[420px] px-4 py-3">
                          {/* The title's link covers the whole row, so a click anywhere opens the meeting. */}
                          <Link href={`/meetings/${m.id}`} className="block truncate font-bold text-ink no-underline after:absolute after:inset-0 hover:text-brand">
                            {titleOf(t, m)}
                          </Link>
                          {secondary(m) && <span className="block truncate text-[12.5px] text-muted">{secondary(m)}</span>}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-ink-2">{when(m.createdAt)}</td>
                        <td className="px-4 py-3 text-ink-2">{sourceText(m)}</td>
                        <td className="px-4 py-3 whitespace-nowrap text-ink-2 tabular-nums">{lengthText(m.durationSeconds)}</td>
                        <td className="px-4 py-3">{badge(m)}</td>
                      </tr>
                      {/* The approved version the draft above replaces, to open and copy from. */}
                      {previous && (
                        <tr className="relative bg-panel hover:text-brand [&:not(:last-child)>td]:border-b [&>td]:border-line">
                          <td colSpan={5} className="px-4 py-1.5 pl-8 text-[12.5px]">
                            <Link href={`/meetings/${previous.id}`} className="text-muted no-underline after:absolute after:inset-0 hover:text-brand">
                              {previousText(previous)}
                            </Link>
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>

                <ul className="m-0 flex flex-col gap-2 p-0 md:hidden">
                  {shown.map(({ meeting: m, previous }) => (
                    <li key={m.id} className="list-none">
                      <Link href={`/meetings/${m.id}`} className="flex min-h-[68px] flex-col gap-1 rounded-[14px] border border-line bg-surface px-3.5 py-3 text-ink no-underline hover:border-line-strong">
                        <span className="min-w-0 truncate font-bold">{titleOf(t, m)}</span>
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] text-muted">{when(m.createdAt)}</span>
                          {badge(m)}
                        </span>
                      </Link>
                      {previous && (
                        <Link href={`/meetings/${previous.id}`} className="mt-1 ml-4 flex min-h-9 items-center rounded-[10px] border border-line bg-panel px-3 text-[12.5px] text-muted no-underline">
                          {previousText(previous)}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}
      </main>
    </>
  );
}
