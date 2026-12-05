"""BgASR: load the model and transcribe Bulgarian speech.

    from bgmasr import BgASR
    asr = BgASR.from_pretrained()                 # this repository on Hugging Face (or a local folder)
    r = asr.transcribe("interview.mp3")           # any length; ffmpeg reads the file
    r["text"], r["words"]                          # words: [{"w", "start", "end", "conf"}] (seconds)
    asr.srt(r["words"])                            # subtitles
    r = asr.transcribe("interview.mp3", speakers=True)   # + who speaks when (needs `pip install speechbrain`)
    r["turns"]                                     # [{"speaker", "start", "end", "text"}]; every word has "spk"
    r = asr.transcribe("interview.mp3", lm=True)   # + KenLM language model (the "lm" extra + pyctcdecode)

Long audio is cut at quiet points into pieces of at most 30 s, which run in length-sorted batches.
"""

import json
import os
import re
import threading
import time
from pathlib import Path

import numpy as np
import torch

from .audio import SR, load_audio, pieces, to_16k
from .model import GemmaCTC, ModelConfig, greedy_decode, load_encoder
from .timestamps import srt as _srt
from .timestamps import word_spans
from .units import Units

REPO_ID = "monydochev/bgmasr"
FRAME_S = 0.04  # one encoder output per 40 ms
MARK = "|"  # the model writes "|" where the speaker changes
_MARK_RE = re.compile(r"\s*\|\s*")


def _device(device: str | None) -> torch.device:
    if device:
        return torch.device(device)
    if torch.cuda.is_available():
        return torch.device("cuda")
    if torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cpu")


