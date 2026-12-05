# Transcriber: Bulgarian speech recognition (bgmasr) for uploaded meeting recordings. CPU only.
# Build from the repository root: docker build -t ai-platform/transcriber services/transcriber
# The model (~3.2 GB with its language model, plus Google's 1.5 GB audio encoder) is downloaded into
# /models on first start, at a pinned commit; mount a volume there to keep it.
FROM python:3.12-slim

# ffmpeg reads any audio or video format; the rest builds KenLM.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg build-essential cmake zlib1g-dev libbz2-dev liblzma-dev \
      libboost-program-options-dev libboost-system-dev libboost-thread-dev libboost-test-dev libeigen3-dev \
 && rm -rf /var/lib/apt/lists/*

# torch and torchaudio from the same CPU build (a mismatched torchaudio breaks the speaker split).
RUN pip install --no-cache-dir torch torchaudio --index-url https://download.pytorch.org/whl/cpu

# The reviewed bgmasr code, vendored (see vendor/bgmasr/README.md). pyctcdecode without its deps: its numpy<2 pin
# would break transformers.
COPY vendor/bgmasr /opt/bgmasr
RUN pip install --no-cache-dir "/opt/bgmasr[speakers,lm]" \
 && pip install --no-cache-dir --no-deps pyctcdecode==0.5.0 \
 && apt-get purge -y build-essential cmake && apt-get autoremove -y

RUN useradd --create-home --uid 10001 transcriber && mkdir -p /models && chown transcriber /models
COPY server.py /app/server.py
USER transcriber
ENV HF_HOME=/models/hf BGMASR_MODEL_DIR=/models/bgmasr PYTHONUNBUFFERED=1 PORT=8090
WORKDIR /home/transcriber
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --start-period=600s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8090/health', timeout=3)"
CMD ["python", "/app/server.py"]
