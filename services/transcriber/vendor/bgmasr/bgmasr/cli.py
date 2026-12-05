"""Команден ред: bgmasr ФАЙЛ [ФАЙЛ ...] [--srt] [--json] [--speakers] [--no-speaker-marks] [--device cuda|mps|cpu]

Отпечатва текста на всеки файл; --srt / --json записват и ФАЙЛ.srt / ФАЙЛ.json до него.
"""

import argparse
import json
import sys
from pathlib import Path

from .pipeline import REPO_ID, BgASR


def main(argv=None):
    ap = argparse.ArgumentParser(prog="bgmasr", description="Разпознаване на българска реч")
    ap.add_argument("files", nargs="+")
    ap.add_argument("--model", default=REPO_ID, help="хранилище в Hugging Face или локална папка")
    ap.add_argument("--device", default=None)
    ap.add_argument("--batch-s", type=float, default=300.0, help="секунди звук в един пакет (по-малко на малки видеокарти)")
    ap.add_argument("--srt", action="store_true", help="запиши и ФАЙЛ.srt (субтитри)")
    ap.add_argument("--json", action="store_true", help="запиши и ФАЙЛ.json (текст + времена на думите)")
    ap.add_argument("--speakers", action="store_true", help="раздели по говорители (иска speechbrain); текст по реплики")
    ap.add_argument("--no-mark-help", action="store_true",
                    help="със --speakers: без знака „|“ при уточняването на говорителите")
    ap.add_argument("--lm", action="store_true", help="с езиковия модел KenLM (иска kenlm и pyctcdecode; сваля ~2 GB)")
    ap.add_argument("--no-speaker-marks", action="store_true", help='без „|“ при смяна на говорителя')
    a = ap.parse_args(argv)
    asr = BgASR.from_pretrained(a.model, device=a.device, batch_s=a.batch_s, lm=a.lm)
    for f in a.files:
        r = asr.transcribe(f, speaker_marks=not a.no_speaker_marks, speakers=a.speakers, lm=a.lm,
                           use_marks=not a.no_mark_help)
        if a.speakers:
            for t in r.get("turns", []):
                print(f"[Говорител {t['speaker'] + 1}] {t['text']}", flush=True)
        else:
            print(r["text"] if len(a.files) == 1 else f"{f}\t{r['text']}", flush=True)
        if a.srt:
            Path(f + ".srt").write_text(asr.srt(r["words"]), encoding="utf-8")
        if a.json:
            Path(f + ".json").write_text(json.dumps(r, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"[{f}: {r['audio_s']} s звук за {r['recognition_s']} s]", file=sys.stderr)


if __name__ == "__main__":
    main()