class BgASR:
    def __init__(self, model: GemmaCTC, units: Units, device: torch.device, batch_s: float = 300.0, root=None,
                 repo_id: str | None = None, revision: str | None = None):
        self.model, self.units, self.device, self.batch_s, self.root = model, units, device, batch_s, root
        self.repo_id, self.revision = repo_id, revision
        self._spk = None
        self._lm = None
        self._lm_lock = threading.Lock()
        self._cuda_used = False
        self._lock = threading.Lock()  # one recognition at a time per instance (the encoder hooks share a list)

    @classmethod
    def from_pretrained(cls, path: str = REPO_ID, device: str | None = None, revision: str | None = None,
                        batch_s: float = 300.0, lm: bool = False, lm_workers: int | None = None) -> "BgASR":
        """path: a local folder with config.json / units.json / model.safetensors, or a Hugging Face repo id.
        batch_s: padded seconds of audio per batch (lower it on small GPUs; 300 s needs ~3.5 GB).
        lm: load the KenLM language model now (its worker processes start before the model goes to the GPU)."""
        from safetensors.torch import load_file

        if os.path.isdir(path):
            root = Path(path)
        else:
            from huggingface_hub import snapshot_download

            root = Path(snapshot_download(path, revision=revision, allow_patterns=[
                "config.json", "units.json", "model.safetensors", "speakers.json", "speakers.safetensors"]))
        cfg = ModelConfig.from_dict(json.loads((root / "config.json").read_text()))
        model = GemmaCTC(cfg, load_encoder(cfg.encoder_id))
        model.load_own_weights(load_file(str(root / "model.safetensors")))
        dev = _device(device)
        units = Units.load(str(root / "units.json"))
        if len(units) != cfg.vocab_size:
            raise RuntimeError(f"units.json has {len(units)} units, config.json says {cfg.vocab_size}")
        obj = cls(model.eval(), units, dev, batch_s, root, None if os.path.isdir(path) else path, revision)
        if lm:
            obj.language_model(lm_workers)
        obj.model = model.to(dev)
        obj._cuda_used = dev.type == "cuda"  # CUDA is initialised now: a later lazy language_model() does not fork
        return obj

    def _file(self, name: str) -> Path:
        """A file of the model folder; from the Hugging Face repo when the folder does not have it."""
        p = Path(self.root) / name
        if p.exists() or self.repo_id is None:
            return p
        from huggingface_hub import hf_hub_download

        return Path(hf_hub_download(self.repo_id, name, revision=self.revision))

    def language_model(self, workers: int | None = None):
        """The KenLM decoder (lm.json + the 5-gram file, ~2 GB, downloaded on first use). workers > 1 = a process
        pool: create it before anything starts CUDA (on Linux it forks)."""
        with self._lm_lock:
            if self._lm is None:
                from .lm import KenLMDecoder, default_workers

                cfg = json.loads(self._file("lm.json").read_text())
                labels = ["", "⁇"] + self.units.tokenizer.convert_ids_to_tokens(self.units.gemma_ids)
                n = default_workers() if workers is None else workers
                if self._cuda_used:  # forking after CUDA work can deadlock: one process (or from_pretrained(lm=True))
                    n = 1
                self._lm = KenLMDecoder(str(self._file(cfg["file"])), labels, cfg["alpha"], cfg["beta"],
                                        cfg["beam"], n)
        return self._lm

    def speaker_model(self):
        """The speaker-split model (speakers.safetensors next to the ASR model), loaded on first use."""
        if self._spk is None:
            from .speakers import SpeakerSplit

            if not (Path(self.root) / "speakers.safetensors").exists():
                raise FileNotFoundError("speakers.safetensors is not in " + str(self.root))
            self._spk = SpeakerSplit.from_pretrained(self.root, self.device)
        return self._spk

    # ------------------------------------------------------------------------------------------ recognition
    @torch.no_grad()
    def _recognize(self, x: np.ndarray, bd: list[tuple[int, int]], keep: bool = False) -> list[tuple]:
        """(text, words) for each (start, end) sample range of x, in length-sorted batches.
        keep: + (top-k log-probs float16, their unit ids int16) per frame, for the language model."""
        order = sorted(range(len(bd)), key=lambda i: bd[i][1] - bd[i][0])
        res: list = [None] * len(bd)
        i = 0
        cuda = self.device.type == "cuda"
        while i < len(order):
            j, mx = i, 0
            while j < len(order) and max(mx, bd[order[j]][1] - bd[order[j]][0]) * (j - i + 1) <= self.batch_s * SR:
                mx = max(mx, bd[order[j]][1] - bd[order[j]][0])
                j += 1
            j = max(j, i + 1)
            idx = order[i:j]
            lens = [bd[k][1] - bd[k][0] for k in idx]
            w = np.zeros((len(idx), max(lens)), np.float32)
            for r, k in enumerate(idx):
                w[r, :lens[r]] = x[bd[k][0]:bd[k][1]]
            wav = torch.from_numpy(w).to(self.device)
            wl = torch.tensor(lens, device=self.device)
            if cuda:  # bf16 on the GPU, as in training; fp32 elsewhere
                with torch.autocast("cuda", dtype=torch.bfloat16):
                    logits, ol = self.model(wav, wl)
            else:
                logits, ol = self.model(wav, wl)
            hyp = greedy_decode(logits, ol)
            if keep:
                from .lm import TOPK

                tv, ti = torch.log_softmax(logits.float(), -1).topk(TOPK, -1)
            for r, k in enumerate(idx):
                res[k] = (self.units.decode(hyp[r]),
                          word_spans(logits[r], int(ol[r]), self.units, FRAME_S, bd[k][0] / SR))
                if keep:
                    n = int(ol[r])
                    res[k] += (tv[r, :n].half().cpu().numpy(), ti[r, :n].short().cpu().numpy())
            i = j
        if cuda:
            torch.cuda.empty_cache()
        return res

    def transcribe(self, audio, sr: int | None = None, speaker_marks: bool = True, speakers: bool = False,
                   lm: bool = False, lm_later: bool = False, use_marks: bool = True) -> dict:
        """audio: a file path, or a numpy array (then give sr). Returns {"text", "words", "audio_s", "recognition_s"}.
        speaker_marks: keep the "|" the model writes where the speaker changes (False = drop it).
        speakers: also split the recording by speaker: every word gets "spk" (0, 1, ... in order of first speech),
        plus "turns" [{"speaker", "start", "end", "text"}], "speakers" (count) and "speakers_s" (seconds).
        use_marks (with speakers): the "|" marks help the split (speakers.mark_view: borders moved onto the marks,
        short answers the split missed); the marks are used up, so the text has none.
        lm: text and words from the KenLM beam search ("lm_s" = its seconds; words it changed keep the model's own
        spelling in "orig"). lm_later: keep what the search needs in "lm_input" and run it later with apply_lm()
        (e.g. on the CPU after a GPU worker returned)."""
        x = load_audio(audio) if isinstance(audio, (str, os.PathLike)) else to_16k(audio, sr or SR)
        if len(x) < 0.2 * SR:
            out = {"text": "", "words": [], "audio_s": round(len(x) / SR, 2), "recognition_s": 0.0}
            return out | ({"turns": [], "speakers": 0, "speakers_s": 0.0} if speakers else {})
        bd = pieces(x)
        with self._lock:
            t0 = time.time()
            res = self._recognize(x, bd, keep=lm or lm_later)
            dt = time.time() - t0
        words = [w for r in res for w in r[1]]  # with the "|" marks: they may still help the speaker split
        out = {"text": " ".join(r[0] for r in res if r[0]), "words": words, "audio_s": round(len(x) / SR, 2),
               "recognition_s": round(dt, 3)}
        marks = {"keep": speaker_marks, "help": bool(speakers and use_marks)}
        if lm or lm_later:
            out["lm_input"] = {"marks": marks, "pieces": [(a / SR, r[2], r[3]) for (a, _), r in zip(bd, res)]}
        if speakers:
            from .speakers import label, partition, turns_text

            t0 = time.time()
            with self._lock:
                turns = self.speaker_model().diarize(x)
            segs = partition(turns, len(x) / SR)
            out["segments"] = segs
            out["words"] = label(words, segs)
            out["speakers"] = len({s for s, _, _ in segs}) if turns and words else 0
            out["speakers_s"] = round(time.time() - t0, 3)
            if self.device.type == "cuda":
                torch.cuda.empty_cache()
        _finish(out, marks)
        if lm:
            self.apply_lm(out)
        return out

    def apply_lm(self, out: dict, workers: int | None = None) -> dict:
        """transcribe(..., lm_later=True)'s result -> text and words from the KenLM beam search (in place)."""
        inp = out.get("lm_input")
        if inp is None:
            return out
        t0 = time.time()
        dec = self.language_model(workers)
        found = dec.decode([(v, i) for _, v, i in inp["pieces"]])
        words = []
        for (off, v, _), ws in zip(inp["pieces"], found):
            pmax = np.exp(v[:, 0].astype(np.float32))
            for w, a, e in ws:
                e = max(e, a + 1)
                if w.strip():
                    words.append({"w": w, "start": round(off + a * FRAME_S, 2), "end": round(off + e * FRAME_S, 2),
                                  "conf": round(float(pmax[a:e].mean()), 3)})
        _mark_changes(words, out["words"])
        if "segments" in out:
            from .speakers import label

            words = label(words, out["segments"])
            if words and out.get("speakers", 0) == 0:
                out["speakers"] = len({w["spk"] for w in words})
        out["words"], out["text"] = words, " ".join(w["w"] for w in words)
        _finish(out, inp["marks"])
        out["lm_s"] = round(time.time() - t0, 3)
        out.pop("lm_input", None)  # only now: a failed search can be retried on the same result
        return out

    @staticmethod
    def srt(words: list[dict], max_s: float = 6.0, max_chars: int = 84) -> str:
        """Subtitles (SRT) from transcribe()["words"]. With speakers a block never spans two speakers and starts
        with "[Говорител N]" when the speaker changes."""
        if not words or "spk" not in words[0]:
            return _srt(words, max_s, max_chars)
        out, k, prev = [], 0, None
        groups, cur = [], []
        for w in words:
            if cur and w["spk"] != cur[-1]["spk"]:
                groups.append(cur)
                cur = []
            cur.append(w)
        if cur:
            groups.append(cur)
        for g in groups:
            for block in _srt(g, max_s, max_chars).strip().split("\n\n"):
                if not block:
                    continue
                num, times, text = block.split("\n", 2)
                k += 1
                tag = f"[Говорител {g[0]['spk'] + 1}] " if g[0]["spk"] != prev else ""
                prev = g[0]["spk"]
                out.append(f"{k}\n{times}\n{tag}{text}\n")
        return "\n".join(out) + ("\n" if out else "")


