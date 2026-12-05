"""Optional language model: KenLM 5-gram beam search over the CTC output (pyctcdecode).

Without it the text is the most likely unit of every 40 ms frame (greedy). With it a beam search keeps the best
64 hypotheses and scores every finished word with a 5-gram model of Bulgarian web text, which fixes misspelled and
glued words and rare words that sound alike. Needs `pip install kenlm pygtrie hypothesis` (the "lm" extra) and
`pip install --no-deps pyctcdecode==0.5.0` (its own pin numpy<2 would break transformers; it runs fine on numpy 2).

The CTC units are Gemma SentencePiece pieces ("▁" = word start), so pyctcdecode runs in its BPE mode; case and
punctuation come from the pieces. The 5-gram model was built on lower-cased text without punctuation, so every beam
word is scored in that form (_NormLM). Only the top TOPK units of every frame are kept between the recognition and the
beam search (the search ignores units below e^-5 anyway): this keeps an hour of audio at ~12 MB instead of ~3 GB.
"""

import multiprocessing as mp
import os
import re
import unicodedata

import numpy as np

TOPK = 32
FLOOR = -50.0  # log-probability of the units that were not kept
FREE_WORD_CHARS = 18

_PUNCT_RE = re.compile(r"[^\w\s]|_")
_STRESS = dict.fromkeys(map(ord, "̀́"))


def norm_word(text: str) -> str:
    """The 5-gram model's text form: lower case, no stress marks, ѝ -> и, ѐ / ё -> е, punctuation -> space."""
    s = unicodedata.normalize("NFD", text.lower()).translate(_STRESS)
    s = unicodedata.normalize("NFC", s).replace("ѝ", "и").replace("ѐ", "е").replace("ё", "е")
    return " ".join(_PUNCT_RE.sub(" ", s).split())


def _make_decoder(labels, path, alpha, beta):
    import logging

    import kenlm

    logging.getLogger("pyctcdecode").setLevel(logging.ERROR)  # "no unigrams" / "UNK token": expected here
    from pyctcdecode import Alphabet, BeamSearchDecoderCTC
    from pyctcdecode.language_model import LOG_BASE_CHANGE_FACTOR, LanguageModel

    class _NormLM(LanguageModel):
        def score_partial_token(self, partial_token):
            # pyctcdecode without a unigram list scores EVERY unfinished word as unknown, so beams that drop the end
            # of a long word win ("счетоводство" -> "счетовод"); no penalty up to FREE_WORD_CHARS, then it returns
            # (else a run of unknown words gets glued into one giant word)
            if self._char_trie is not None:
                return super().score_partial_token(partial_token)
            return self.unk_score_offset * max(0, len(partial_token) - FREE_WORD_CHARS) / 6.0

        def score(self, prev_state, word, is_last_word=False):
            sc, st = 0.0, prev_state
            ws = norm_word(word).split()
            for w in ws:
                end = kenlm.State()
                sc += self._kenlm_model.BaseScore(st, w, end) + (0.0 if w in self._kenlm_model else self.unk_score_offset)
                st = end
            if is_last_word:
                sc += self._get_raw_end_score(st)
            return self.alpha * sc * LOG_BASE_CHANGE_FACTOR + (self.beta if ws else 0.0), st

    cfg = kenlm.Config()
    cfg.load_method = kenlm.LoadMethod.LAZY  # memory-mapped: pages are read as they are used, shared by the workers
    return BeamSearchDecoderCTC(Alphabet.build_alphabet(labels), _NormLM(kenlm.Model(path, cfg), alpha=alpha, beta=beta))


_DEC = None


def _init(labels, path, alpha, beta):
    global _DEC
    _DEC = _make_decoder(labels, path, alpha, beta)


def _dense(vals, idx, n_units):
    lp = np.full((vals.shape[0], n_units), FLOOR, np.float32)
    np.put_along_axis(lp, idx.astype(np.int64), vals.astype(np.float32), axis=1)
    return lp


def _decode(job):
    vals, idx, n_units, beam = job
    b = _DEC.decode_beams(_dense(vals, idx, n_units), beam_width=beam)[0]
    return [(w, int(a), int(e)) for w, (a, e) in b[2]]


class KenLMDecoder:
    """decode(pieces) with pieces = [(top-k log-probs (T, K) float16, their unit ids (T, K) int16)] -> per piece
    [(word, first frame, end frame)]. workers > 1: a process pool (fork; create it before anything starts CUDA)."""

    def __init__(self, path: str, labels: list[str], alpha: float = 0.15, beta: float = 1.0, beam: int = 64,
                 workers: int = 1):
        self.path, self.labels, self.alpha, self.beta, self.beam = path, labels, alpha, beta, beam
        self.n_units = len(labels)
        self.workers = max(1, workers)
        self._pool = None
        # built here first: a missing / broken file fails now, not as pool workers dying in a loop
        self._dec = _make_decoder(labels, path, alpha, beta)
        if self.workers > 1:
            ctx = mp.get_context("fork" if "fork" in mp.get_all_start_methods() else "spawn")
            self._pool = ctx.Pool(self.workers, initializer=_init, initargs=(labels, path, alpha, beta))

    def decode(self, pieces):
        jobs = [(v, i, self.n_units, self.beam) for v, i in pieces]
        if self._pool is not None:
            return self._pool.map(_decode, jobs, chunksize=1)
        return [[(w, int(a), int(e)) for w, (a, e) in
                 self._dec.decode_beams(_dense(v, i, n), beam_width=b)[0][2]] for v, i, n, b in jobs]

    def close(self):
        if self._pool is not None:
            self._pool.terminate()
            self._pool = None


def default_workers() -> int:
    return max(1, min(8, (os.cpu_count() or 2) - 1))
