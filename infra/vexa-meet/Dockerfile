# Vexa Lite for Google Meet with signed-in bots.
#
# Vexa's signed-in ("authenticated") bots save and restore the bot account's browser
# session with the AWS CLI (`aws s3 sync`), which the Lite image does not ship. This adds
# the official AWS CLI v2 from Amazon, the way Vexa's own bot image installs it.
ARG VEXA_LITE_IMAGE=vexaai/vexa-lite:v012
FROM ${VEXA_LITE_IMAGE}
ARG TARGETARCH
RUN set -eu; \
    case "${TARGETARCH:-arm64}" in arm64) arch=aarch64 ;; amd64) arch=x86_64 ;; *) echo "unsupported arch ${TARGETARCH}"; exit 1 ;; esac; \
    python3 -c "import sys, urllib.request, zipfile; urllib.request.urlretrieve(sys.argv[1], '/tmp/awscliv2.zip'); zipfile.ZipFile('/tmp/awscliv2.zip').extractall('/tmp')" \
      "https://awscli.amazonaws.com/awscli-exe-linux-${arch}.zip"; \
    chmod -R u+x /tmp/aws; \
    /tmp/aws/install; \
    rm -rf /tmp/aws /tmp/awscliv2.zip; \
    aws --version
