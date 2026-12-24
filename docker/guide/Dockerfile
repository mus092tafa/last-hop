# The game's guide: Claude Code exactly as Anthropic publishes it, plus instructions about the game.
# The player signs in inside it with their own account. The sign-in stays in the Docker volume
# netgame-guide-home on this computer; the game never reads it.
FROM debian:bookworm-slim

RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ca-certificates curl procps git \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -m -s /bin/bash player \
 && mkdir -p /game/live /game/levels /home/player/.claude \
 && chown -R player:player /home/player/.claude

USER player
# The installer leaves a backup of its own settings behind, which would confuse the first start.
RUN curl -fsSL https://claude.ai/install.sh | bash && rm -rf /home/player/.claude/* /home/player/.claude.json

ENV PATH=/home/player/.local/bin:$PATH CLAUDE_CONFIG_DIR=/home/player/.claude
COPY GUIDE.md settings.json /opt/guide/
WORKDIR /game
CMD ["sleep", "infinity"]
