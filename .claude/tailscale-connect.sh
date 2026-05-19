#!/bin/bash
# Installs Tailscale and connects to the user's network using TAILSCALE_AUTHKEY

set -e

if [ -z "$TAILSCALE_AUTHKEY" ]; then
  echo "[tailscale-connect] TAILSCALE_AUTHKEY is not set — skipping Tailscale setup."
  exit 0
fi

# Install Tailscale if not present
if ! command -v tailscale &>/dev/null; then
  echo "[tailscale-connect] Installing Tailscale..."
  curl -fsSL https://tailscale.com/install.sh | sh
fi

# Start the daemon if not running
if ! pgrep -x tailscaled &>/dev/null; then
  echo "[tailscale-connect] Starting tailscaled..."
  tailscaled --tun=userspace-networking --socks5-server=localhost:1055 &
  sleep 3
fi

# Connect (ephemeral node — disappears automatically when session ends)
echo "[tailscale-connect] Connecting to Tailscale network..."
tailscale up --authkey="$TAILSCALE_AUTHKEY" --hostname="claude-code-session" --accept-routes

echo "[tailscale-connect] Connected! IP addresses:"
tailscale ip
