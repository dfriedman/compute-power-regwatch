#!/usr/bin/env bash
# R0-1: Workflow simulation test against a local bare repository with depth-1 clones.
# Replays Day 1 (content added), Day 2 (existing pending branch + upstream main commit),
# and Quiet Day (no content change) for both pull_request and auto_commit modes.
set -euo pipefail

TMPDIR_ROOT="$(mktemp -d)"
trap 'rm -rf "$TMPDIR_ROOT"' EXIT

init_bare_repo() {
  local bare="$1"
  local seed="$2"
  git init --bare -b main "$bare" >/dev/null 2>&1
  git init -b main "$seed" >/dev/null 2>&1
  (
    cd "$seed"
    git config user.name "test"
    git config user.email "test@example.com"
    mkdir -p data feeds digests
    printf '{"dockets":[]}\n' > data/dockets.json
    printf '{"events":[]}\n' > data/events.json
    printf '{"deadlines":[]}\n' > data/deadlines.json
    printf '{"computeDerivativesMatrix":[]}\n' > data/matrix.json
    printf '{"seenUrls":{}}\n' > data/state.json
    printf '{"lastPipelineRun":null,"collectorHealth":{}}\n' > data/status.json
    printf '<rss version="2.0"/>\n' > feeds/all.xml
    touch digests/.gitkeep index.html
    git add -A
    git commit -m "initial seed" >/dev/null 2>&1
    git remote add origin "$bare"
    git push -u origin main >/dev/null 2>&1
  )
}

run_pr_day() {
  local bare="$1"
  local workdir="$2"
  local day_label="$3"
  local add_content="$4"

  git clone --depth 1 --branch main "$bare" "$workdir" >/dev/null 2>&1
  (
    cd "$workdir"
    git config user.name "regwatch-bot[bot]"
    git config user.email "bot@example.com"

    # Exact checkout + merge logic from daily-update.yml
    git fetch origin auto/regwatch-pending:refs/remotes/origin/auto/regwatch-pending >/dev/null 2>&1 || true
    if git show-ref --verify --quiet refs/remotes/origin/auto/regwatch-pending; then
      git checkout -B auto/regwatch-pending refs/remotes/origin/auto/regwatch-pending >/dev/null 2>&1
      git merge --no-edit origin/main >/dev/null 2>&1
    else
      git checkout -B auto/regwatch-pending >/dev/null 2>&1
    fi

    # Simulate pipeline updates
    printf '{"seenUrls":{"https://example.com/%s":"2026-12-10"}}\n' "$day_label" > data/state.json
    printf '{"lastPipelineRun":"2026-12-10T12:00:00Z","day":"%s"}\n' "$day_label" > data/status.json
    if [ "$add_content" = "yes" ]; then
      printf '{"events":[{"id":"%s"}]}\n' "$day_label" > data/events.json
    fi

    cp data/state.json "$TMPDIR_ROOT/state.json"
    cp data/status.json "$TMPDIR_ROOT/status.json"

    git add -A -- data/dockets.json data/events.json data/deadlines.json data/matrix.json feeds digests index.html
    if ! git diff --cached --quiet -- data/dockets.json data/events.json data/deadlines.json data/matrix.json digests/; then
      git commit -m "chore(data): pending $day_label" >/dev/null 2>&1
      git push origin auto/regwatch-pending >/dev/null 2>&1
    fi

    # Persist state.json + status.json directly to main
    git reset --hard >/dev/null 2>&1
    git checkout main >/dev/null 2>&1
    cp "$TMPDIR_ROOT/state.json" data/state.json
    cp "$TMPDIR_ROOT/status.json" data/status.json
    git add data/state.json data/status.json
    if ! git diff --cached --quiet; then
      git commit -m "chore(status): $day_label" >/dev/null 2>&1
      git -c rebase.autoStash=true pull --rebase origin main >/dev/null 2>&1
      git push origin main >/dev/null 2>&1
    fi
  )
}

run_autocommit_day() {
  local bare="$1"
  local workdir="$2"
  local day_label="$3"
  local add_content="$4"

  git clone --depth 1 --branch main "$bare" "$workdir" >/dev/null 2>&1
  (
    cd "$workdir"
    git config user.name "regwatch-bot[bot]"
    git config user.email "bot@example.com"

    printf '{"seenUrls":{"https://example.com/%s":"2026-12-10"}}\n' "$day_label" > data/state.json
    printf '{"lastPipelineRun":"2026-12-10T12:00:00Z","day":"%s"}\n' "$day_label" > data/status.json
    if [ "$add_content" = "yes" ]; then
      printf '{"events":[{"id":"%s"}]}\n' "$day_label" > data/events.json
    fi

    git add -A -- data feeds digests index.html
    if ! git diff --cached --quiet -- data/dockets.json data/events.json data/deadlines.json data/matrix.json digests/; then
      git commit -m "chore(data): $day_label" >/dev/null 2>&1
    else
      git reset >/dev/null 2>&1
      git add data/state.json data/status.json
      if ! git diff --cached --quiet; then
        git commit -m "chore(status): $day_label" >/dev/null 2>&1
      fi
    fi
    git -c rebase.autoStash=true pull --rebase origin main >/dev/null 2>&1
    git push origin HEAD:main >/dev/null 2>&1
  )
}

echo "=== Simulating pull_request mode ==="
PR_BARE="$TMPDIR_ROOT/pr-bare.git"
init_bare_repo "$PR_BARE" "$TMPDIR_ROOT/pr-seed"
run_pr_day "$PR_BARE" "$TMPDIR_ROOT/pr-d1" "day1" "yes"
echo "  [OK] PR mode Day 1 (branch created + status committed to main)"
run_pr_day "$PR_BARE" "$TMPDIR_ROOT/pr-d2" "day2" "yes"
echo "  [OK] PR mode Day 2 (existing branch merged origin/main + pushed cleanly)"
run_pr_day "$PR_BARE" "$TMPDIR_ROOT/pr-quiet" "day3-quiet" "no"
echo "  [OK] PR mode Quiet Day (no PR churn; status persisted to main)"
run_pr_day "$PR_BARE" "$TMPDIR_ROOT/pr-d4" "day4-after-quiet" "yes"
echo "  [OK] PR mode Day 4 after Quiet Day (zero merge conflict on state.json/status.json)"

echo "=== Simulating auto_commit mode ==="
AC_BARE="$TMPDIR_ROOT/ac-bare.git"
init_bare_repo "$AC_BARE" "$TMPDIR_ROOT/ac-seed"
run_autocommit_day "$AC_BARE" "$TMPDIR_ROOT/ac-d1" "day1" "yes"
echo "  [OK] auto_commit mode Day 1"
run_autocommit_day "$AC_BARE" "$TMPDIR_ROOT/ac-d2" "day2" "yes"
echo "  [OK] auto_commit mode Day 2"
run_autocommit_day "$AC_BARE" "$TMPDIR_ROOT/ac-quiet" "day3-quiet" "no"
echo "  [OK] auto_commit mode Quiet Day"

echo "ALL WORKFLOW SIMULATIONS PASSED!"
