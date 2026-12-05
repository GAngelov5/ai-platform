"""Old name of bgmasr (renamed 2026-11-30): `import bgasr` and `from bgasr.audio import ...` keep working."""
import importlib
import sys

from bgmasr import *  # noqa: F401,F403
from bgmasr import REPO_ID, BgASR, BgmASR  # noqa: F401

for _m in ("audio", "cli", "features", "lm", "model", "pipeline", "speakers", "timestamps", "units"):
    globals()[_m] = sys.modules[f"{__name__}.{_m}"] = importlib.import_module(f"bgmasr.{_m}")
