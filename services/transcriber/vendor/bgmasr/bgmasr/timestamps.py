"""Word timestamps from the CTC output: the frames where greedy decoding emits each token.

The encoder gives one output per 40 ms (25 frames/s). A token's span = its run of argmax frames; a word = tokens from
one that starts with "▁" (SentencePiece word start) up to the next; its time = first frame of its first letter token ..
end of its last letter token (punctuation tokens are kept in the text but not in the timing). CTC is "peaky": starts
are good, ends tend to be early (the last token fires once, then blanks follow).
"""
import string

import torch

PUNCT = set(string.punctuation) | set("—–…„“”«»")


def _is_punct(tok: str) -> bool:
    t = tok.replace("▁", "")
    return bool(t) and all(c in PUNCT for c in t)


@torch.no_grad()
def word_spans(logits: torch.Tensor, length: int, units, frame_s: float, offset_s: float = 0.0) -> list[dict]:
    """logits: (T, V) of one utterance; returns [{"w", "start", "end", "conf"}] (seconds; conf = mean max prob)."""
    p = torch.softmax(logits[:length].float(), -1)
    conf, best = p.max(-1)
    best, conf = best.tolist(), conf.tolist()
    toks = []  # (unit, first frame, last frame, mean prob)
    for t, u in enumerate(best):
        if u == 0:
            continue
        if toks and toks[-1][0] == u and best[t - 1] == u:  # same token continued (no blank in between)
            k = toks[-1]
            toks[-1] = (u, k[1], t, k[3] + [conf[t]])
        else:
            toks.append((u, t, t, [conf[t]]))
    words, new_word = [], True
    for u, f0, f1, cs in toks:
        if u < 2:  # <unk>: no text
            continue
        g = units.gemma_ids[u - 2]
        s = units.tokenizer.convert_ids_to_tokens(g)
        if not s.replace("▁", ""):  # a bare word-start token: no letters, no timing; the next token starts a word
            new_word = True
            continue
        punct = _is_punct(s)
        if not words or ((s.startswith("▁") or new_word) and not punct):
            words.append({"g": [g], "f": [] if punct else [(f0, f1)], "pf": [(f0, f1)] if punct else [], "c": cs[:]})
        else:  # continuation of the word, or punctuation attached to it
            words[-1]["g"].append(g)
            words[-1]["pf" if punct else "f"].append((f0, f1))
            words[-1]["c"] += cs
        new_word = False
    out = []
    for w in words:
        text = units.tokenizer.decode(w["g"]).strip()
        if not text:
            continue
        if not w["f"] and out:  # punctuation only (e.g. a dash): glue to the previous word
            out[-1]["w"] += " " + text if text in ("—", "–") else text
            continue
        fr = w["f"] or w["pf"]  # a leading punctuation-only group keeps its own frames
        f0, f1 = min(a for a, _ in fr), max(b for _, b in fr)
        out.append({"w": text, "start": round(offset_s + f0 * frame_s, 2), "end": round(offset_s + (f1 + 1) * frame_s, 2),
                    "conf": round(sum(w["c"]) / len(w["c"]), 3)})
    return out


def srt(words: list[dict], max_s: float = 6.0, max_chars: int = 84) -> str:
    """Subtitle blocks: break after . ? ! … or when a block would exceed max_s / max_chars."""
    def ts(x):
        ms = int(round(x * 1000))
        return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"
    blocks, cur = [], []
    for w in words:
        if cur and (w["end"] - cur[0]["start"] > max_s or len(" ".join(x["w"] for x in cur + [w])) > max_chars):
            blocks.append(cur)
            cur = []
        cur.append(w)
        if w["w"][-1:] in ".?!…":
            blocks.append(cur)
            cur = []
    if cur:
        blocks.append(cur)
    return "".join(f"{i}\n{ts(b[0]['start'])} --> {ts(b[-1]['end'])}\n{' '.join(x['w'] for x in b)}\n\n"
                   for i, b in enumerate(blocks, 1))
