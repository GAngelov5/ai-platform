"""The network: Google EmbeddingGemma 2 audio encoder + a small CTC "reader".

    wav --log-mel--> EmbeddingGemma 2 audio encoder (conformer, 25 frames/s; 6 of its layers fine-tuned here)
        --> learned softmax-weighted mix of its 13 hidden states
        --> Linear + depthwise conv + 6 pre-norm transformer layers (the reader)
        --> head over 8,800 text units (Gemma tokenizer pieces) + blank + unk
        --> CTC (greedy decoding)

The encoder's original weights come from the Apache-2.0 repository google/embeddinggemma-2; this repository stores
only what differs from it (the reader, the head and the fine-tuned encoder layers) in model.safetensors.
"""

from dataclasses import dataclass, fields

import torch
import torch.nn as nn
import torch.nn.functional as F
from transformers import AutoModel

from .features import LogMel


@dataclass
class ModelConfig:
    encoder_id: str = "google/embeddinggemma-2"
    vocab_size: int = 0  # CTC units incl. blank (0) and unk (1)
    d_model: int = 768
    n_layers: int = 6
    n_heads: int = 8
    ff_mult: int = 4
    conv_kernel: int = 15
    layer_mix: bool = True

    @classmethod
    def from_dict(cls, d: dict) -> "ModelConfig":
        names = {f.name for f in fields(cls)}
        return cls(**{k: v for k, v in d.items() if k in names})


class TransformerBlock(nn.Module):
    def __init__(self, d: int, n_heads: int, ff_mult: int):
        super().__init__()
        self.n_heads = n_heads
        self.norm1 = nn.LayerNorm(d)
        self.qkv = nn.Linear(d, 3 * d)
        self.proj = nn.Linear(d, d)
        self.norm2 = nn.LayerNorm(d)
        self.ff = nn.Sequential(nn.Linear(d, ff_mult * d), nn.GELU(), nn.Dropout(0.0), nn.Linear(ff_mult * d, d))

    def forward(self, x: torch.Tensor, attn_mask: torch.Tensor) -> torch.Tensor:
        B, T, D = x.shape
        q, k, v = self.qkv(self.norm1(x)).view(B, T, 3, self.n_heads, D // self.n_heads).permute(2, 0, 3, 1, 4)
        a = F.scaled_dot_product_attention(q, k, v, attn_mask=attn_mask)
        x = x + self.proj(a.transpose(1, 2).reshape(B, T, D))
        return x + self.ff(self.norm2(x))


def load_encoder(encoder_id: str) -> nn.Module:
    """The audio tower of EmbeddingGemma 2 (the text model is dropped). Loaded in bfloat16 (then used in float32):
    the model was trained on the bfloat16-rounded encoder weights, and loading them in full float32 changes ~7 % of
    the texts slightly."""
    full = AutoModel.from_pretrained(encoder_id, dtype=torch.bfloat16, vision_config=None)
    encoder = full.audio_tower
    del full
    return encoder


class GemmaCTC(nn.Module):
    def __init__(self, cfg: ModelConfig, encoder: nn.Module):
        super().__init__()
        self.cfg = cfg
        self.mel = LogMel(cfg.encoder_id)
        self.encoder = encoder.float().eval()
        for p in self.encoder.parameters():
            p.requires_grad_(False)
        n_enc_layers = encoder.config.num_hidden_layers
        enc_dim = encoder.config.hidden_size

        # the subsampler output + every conformer layer output, collected with hooks
        self._acts: list[torch.Tensor] = []
        grab = lambda mod, inp, out: self._acts.append(out[0] if isinstance(out, tuple) else out)  # noqa: E731
        self.encoder.subsample_conv_projection.register_forward_hook(grab)
        for layer in self.encoder.layers:
            layer.register_forward_hook(grab)

        d = cfg.d_model
        self.layer_logits = nn.Parameter(torch.zeros(n_enc_layers + 1)) if cfg.layer_mix else None
        self.in_norm = nn.LayerNorm(enc_dim)
        self.in_proj = nn.Linear(enc_dim, d)
        self.pos_conv = nn.Conv1d(d, d, cfg.conv_kernel, padding=cfg.conv_kernel // 2, groups=d)
        self.blocks = nn.ModuleList([TransformerBlock(d, cfg.n_heads, cfg.ff_mult) for _ in range(cfg.n_layers)])
        self.out_norm = nn.LayerNorm(d)
        self.to_text = nn.Linear(d, 512)
        self.unit_rows = nn.Parameter(torch.zeros(cfg.vocab_size - 2, 512))
        self.special_rows = nn.Parameter(torch.zeros(2, 512))  # blank, unk
        self.head_bias = nn.Parameter(torch.zeros(cfg.vocab_size))

    def forward(self, wav: torch.Tensor, wav_lens: torch.Tensor):
        """wav (B, L) float32 16 kHz in [-1, 1], zero padded -> CTC logits (B, T, V) float32 and lengths (B,)."""
        feats, feat_mask = self.mel(wav, wav_lens)
        self._acts.clear()
        out = self.encoder(feats, feat_mask, return_dict=True)
        acts, self._acts = self._acts, []
        mask = out.attention_mask
        if self.cfg.layer_mix:
            w = torch.softmax(self.layer_logits.float(), dim=0)
            h = sum(w[i] * a.float() for i, a in enumerate(acts))
        else:
            h = acts[-1].float()
        x = self.in_proj(self.in_norm(h))
        x = x + F.gelu(self.pos_conv((x * mask[..., None]).transpose(1, 2)).transpose(1, 2))
        attn_mask = mask[:, None, None, :]
        for blk in self.blocks:
            x = blk(x, attn_mask)
        t = self.to_text(self.out_norm(x))
        rows = torch.cat([self.special_rows, self.unit_rows], dim=0)
        logits = t.float() @ rows.float().t() + self.head_bias.float()
        return logits, mask.sum(1)

    def load_own_weights(self, state: dict) -> None:
        """model.safetensors: every weight except the encoder's unchanged ones (those come from encoder_id)."""
        missing, unexpected = self.load_state_dict(state, strict=False)
        missing = [k for k in missing if not k.startswith("encoder.")]
        if missing or unexpected:
            raise RuntimeError(f"model.safetensors does not fit: missing={missing[:5]} unexpected={unexpected[:5]}")


@torch.no_grad()
def greedy_decode(logits: torch.Tensor, lens: torch.Tensor) -> list[list[int]]:
    """Best-path CTC: argmax, collapse repeats, drop blanks (0)."""
    best = logits.argmax(-1).cpu()
    out = []
    for b in range(best.shape[0]):
        seq = best[b, : int(lens[b])]
        keep = torch.ones_like(seq, dtype=torch.bool)
        keep[1:] = seq[1:] != seq[:-1]
        seq = seq[keep]
        out.append(seq[seq != 0].tolist())
    return out
