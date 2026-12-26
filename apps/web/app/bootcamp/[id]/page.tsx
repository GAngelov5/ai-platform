"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import type { BootcampDetail } from "@platform/contracts";
import { useT } from "@platform/ui";
import { api, ApiRequestError } from "../../../lib/api";
import { useSession } from "../../../lib/useSession";
import { Header } from "../../Header";
import { buttonClass } from "../../meetings/ui";

const TABS = ["preparation", "interview", "map", "plan"] as const;
type Tab = (typeof TABS)[number];

/** One bootcamp: preparation, interview, map and plan. */
export default function BootcampPage() {
  const { id } = useParams<{ id: string }>();
  const { me, config, refresh } = useSession();
  const { t } = useT();
  const wanted = useSearchParams().get("tab");
  const tab: Tab = TABS.find((x) => x === wanted) ?? "interview";
  const [detail, setDetail] = useState<BootcampDetail>();
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (me === null) window.location.href = "/";
  }, [me]);
  useEffect(() => {
    if (!me) return;
    void api<BootcampDetail>(`/api/bootcamps/${id}`).then(setDetail, (error: unknown) => {
      if (error instanceof ApiRequestError && error.status === 404) setMissing(true);
    });
  }, [me, id]);

  return (
    <>
      <Header me={me} config={config} onLogout={() => void refresh()} active="bootcamp" />
      <main className="mx-auto max-w-[1400px] px-6 py-6">
        {missing && <Missing />}
        {!missing && detail === undefined && <p className="text-muted">{t("common.loading")}</p>}
        {!missing && detail !== undefined && (
          <>
            <nav aria-label={t("bootcamp.back")} className="mb-1 text-[13px]">
              <Link href="/bootcamp" className="text-muted hover:text-brand">
                {t("bootcamp.title")}
              </Link>
            </nav>
            <h1 className="text-[24px] font-bold tracking-tight">{detail.bootcamp.name}</h1>
            <Tabs id={id} current={tab} />
            <p className="text-muted">{t("bootcamp.soon")}</p>
          </>
        )}
      </main>
    </>
  );
}

function Tabs({ id, current }: { id: string; current: Tab }) {
  const { t } = useT();
  return (
    <nav aria-label={t("bootcamp.tabs")} className="mt-3 mb-5 flex flex-wrap gap-1 border-b border-line">
      {TABS.map((x) => (
        <Link
          key={x}
          href={`/bootcamp/${id}?tab=${x}`}
          aria-current={x === current ? "page" : undefined}
          className={`-mb-px border-b-2 px-3.5 py-2 text-sm font-semibold no-underline ${x === current ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"}`}
        >
          {t(`bootcamp.tab.${x}`)}
        </Link>
      ))}
    </nav>
  );
}

function Missing() {
  const { t } = useT();
  return (
    <div className="rounded-[16px] border border-dashed border-line-strong p-8 text-center">
      <h1 className="text-[20px] font-bold">{t("bootcamp.notFound")}</h1>
      <p className="mt-1 text-muted">{t("bootcamp.notFoundText")}</p>
      <Link href="/bootcamp" className={`${buttonClass} mt-4 inline-flex items-center !text-ink no-underline`}>
        {t("bootcamp.back")}
      </Link>
    </div>
  );
}
