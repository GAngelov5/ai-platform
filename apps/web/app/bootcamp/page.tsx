"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { stageOfPosition, type BootcampDetail, type BootcampView } from "@platform/contracts";
import { useT, type Translate } from "@platform/ui";
import { api, ApiRequestError } from "../../lib/api";
import { useSession } from "../../lib/useSession";
import { Header } from "../Header";
import { buttonClass, dangerClass, inputClass, primaryClass } from "../meetings/ui";
import { NewBootcamp } from "./NewBootcamp";

const progressText = (t: Translate, b: BootcampView): string => {
  if (b.planStatus === "ready") return t("bootcamp.planReady");
  if (b.planStatus === "pending") return t("bootcamp.planWriting");
  const stage = stageOfPosition(b.position);
  return stage === null ? t("bootcamp.stagePrep") : t("bootcamp.stageReached", { n: stage, stage: t(`bootcamp.stage.${stage}`) });
};

/** A person's bootcamps, newest first. */
export default function BootcampsPage() {
  const { me, config, refresh } = useSession();
  const { t } = useT();
  const [bootcamps, setBootcamps] = useState<BootcampView[]>();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (me === null) window.location.href = "/";
  }, [me]);

  const on = config?.bootcampEnabled === true;
  const load = useCallback(async () => {
    try {
      setBootcamps(await api<BootcampView[]>("/api/bootcamps"));
    } catch {
      setBootcamps((b) => b ?? []);
      setError(t("bootcamp.error.failed"));
    }
  }, [t]);
  useEffect(() => {
    if (me && on) void Promise.resolve().then(load);
  }, [me, on, load]);

  const failed = (e: unknown) => {
    setError(t(e instanceof ApiRequestError && e.status === 409 ? "bootcamp.error.conflict" : "bootcamp.error.failed"));
    void load();
  };
  const rename = async (b: BootcampView, name: string) => {
    setError(undefined);
    try {
      const { bootcamp } = await api<BootcampDetail>(`/api/bootcamps/${b.id}`, { method: "PATCH", body: { revision: b.revision, name } });
      setBootcamps((all) => all?.map((x) => (x.id === b.id ? bootcamp : x)));
    } catch (error) {
      failed(error);
    }
  };
  const remove = async (b: BootcampView) => {
    if (!window.confirm(t("bootcamp.deleteConfirm", { name: b.name }))) return;
    setError(undefined);
    try {
      await api<unknown>(`/api/bootcamps/${b.id}`, { method: "DELETE" });
      setBootcamps((all) => all?.filter((x) => x.id !== b.id));
    } catch (error) {
      failed(error);
    }
  };

  const newButton = (
    <button type="button" onClick={() => setCreating(true)} className={primaryClass}>
      {t("bootcamp.new")}
    </button>
  );
  const body = () => {
    if (config !== undefined && !on) return <p className="text-muted">{t("bootcamp.off")}</p>;
    if (bootcamps === undefined) return <p className="text-muted">{t("common.loading")}</p>;
    if (bootcamps.length === 0) {
      if (creating) return null;
      return (
        <div className="flex flex-col items-center gap-3 rounded-[16px] border border-dashed border-line-strong p-8 text-center text-muted">
          <div>
            <p className="font-semibold text-ink-2">{t("bootcamp.empty")}</p>
            <p className="mt-1 text-[13.5px]">{t("bootcamp.emptyText")}</p>
          </div>
          {newButton}
        </div>
      );
    }
    return (
      <ul aria-label={t("bootcamp.list")} className="m-0 flex list-none flex-col gap-2 p-0">
        {bootcamps.map((b) => (
          <BootcampRow key={b.id} bootcamp={b} onRename={(name) => rename(b, name)} onDelete={() => void remove(b)} />
        ))}
      </ul>
    );
  };

  return (
    <>
      <Header me={me} config={config} onLogout={() => void refresh()} active="bootcamp" />
      <main className="mx-auto max-w-[1100px] px-6 py-7">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-[26px] font-bold tracking-tight">{t("bootcamp.title")}</h1>
            <p className="mt-1 max-w-[760px] text-muted">{t("bootcamp.subtitle")}</p>
          </div>
          {on && !creating && bootcamps !== undefined && bootcamps.length > 0 && newButton}
        </div>
        {error !== undefined && (
          <p role="alert" className="mb-4 rounded-lg bg-alert-bg px-3 py-2 text-[13.5px] text-alert-ink">
            {error}
          </p>
        )}
        {on && creating && <NewBootcamp config={config} onCancel={() => setCreating(false)} />}
        {body()}
      </main>
    </>
  );
}

function BootcampRow({ bootcamp: b, onRename, onDelete }: { bootcamp: BootcampView; onRename: (name: string) => Promise<void>; onDelete: () => void }) {
  const { t, when } = useT();
  const [name, setName] = useState<string>();
  const save = async (value: string) => {
    await onRename(value);
    setName(undefined);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name !== undefined) void save(name);
  };
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[14px] border border-line bg-surface px-4 py-3">
      {name === undefined ? (
        <Link href={`/bootcamp/${b.id}`} className="min-w-0 flex-1 truncate font-bold text-ink no-underline hover:text-brand">
          {b.name}
        </Link>
      ) : (
        <form onSubmit={submit} className="flex min-w-[260px] flex-1 gap-2">
          <input autoFocus required maxLength={120} aria-label={t("bootcamp.new.name")} value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
          <button type="submit" disabled={name.trim() === ""} className={buttonClass}>
            {t("bootcamp.save")}
          </button>
          <button type="button" onClick={() => setName(undefined)} className={buttonClass}>
            {t("bootcamp.cancel")}
          </button>
        </form>
      )}
      <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${b.planStatus === "ready" ? "bg-ok-bg text-brand" : "bg-panel text-ink-2"}`}>{progressText(t, b)}</span>
      <span className="text-[13px] text-muted tabular-nums">{when(b.createdAt)}</span>
      {name === undefined && (
        <span className="flex gap-2">
          <button type="button" aria-label={t("bootcamp.renameNamed", { name: b.name })} onClick={() => setName(b.name)} className={buttonClass}>
            {t("bootcamp.rename")}
          </button>
          <button type="button" aria-label={t("bootcamp.deleteNamed", { name: b.name })} onClick={onDelete} className={dangerClass}>
            {t("bootcamp.delete")}
          </button>
        </span>
      )}
    </li>
  );
}
