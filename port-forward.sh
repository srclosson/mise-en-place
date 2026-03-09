#!/bin/bash
# Port forward mise-en-place for local testing
# Forwards both frontend (:8080) and API (:3001)

echo "🍲 Mise en Place — forwarding:"
echo "   Frontend → http://localhost:8080"
echo "   API      → http://localhost:3001"
echo ""
echo "Press Ctrl+C to stop"
echo ""

# Forward both in parallel
kubectl port-forward -n mise-en-place svc/mise-en-place 8080:80 &
PID1=$!

kubectl port-forward -n mise-en-place svc/mise-en-place-api 3001:3001 &
PID2=$!

# Clean up both on exit
trap "kill $PID1 $PID2 2>/dev/null" EXIT
wait
