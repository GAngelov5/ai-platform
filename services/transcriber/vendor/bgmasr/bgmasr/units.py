"""CTC output units = a subset of the Gemma tokenizer's pieces (units.json: their Gemma token ids).

Unit ids: 0 = CTC blank, 1 = <unk>, 2.. = the kept Gemma tokens, in units.json order.
"""

import json

from transformers import AutoTokenizer

BLANK, UNK = 0, 1


class Units:
    def __init__(self, model_id: str, gemma_ids: list[int]):
        self.model_id = model_id
        self.tokenizer = AutoTokenizer.from_pretrained(model_id)
        self.gemma_ids = list(gemma_ids)

    def __len__(self) -> int:
        return len(self.gemma_ids) + 2

    def decode(self, unit_ids: list[int]) -> str:
        return self.tokenizer.decode([self.gemma_ids[u - 2] for u in unit_ids if u >= 2]).strip()

    @classmethod
    def load(cls, path: str) -> "Units":
        with open(path) as f:
            d = json.load(f)
        return cls(d["model_id"], d["gemma_ids"])
