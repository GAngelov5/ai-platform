"""Audio in: any file ffmpeg can read (or a numpy array) -> 16 kHz mono float32; long audio cut at quiet points."""

import shutil
import subprocess

import numpy as np

SR = 16000
# soxr, not ffmpeg's default resampler: the default one cost ~0.3 points of WER on 24 / 48 kHz sources
RESAMPLE = "aresample=resampler=soxr:precision=28"


def duration_s(path: str) -> float | None:
    """Duration from ffprobe (None if unknown / no ffprobe): lets a caller refuse a long file before decoding it."""
    if not shutil.which("ffprobe"):
        return None
    p = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                       capture_output=True, text=True)
    try:
        return float(p.stdout.strip())
    except ValueError:
        return None


def load_audio(path: str) -> np.ndarray:
    """16 kHz mono float32 in [-1, 1]. Uses ffmpeg when it is installed (any format, video too), else soundfile."""
    if shutil.which("ffmpeg"):
        cmd = ["ffmpeg", "-v", "error", "-nostdin", "-i", str(path), "-vn", "-ac", "1", "-af", RESAMPLE,
               "-ar", str(SR), "-f", "f32le", "pipe:1"]
        p = subprocess.run(cmd, capture_output=True)
        x = np.frombuffer(p.stdout, dtype=np.float32).copy()
        if p.returncode or not len(x):
            raise ValueError(f"cannot read audio from {path}: {p.stderr.decode(errors='replace')[-300:]}")
        return x
    import soundfile as sf  # no ffmpeg: wav / flac / ogg only

    x, sr = sf.read(str(path), dtype="float32", always_2d=True)
    return to_16k(x.mean(1), sr)


def to_16k(x: np.ndarray, sr: int) -> np.ndarray:
    """A numpy array -> 16 kHz mono float32. Integer PCM is scaled to [-1, 1]; 2-D input may be (samples, channels)
    or (channels, samples) (the shorter axis is taken as the channels)."""
    x = np.asarray(x)
    if np.issubdtype(x.dtype, np.integer):
        x = x.astype(np.float32) / float(np.iinfo(x.dtype).max + 1)
    x = x.astype(np.float32, copy=False)
    if x.ndim == 2:
        x = x.mean(0 if x.shape[0] < x.shape[1] else 1)
    elif x.ndim != 1:
        raise ValueError(f"audio array must be 1-D or 2-D, got shape {x.shape}")
    if sr == SR:
        return x
    import soxr

    return soxr.resample(x, sr, SR, quality="VHQ").astype(np.float32)


def pieces(x: np.ndarray, lo: float = 20.0, hi: float = 30.0) -> list[tuple[int, int]]:
    """(start, end) samples: audio longer than hi s is cut at the quietest 50 ms between lo and hi s of each window
    (the model was trained and evaluated on pieces of up to 30 s)."""
    out, i, f = [], 0, int(0.05 * SR)
    while len(x) - i > hi * SR:
        w = x[i + int(lo * SR):i + int(hi * SR)]
        rms = np.sqrt((w[:len(w) // f * f].reshape(-1, f) ** 2).mean(1))
        cut = i + int(lo * SR) + int(rms.argmin()) * f + f // 2
        out.append((i, cut))
        i = cut
    out.append((i, len(x)))
    return [(a, b) for a, b in out if b - a > 0.2 * SR]
