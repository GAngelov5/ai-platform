"""bgmasr: Bulgarian speech recognition (EmbeddingGemma 2 audio encoder + CTC)."""

from .pipeline import REPO_ID, BgASR

BgmASR = BgASR  # the same class under the bgm name

__all__ = ["BgASR", "BgmASR", "REPO_ID"]
__version__ = "1.0.0"
