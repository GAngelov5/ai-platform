"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { BOOTCAMP_LANGUAGES, type BootcampDetail, type BootcampLanguage, type PublicConfig } from "@platform/contracts";
import { useT, type MessageKey } from "@platform/ui";
import { api } from "../../lib/api";
import { buttonClass, inputClass, primaryClass } from "../meetings/ui";

/** Where answers are processed, said before anything is typed. */
const modelNote = (config: PublicConfig): MessageKey => {
  if (config.modelProvider.startsWith("fake")) return "bootcamp.new.modelFake";
  return config.modelMode === "hybrid" ? "bootcamp.new.modelExternal" : "bootcamp.new.modelLocal";
};

const LANGUAGE_NAME = { en: "English", bg: "Български" } as const satisfies Record<BootcampLanguage, string>;

/** Starts a bootcamp: its name, and the language of everything the model writes. */
export function NewBootcamp({ config, onCancel }: { config: PublicConfig; onCancel: () => void }) {
  const { t, lang } = useT();
  const router = useRouter();
  const [name, setName] = useState("");
  const [language, setLanguage] = useState<BootcampLanguage>(lang);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const start = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const { bootcamp } = await api<BootcampDetail>("/api/bootcamps", { method: "POST", body: { name, language } });
      router.push(`/bootcamp/${bootcamp.id}`);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void start();
  };

  return (
    <form onSubmit={submit} aria-labelledby="new-bootcamp" className="mb-6 flex max-w-[680px] flex-col gap-4 rounded-[16px] border border-line bg-surface p-5">
      <h2 id="new-bootcamp" className="text-[18px] font-bold">
        {t("bootcamp.new.title")}
      </h2>
      <label className="flex flex-col gap-1 text-[13px] font-semibold text-ink-2">
        {t("bootcamp.new.name")}
        <input autoFocus required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("bootcamp.new.namePlaceholder")} className={inputClass} />
      </label>
      <fieldset className="m-0 border-0 p-0">
        <legend className="mb-1 p-0 text-[13px] font-semibold text-ink-2">
          {t("bootcamp.new.language")} <span className="font-normal text-muted">{t("bootcamp.new.languageHint")}</span>
        </legend>
        <div className="flex gap-4">
          {BOOTCAMP_LANGUAGES.map((l) => (
            <label key={l} lang={l} className="flex min-h-9 cursor-pointer items-center gap-2">
              <input type="radio" name="language" checked={language === l} onChange={() => setLanguage(l)} className="size-4 accent-brand" />
              {LANGUAGE_NAME[l]}
            </label>
          ))}
        </div>
      </fieldset>
      <p className={`rounded-lg px-3 py-2 text-[13.5px] ${config.modelProvider.startsWith("fake") ? "bg-warn-bg text-warn-ink" : "bg-panel text-ink-2"}`}>{t(modelNote(config))}</p>
      {failed && (
        <p role="alert" className="text-[13.5px] text-danger">
          {t("bootcamp.error.failed")}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || name.trim() === ""} className={primaryClass}>
          {busy ? t("bootcamp.new.starting") : t("bootcamp.new.start")}
        </button>
        <button type="button" onClick={onCancel} className={buttonClass}>
          {t("bootcamp.cancel")}
        </button>
      </div>
    </form>
  );
}
