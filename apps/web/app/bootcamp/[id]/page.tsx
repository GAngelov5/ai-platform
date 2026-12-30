"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useT } from "@platform/ui";
import { useSession } from "../../../lib/useSession";
import { Header } from "../../Header";
import { buttonClass } from "../../meetings/ui";
import { Interview, useGo } from "../Interview";
import { MapView } from "../MapView";
import { PlanView } from "../PlanView";
import { Preparation } from "../Preparation";
import { useBootcamp } from "../useBootcamp";

const TABS = ["preparation", "interview", "map", "plan"] as const;
type Tab = (typeof TABS)[number];

/** Without a tab in the address: where the person was. */
const startingTab = (position: string | undefined): Tab => (position === "prep" ? "preparation" : position === "done" ? "plan" : "interview");

/** One bootcamp: preparation, interview, map and plan. */
export default function BootcampPage() {
  const { id } = useParams<{ id: string }>();
  const { me, config, refresh } = useSession();
  const { t } = useT();
  const search = useSearchParams();
  const wanted = search.get("tab");
  const bootcamp = useBootcamp(me ? id : undefined);
  const { detail, missing, unreachable } = bootcamp;
  const tab: Tab = TABS.find((x) => x === wanted) ?? startingTab(detail?.bootcamp.position);
  const moves = useGo(bootcamp);
  const router = useRouter();
  const openQuestion = (position: string) => {
    moves.go(position);
    router.push(`/bootcamp/${id}?tab=interview`);
  };

  useEffect(() => {
    if (me === null) window.location.href = "/";
  }, [me]);

  return (
    <>
      <Header me={me} config={config} onLogout={() => void refresh()} active="bootcamp" />
      <main className="mx-auto max-w-[1400px] px-6 py-6">
        {missing && <Missing />}
        {!missing && detail === undefined && <p className="text-muted">{t(unreachable ? "bootcamp.unavailable" : "common.loading")}</p>}
        {!missing && detail !== undefined && (
          <>
            <nav aria-label={t("bootcamp.back")} className="mb-1 text-[13px]">
              <Link href="/bootcamp" className="text-muted hover:text-brand">
                {t("bootcamp.title")}
              </Link>
            </nav>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="mr-auto min-w-0 text-[24px] font-bold tracking-tight break-words">{detail.bootcamp.name}</h1>
              {(["report.md", "map.json"] as const).map((file) => (
                <a key={file} href={`/api/bootcamps/${id}/${file}`} download className={`${buttonClass} inline-flex items-center !text-ink no-underline`}>
                  {t(`bootcamp.download.${file}`)}
                </a>
              ))}
            </div>
            <Tabs id={id} current={tab} />
            {/* Both are kept while another tab is open, so nothing half-typed is lost. */}
            <div hidden={tab !== "preparation"}>
              <Preparation bootcamp={bootcamp} detail={detail} onQuestion={openQuestion} />
            </div>
            <div hidden={tab !== "interview"}>
              <Interview bootcamp={bootcamp} detail={detail} visible={tab === "interview"} onDone={() => router.push(`/bootcamp/${id}?tab=plan`)} {...moves} />
            </div>
            {tab === "map" && <MapView wide bootcamp={bootcamp} initial={search.get("item") ?? undefined} map={detail.map} onQuestion={openQuestion} />}
            {tab === "plan" && <PlanView bootcamp={bootcamp} detail={detail} onQuestion={openQuestion} onItem={(item) => router.push(`/bootcamp/${id}?tab=map&item=${encodeURIComponent(item)}`)} />}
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
