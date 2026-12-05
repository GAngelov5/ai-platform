"""Who speaks when: speaker split of a whole recording, and every word labelled with its speaker.

    16 kHz audio -> 16 s windows every 8 s
        -> the first 4 layers of the EmbeddingGemma 2 audio encoder (fine-tuned for this task)
        -> a small head: activity of up to 4 local speakers per 40 ms frame
        -> one ECAPA voice embedding per (window, local speaker) from its single-speaker audio
        -> average-linkage clustering of all embeddings of the file (cosine >= 0.45; two local speakers of one
           window are never joined); speakers with under 5 s in the whole file join the closest one
        -> per frame the window whose centre is nearest decides
    turns -> a partition of the recording (overlaps to the longer turn, gaps to the turn before)
    words -> the speaker of the segment that holds the middle of the word

Weights: speakers.safetensors (head.* = the head, enc_layers.* = the 4 fine-tuned encoder layers); the other encoder
weights are google/embeddinggemma-2's. ECAPA = speechbrain/spkrec-ecapa-voxceleb (Apache 2.0, downloaded on first use).
Needs `pip install speechbrain` (the "speakers" extra).
"""

import bisect
import json
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from .features import LogMel
from .model import TransformerBlock

SR = 16000
FPS = 25  # encoder frames per second


class _Stop(Exception):
    pass


def _stop_hook(mod, inp, out):
    raise _Stop


class DiarHead(nn.Module):
    def __init__(self, n_states: int, enc_dim: int, d: int, n_layers: int, n_heads: int, slots: int):
        super().__init__()
        self.layer_logits = nn.Parameter(torch.zeros(n_states))
        self.norm = nn.LayerNorm(enc_dim)
        self.proj = nn.Linear(enc_dim, d)
        self.pos_conv = nn.Conv1d(d, d, 15, padding=7, groups=d)
        self.blocks = nn.ModuleList([TransformerBlock(d, n_heads, 4) for _ in range(n_layers)])
        self.out_norm = nn.LayerNorm(d)
        self.out = nn.Linear(d, slots)

    def forward(self, acts, mask):
        w = torch.softmax(self.layer_logits.float(), 0)
        h = sum(w[i] * a.float() for i, a in enumerate(acts))
        x = self.proj(self.norm(h))
        x = x + F.gelu(self.pos_conv((x * mask[..., None]).transpose(1, 2)).transpose(1, 2))
        am = mask[:, None, None, :]
        for b in self.blocks:
            x = b(x, am)
        return self.out(self.out_norm(x))  # logits (B, T, slots)