def _mark_changes(lm_words: list[dict], greedy_words: list[dict]) -> None:
    """Every word the language model changed or added gets "orig" = the model's own word(s) there ("" = added)."""
    import difflib

    from .lm import norm_word

    a = [norm_word(w["w"]) for w in greedy_words]
    b = [norm_word(w["w"]) for w in lm_words]
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op in ("replace", "insert"):
            orig = " ".join(w["w"] for w in greedy_words[i1:i2])
            for j in range(j1, j2):
                lm_words[j]["orig"] = orig


def _strip_marks(words: list[dict]) -> list[dict]:
    out = []
    for w in words:
        t = " ".join(_MARK_RE.sub(" ", w["w"]).split())
        if t:
            out.append(dict(w, w=t))
    return out


def _finish(out: dict, marks: dict) -> None:
    """Words that still hold the "|" marks (and "spk" with a speaker split) -> the final words, text and turns:
    the marks help the split (marks["help"]), or are kept as text (marks["keep"]), or are dropped."""
    words = out["words"]
    if marks["help"] and "segments" in out:
        from .speakers import mark_view

        words = mark_view(words)
        out["text"] = " ".join(w["w"] for w in words)
    elif not marks["keep"]:
        words = _strip_marks(words)
        out["text"] = " ".join(_MARK_RE.sub(" ", out["text"]).split())
    out["words"] = words
    if "segments" in out:
        from .speakers import turns_text

        out["turns"] = turns_text(words)
        if words:
            out["speakers"] = len({w["spk"] for w in words})
