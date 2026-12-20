#!/bin/bash
# One typecheck at a time per slot, at most two on this computer (the master's rule for the mini).
export PATH=/opt/homebrew/bin:$HOME/.bun/bin:$PATH; while :; do for i in 1 2; do if mkdir /tmp/r7-tc.$i.lock 2>/dev/null; then nice -n 10 bun run typecheck; rc=$?; rmdir /tmp/r7-tc.$i.lock; exit $rc; fi; done; sleep 5; done
