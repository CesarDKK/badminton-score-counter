#!/usr/bin/env bash
# Henter debian:trixie, som bygningen og testene kører i, og mærker det
# debian:trixie. Bruges af .github/workflows/tv-usb.yml.
#
# Docker Hub svarer jævnligt 429 på delte CI-maskiner. Uden login har hvert
# sted en grænse, så prøv det næste, hvis ét afviser.
set -euo pipefail

IMAGE=debian:trixie
for sted in public.ecr.aws/docker/library mirror.gcr.io/library docker.io/library; do
  if docker pull -q "$sted/$IMAGE" && docker tag "$sted/$IMAGE" "$IMAGE"; then
    echo "$IMAGE hentet fra $sted"
    exit 0
  fi
done
echo "::error::$IMAGE kunne ikke hentes"
exit 1