class SpeakerSplit:
    def __init__(self, cfg: dict, state: dict, device: torch.device):
        from .model import load_encoder

        self.cfg, self.device = cfg, device
        self.win = float(cfg["win"])
        self.n_states = int(cfg["states"])
        self.mel = LogMel(cfg["encoder_id"]).to(device)
        enc = load_encoder(cfg["encoder_id"])  # bfloat16, as in training
        enc.load_state_dict({k[len("enc_layers."):]: v for k, v in state.items() if k.startswith("enc_layers.")},
                            strict=False)
        if device.type != "cuda":
            enc.float()  # no bf16 autocast off the GPU
        self._acts: list[torch.Tensor] = []
        grab = lambda mod, inp, out: self._acts.append(out[0] if isinstance(out, tuple) else out)  # noqa: E731
        enc.subsample_conv_projection.register_forward_hook(grab)
        for layer in enc.layers:
            layer.register_forward_hook(grab)
        # registered after its grab hook: layer n_states - 2 stores its output, then the forward pass ends there
        enc.layers[self.n_states - 2].register_forward_hook(_stop_hook)
        self.enc = enc.to(device).eval()
        self.head = DiarHead(self.n_states, enc.config.hidden_size, cfg["d"], cfg["layers"], cfg["heads"],
                             cfg["slots"]).to(device).eval()
        self.head.load_state_dict({k[len("head."):]: v for k, v in state.items() if k.startswith("head.")})
        self._ecapa = None

    @classmethod
    def from_pretrained(cls, root, device: torch.device) -> "SpeakerSplit":
        from safetensors.torch import load_file

        root = Path(root)
        return cls(json.loads((root / "speakers.json").read_text()), load_file(str(root / "speakers.safetensors")),
                   device)

    # ------------------------------------------------------------------------------------------ the head
    def _autocast(self):
        return torch.autocast("cuda", dtype=torch.bfloat16) if self.device.type == "cuda" else torch.autocast(
            "cpu", enabled=False)

    @torch.no_grad()
    def _encode(self, wav, lens):
        with self._autocast():
            feats, fmask = self.mel(wav, lens)
            self._acts.clear()
            try:
                self.enc(feats.to(next(self.enc.parameters()).dtype), fmask, return_dict=True)
            except _Stop:
                pass
        acts, self._acts = self._acts[:self.n_states], []
        T = acts[0].shape[1]
        n = torch.clamp(torch.div(lens + 639, 640, rounding_mode="floor"), max=T)  # 25 fps = 640 samples
        return acts, torch.arange(T, device=lens.device)[None] < n[:, None]

    @torch.no_grad()
    def _probs(self, x, win, hop):
        """[(window start s, activity probabilities (T, slots))]."""
        starts = [0.0]
        while starts[-1] + win < len(x) / SR:
            starts.append(starts[-1] + hop)
        out = []
        nb = max(1, int(256 // win))
        for i in range(0, len(starts), nb):
            b = starts[i:i + nb]
            ws = [x[int(s * SR):int((s + win) * SR)] for s in b]
            wav = torch.zeros(len(ws), max(len(w) for w in ws))
            for j, w in enumerate(ws):
                wav[j, :len(w)] = torch.from_numpy(w)
            lens = torch.tensor([len(w) for w in ws], device=self.device)
            acts, mask = self._encode(wav.to(self.device), lens)
            with self._autocast():
                p = torch.sigmoid(self.head(acts, mask).float()).cpu().numpy()
            for j, s in enumerate(b):
                out.append((s, p[j, :int(np.ceil(len(ws[j]) / SR * FPS))]))
        return out

    # ------------------------------------------------------------------------------------------ voices
    def _ecapa_model(self):
        if self._ecapa is None:
            from speechbrain.inference.speaker import EncoderClassifier

            # loaded on the CPU, then moved: speechbrain's own device setup calls torch.cuda.set_device, which
            # ZeroGPU's start-up CUDA emulation does not intercept ("Low-level CUDA init reached")
            m = EncoderClassifier.from_hparams(source="speechbrain/spkrec-ecapa-voxceleb", run_opts={"device": "cpu"})
            if self.device.type != "cpu":
                m.mods.to(self.device)
                m.device = str(self.device)
            self._ecapa = m
        return self._ecapa

    @torch.no_grad()
    def _embed(self, chunks, max_s=64.0):
        """L2-normalised ECAPA embeddings of 1-D float32 arrays, in batches of <= max_s padded seconds."""
        m = self._ecapa_model()
        order = list(np.argsort([len(c) for c in chunks]))
        res = [None] * len(chunks)
        batches, cur = [], []
        for j in order:
            if cur and (len(cur) + 1) * len(chunks[j]) > max_s * SR:
                batches.append(cur)
                cur = []
            cur.append(j)
        if cur:
            batches.append(cur)
        for idx in batches:
            L = max(len(chunks[j]) for j in idx)
            wav = torch.zeros(len(idx), L)
            for k, j in enumerate(idx):
                wav[k, :len(chunks[j])] = torch.from_numpy(chunks[j])
            rel = torch.tensor([len(chunks[j]) / L for j in idx])
            e = m.encode_batch(wav.to(self.device), rel.to(self.device))[:, 0].float().cpu().numpy()
            for k, j in enumerate(idx):
                res[j] = e[k] / max(np.linalg.norm(e[k]), 1e-8)
        return np.stack(res) if res else np.zeros((0, 192), np.float32)

    # ------------------------------------------------------------------------------------------ the split
    def diarize(self, x: np.ndarray, theta: float = 0.45, min_spk_s: float = 5.0, threshold: float = 0.5,
                min_s: float = 0.5, min_emb_s: float = 1.0, max_emb_s: float = 16.0) -> list[dict]:
        """x: 16 kHz mono float32 -> [{"speaker", "start", "end"}] (may overlap; speakers numbered by first speech)."""
        if len(x) < SR // 2:
            return []
        win, hop = self.win, self.win / 2
        wins = self._probs(x, win, hop)
        n = int(np.ceil(len(x) / SR * FPS))
        S = wins[0][1].shape[1]
        slots, chunks, own = [], [], []
        acts = []
        for w, (s, p) in enumerate(wins):
            a = p > threshold
            acts.append(a)
            single = a.sum(1) == 1
            a0 = int(round(s * FPS))
            for i in range(S):
                if a[:, i].sum() < min_s * FPS:
                    continue
                slots.append((w, i))
                fr = np.where(a[:, i] & single)[0][:int(max_emb_s * FPS)]
                if len(fr) >= min_emb_s * FPS:
                    idx = ((a0 + fr)[:, None] * (SR // FPS) + np.arange(SR // FPS)[None]).ravel()
                    chunks.append(x[idx[idx < len(x)]])
                    own.append(len(slots) - 1)
        if not slots:
            return []
        E = self._embed(chunks)
        if len(E) == 0:
            return []
        pos = {k: r for r, k in enumerate(own)}
        cannot, by_w = set(), {}
        for k, (w, i) in enumerate(slots):
            if k in pos:
                by_w.setdefault(w, []).append(pos[k])
        for ks in by_w.values():
            for a_ in ks:
                for b_ in ks:
                    if a_ < b_:
                        cannot.add((a_, b_))
        cl = _ahc(E, cannot, theta)
        lab = np.full(len(slots), -1)
        for k, r in pos.items():
            lab[k] = cl[r]
        for k, (w, i) in enumerate(slots):  # short slots: the cluster they share most frames with nearby
            if lab[k] >= 0:
                continue
            a0 = int(round(wins[w][0] * FPS))
            mine = np.zeros(n, bool)
            seg = acts[w][:, i]
            mine[a0:a0 + len(seg)] = seg[:max(0, n - a0)]
            best, bl = 0, -1
            for k2, (w2, i2) in enumerate(slots):
                if lab[k2] < 0 or w2 == w or abs(w2 - w) > 2:
                    continue
                b0 = int(round(wins[w2][0] * FPS))
                seg2 = acts[w2][:, i2]
                ov = int((mine[b0:b0 + len(seg2)] & seg2[:max(0, n - b0)]).sum())
                if ov > best:
                    best, bl = ov, lab[k2]
            lab[k] = bl
        G = int(lab.max()) + 1 if (lab >= 0).any() else 0
        A = np.zeros((n, max(1, G)), bool)
        slot_lab = dict(zip(slots, lab))
        bnd = [0] + [int(round((wins[w][0] + (win - hop) / 2) * FPS)) for w in range(1, len(wins))] + [n]
        for w, (s, p) in enumerate(wins):
            a0 = int(round(s * FPS))
            g0, g1 = max(bnd[w], a0), min(bnd[w + 1], a0 + len(p), n)
            if g1 <= g0:
                continue
            for i in range(S):
                g = slot_lab.get((w, i), -1)
                if g >= 0:
                    A[g0:g1, g] |= acts[w][g0 - a0:g1 - a0, i]
        if min_spk_s > 0 and A.shape[1] > 1:
            tot = A.sum(0)
            A = _merge_cols(A, lab, pos, E, [g for g in range(A.shape[1]) if tot[g] >= min_spk_s * FPS], n)
        segs = []
        for g in range(A.shape[1]):
            d = np.diff(np.r_[0, A[:, g].astype(int), 0])
            for a, b in zip(np.where(d == 1)[0], np.where(d == -1)[0]):
                if b - a >= 3:
                    segs.append((a / FPS, min(b / FPS, len(x) / SR), g))
        segs.sort()
        order = {}
        for _, _, g in segs:
            order.setdefault(g, len(order))
        return [{"speaker": order[g], "start": round(float(a), 2), "end": round(float(b), 2)} for a, b, g in segs]


def _ahc(E, cannot, theta):
    """Average-linkage agglomerative clustering on cosine similarity; cannot = pairs never in one cluster."""
    n = len(E)
    S = E @ E.T
    np.fill_diagonal(S, -np.inf)
    C = np.zeros((n, n), bool)
    for i, j in cannot:
        C[i, j] = C[j, i] = True
    size = np.ones(n)
    alive = np.ones(n, bool)
    label = np.arange(n)
    while True:
        M = np.where(C, -np.inf, S)
        M[~alive, :] = -np.inf
        M[:, ~alive] = -np.inf
        i, j = divmod(int(np.argmax(M)), n)
        if not np.isfinite(M[i, j]) or M[i, j] < theta:
            break
        S[i, :] = (S[i, :] * size[i] + S[j, :] * size[j]) / (size[i] + size[j])
        S[:, i] = S[i, :]
        S[i, i] = -np.inf
        C[i, :] |= C[j, :]
        C[:, i] = C[i, :]
        size[i] += size[j]
        alive[j] = False
        label[label == j] = i
    return np.unique(label, return_inverse=True)[1]


def _merge_cols(A, lab, pos, E, big, n):
    """Columns not in `big` join the big column with the closest centroid (or the most active one within 2 s)."""
    cent = {}
    for k, r in pos.items():
        if lab[k] >= 0:
            cent.setdefault(int(lab[k]), []).append(E[r])
    big = [g for g in big if g in cent]
    if not big:
        return A
    Cb = np.stack([np.mean(cent[g], 0) for g in big])
    Cb /= np.linalg.norm(Cb, axis=1, keepdims=True)
    for g in range(A.shape[1]):
        if g in big:
            continue
        if g in cent:
            c = np.mean(cent[g], 0)
            h = big[int(np.argmax(Cb @ (c / max(np.linalg.norm(c), 1e-8))))]
        else:
            fr = np.where(A[:, g])[0]
            if not len(fr):
                continue
            lo_, hi_ = max(0, fr[0] - 2 * FPS), min(n, fr[-1] + 2 * FPS + 1)
            h = big[int(np.argmax(A[lo_:hi_][:, big].sum(0)))]
        A[:, h] |= A[:, g]
    return A[:, big]


# ---------------------------------------------------------------------------------------------- turns -> words
STEP = 0.01
MIN_SHARE = 0.01
MIN_RUN = 0.5


def _runs(lab):
    cut = np.flatnonzero(np.diff(lab)) + 1
    st = np.r_[0, cut]
    en = np.r_[cut, len(lab)]
    return [(int(lab[a]), int(a), int(b)) for a, b in zip(st, en)]


def partition(turns: list[dict], duration: float) -> list[tuple[int, float, float]]:
    """Turns (may overlap / leave gaps) -> [(speaker, start, end)] covering the whole recording: an overlap goes to
    the longer turn, a gap to the turn before; speakers under 1 % of the time and runs under 0.5 s join neighbours."""
    n = max(1, int(round(duration / STEP)))
    lab = np.full(n, -1, np.int64)
    tot = {}
    for t in turns:
        tot[t["speaker"]] = tot.get(t["speaker"], 0.0) + max(0.0, t["end"] - t["start"])
    allt = sum(tot.values()) or 1.0
    keep = {s for s, v in tot.items() if v / allt >= MIN_SHARE}
    for t in sorted((t for t in turns if t["speaker"] in keep), key=lambda t: t["end"] - t["start"]):
        a, b = max(0, int(round(t["start"] / STEP))), min(n, int(round(t["end"] / STEP)))
        lab[a:b] = t["speaker"]
    if (lab < 0).all():
        return [(0, 0.0, duration)]
    idx = np.where(lab >= 0, np.arange(n), 0)
    np.maximum.accumulate(idx, out=idx)
    first = int(np.flatnonzero(lab >= 0)[0])
    lab = lab[idx]
    lab[:first] = lab[first]
    out = []
    for s, a, b in _runs(lab):
        if out and ((b - a) * STEP < MIN_RUN or s == out[-1][0]):
            out[-1] = (out[-1][0], out[-1][1], b)
        else:
            out.append((s, a, b))
    if len(out) > 1 and (out[0][2] - out[0][1]) * STEP < MIN_RUN:
        out[1] = (out[1][0], out[0][1], out[1][2])
        out.pop(0)
    merged = []
    for s, a, b in out:
        if merged and merged[-1][0] == s:
            merged[-1] = (s, merged[-1][1], b)
        else:
            merged.append((s, a, b))
    order = {}
    for s, _, _ in merged:
        order.setdefault(s, len(order))
    return [(order[s], round(a * STEP, 2), round(min(b * STEP, duration), 2)) for s, a, b in merged]


def label(words: list[dict], segs: list[tuple[int, float, float]]) -> list[dict]:
    """Each word gets "spk" = the speaker of the segment holding the middle of the word."""
    starts = [a for _, a, _ in segs]
    return [dict(w, spk=segs[max(0, bisect.bisect_right(starts, (w["start"] + w["end"]) / 2) - 1)][0]) for w in words]


def turns_text(words: list[dict]) -> list[dict]:
    """Labelled words -> [{"speaker", "start", "end", "text"}], one entry per change of speaker."""
    out = []
    for w in words:
        if out and out[-1]["speaker"] == w["spk"]:
            out[-1]["text"] += " " + w["w"]
            out[-1]["end"] = w["end"]
        else:
            out.append({"speaker": w["spk"], "start": w["start"], "end": w["end"], "text": w["w"]})
    return out


def mark_view(words: list[dict]) -> list[dict]:
    """The speaker split AND the recognizer's "|" marks together ("не е или, а е и"): words labelled with "spk" whose
    text may hold "|" -> words without marks, speakers refined. Without any mark the words come back unchanged.
      1. the marks cut the word list into pieces (a mark glued to / inside a word splits it; its time is shared);
      2. inside a piece the split's own changes stay where both sides are solid (>= 3 words or >= 1.5 s); shorter
         flickers take the speaker of the solid part next to them, so a border drawn a word or two off lands on the mark;
      3. a short piece (<= 3 words, <= 2 s) fenced by marks that the split gave to the same speaker as both neighbours
         is a short answer the split missed: with exactly two speakers it goes to the other one;
      4. a mark between two long stretches of one speaker changes nothing (it may be a false mark).
    (Port of the web page's markView().)"""
    if not any("|" in w["w"] for w in words):
        return words
    out, ch = [], 0
    for w in words:
        parts = w["w"].split("|")
        n = sum(1 for x in parts if x.strip())
        k = 0
        for i, x in enumerate(parts):
            if i > 0:
                ch += 1  # a mark: the next piece belongs to a new turn
            x = x.strip()
            if not x:
                continue
            a = w["start"] + (w["end"] - w["start"]) * k / n
            b = w["start"] + (w["end"] - w["start"]) * (k + 1) / n
            o = dict(w, w=x, start=round(a, 3), end=round(b, 3), _c=ch)
            if "orig" in o:  # the language model only moved a mark: not a changed word
                g = "" if k else " ".join(str(o["orig"]).replace("|", " ").split())
                if k or g == x:
                    del o["orig"]
                else:
                    o["orig"] = g
            k += 1
            out.append(o)
    if not out:
        return out

    def dur(ix):
        return sum(max(0.01, out[i]["end"] - out[i]["start"]) for i in ix)

    P = []
    for i, o in enumerate(out):
        if not P or out[P[-1][0]]["_c"] != o["_c"]:
            P.append([])
        P[-1].append(i)
    L = [None] * len(out)
    for ix in P:
        runs = []
        for i in ix:
            h = out[i]["spk"]
            if runs and runs[-1][0] == h:
                runs[-1][1].append(i)
            else:
                runs.append((h, [i]))
        solid = [len(r) >= 3 or dur(r) >= 1.5 for _, r in runs]
        if not any(solid):
            t = {}
            for h, r in runs:
                t[h] = t.get(h, 0.0) + dur(r)
            best = max(t, key=lambda h: t[h])  # first one on ties, as the page's stable sort
            for i in ix:
                L[i] = best
        else:
            for k, (h, r) in enumerate(runs):
                if not solid[k]:
                    j = k - 1
                    while j >= 0 and not solid[j]:
                        j -= 1
                    if j < 0:
                        j = k + 1
                        while not solid[j]:
                            j += 1
                    h = runs[j][0]
                for i in r:
                    L[i] = h
    alls = list(dict.fromkeys(L))
    if len(alls) == 2:
        for k in range(1, len(P) - 1):
            ix, s = P[k], L[P[k][0]]
            if len(ix) <= 3 and dur(ix) <= 2 and all(L[i] == s for i in ix) and L[P[k - 1][-1]] == s \
                    and L[P[k + 1][0]] == s:
                for i in ix:
                    L[i] = alls[1] if alls[0] == s else alls[0]
    res = []
    for o, s in zip(out, L):
        q = dict(o, spk=s)
        del q["_c"]
        res.append(q)
    return res
