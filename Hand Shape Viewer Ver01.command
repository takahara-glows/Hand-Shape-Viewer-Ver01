#!/bin/zsh
cd "$(dirname "$0")"

VERSION="monochrome-webcam-panel-20260511-001"
PORT=8081

while lsof -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; do
  PORT=$((PORT + 1))
done

URL="http://localhost:${PORT}/browser-demo.html?v=${VERSION}"

echo "Starting Hand Shape Viewer Ver01"
echo "Folder: $(pwd)"
echo "URL: ${URL}"
echo ""
echo "This window is the local HTML server."
echo "Keep it open while using the demo."
echo "Close this window to stop the server."
echo ""

open -a "Google Chrome" "$URL" 2>/dev/null || open "$URL"
python3 -m http.server "$PORT"
