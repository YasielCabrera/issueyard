#!/bin/sh
# Checks the allocator model (../model/Allocator.tla) with a pinned TLC.
#
#   check.sh                 the quick checks and the known findings (~15 s)
#   check.sh --deep          the deep checks (wider bounds, ~4 min) and the known findings
#   check.sh --mutants       the broken variants, each of which must fail
#   check.sh --all           quick, deep, findings and mutants
#   check.sh -j N            runs at once (default 4)
#   check.sh --only NAME     one run of ../model/runs.txt (repeat for more)
#   check.sh --list          the runs
#   check.sh --out DIR       where to put each run's .cfg and TLC output (default: a new temp folder)
#
# Exit: 0 every run did what runs.txt expects and no finding is listed.
#       1 a new violation, a mutant that no longer fails, or TLC could not run.
#       2 nothing new: only the known findings of runs.txt broke.
#       3 a known finding no longer breaks: runs.txt and SKILL.md are out of date.
set -u

TLC_VERSION=v1.7.4
TLC_SHA256=936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88
TLC_URL=https://github.com/tlaplus/tlaplus/releases/download/$TLC_VERSION/tla2tools.jar
RUN_SECONDS=${ALLOCATOR_RUN_SECONDS:-300}
PROPERTIES="EveryIssueGetsItsNumber"
SAFE="NoTwoIssuesShareANumber NumberNeverGivenToAnotherIssue NoDuplicateToRepair TableConstraints"

here=$(cd "$(dirname "$0")" && pwd)
model=$(dirname "$here")/model
cache=${ISSUEYARD_TLA_CACHE:-$HOME/.cache/issueyard-tla}/$TLC_VERSION
jar=$cache/tla2tools.jar

groups="check finding"
# Runs one TLC job in $dir and writes "<result>|<states>|<seconds>" to $dir/result.
run_tlc() { # dir checks workers
  start=$(date +%s)
  # Each JVM gets its own temp dir: TLC unpacks its standard modules there,
  # and parallel runs sharing one read each other's half-written files.
  mkdir -p "$1/tmp"
  (cd "$1" && perl -e 'alarm shift; exec @ARGV' "$RUN_SECONDS" \
    java -XX:+UseParallelGC -Djava.io.tmpdir="$1/tmp" ${ALLOCATOR_JAVA_OPTS:--Xmx2g} -cp "$jar" tlc2.TLC \
    -workers "$3" -metadir "$1/states" -config Allocator.cfg Allocator.tla > tlc.out 2>&1)
  code=$?
  seconds=$(( $(date +%s) - start ))
  rm -rf "$1/states" "$1/tmp"
  states=$(sed -n 's/.* \([0-9,]*\) distinct states found.*/\1/p' "$1/tlc.out" | tail -1)
  if grep -q "No error has been found" "$1/tlc.out"; then
    result=pass
  elif grep -q "Error: Invariant .* is violated" "$1/tlc.out"; then
    result=$(sed -n 's/^Error: Invariant \(.*\) is violated.*/\1/p' "$1/tlc.out" | head -1)
  elif grep -q "Temporal properties were violated" "$1/tlc.out"; then
    result=$2
  elif [ "$code" = 142 ]; then
    result="stopped after ${RUN_SECONDS}s"
  else
    result="TLC error"
  fi
  echo "$result|${states:-?}|$seconds" > "$1/result"
}

# Internal: the job pool below calls back with one job ("<dir>|<checks>").
if [ "${1:-}" = "--run-one" ]; then
  job=$3
  run_tlc "${job%%|*}" "${job#*|}" "$2" < /dev/null
  exit 0
fi

cores=$(getconf _NPROCESSORS_ONLN 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 2)
jobs=$(( cores >= 4 ? 4 : cores ))
only=""
out=""
while [ $# -gt 0 ]; do
  case $1 in
    --deep) groups="deep finding" ;;
    --mutants) groups="mutant" ;;
    --all) groups="check deep finding mutant" ;;
    -j) shift; jobs=$1 ;;
    --only) shift; only="$only $1" ;;
    --out) shift; out=$1 ;;
    --list) grep -v '^#' "$model/runs.txt" | grep . | cut -d'|' -f1-3; exit 0 ;;
    -h|--help) sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "check.sh: unknown argument $1" >&2; exit 1 ;;
  esac
  shift
done

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

command -v java >/dev/null 2>&1 || { echo "check.sh: java is not on PATH; TLC needs Java 11 or later." >&2; exit 1; }
if [ ! -f "$jar" ] || [ "$(sha256 "$jar")" != "$TLC_SHA256" ]; then
  mkdir -p "$cache"
  echo "Fetching TLC $TLC_VERSION into $cache"
  curl -fsSL -o "$jar.part" "$TLC_URL" || { echo "check.sh: could not download $TLC_URL" >&2; exit 1; }
  if [ "$(sha256 "$jar.part")" != "$TLC_SHA256" ]; then
    echo "check.sh: tla2tools.jar does not match the pinned SHA-256; not using it." >&2
    rm -f "$jar.part"
    exit 1
  fi
  mv "$jar.part" "$jar"
fi

if [ -z "$out" ]; then
  out=$(mktemp -d "${TMPDIR:-/tmp}/verify-allocator.XXXXXX")
else
  mkdir -p "$out"
fi
out=$(cd "$out" && pwd)

# Writes the run's .cfg: Allocator.cfg with the overrides and the checks of its line.
write_cfg() { # checks, overrides, file
  awk -v checks="$1" -v overrides="$2" -v properties="$PROPERTIES" '
    BEGIN {
      n = split(overrides, parts, ";")
      for (i = 1; i <= n; i++) {
        eq = index(parts[i], "=")
        if (eq == 0) continue
        key = substr(parts[i], 1, eq - 1); value = substr(parts[i], eq + 1)
        gsub(/^[ \t]+|[ \t]+$/, "", key); gsub(/^[ \t]+|[ \t]+$/, "", value)
        over[key] = value
      }
      live = index(" " properties " ", " " checks " ") > 0
    }
    /^\\\*/ { next }
    /^INVARIANTS/ { exit }
    /^SPECIFICATION/ { print "SPECIFICATION " (live ? "FairSpec" : "Spec"); next }
    /^(SYMMETRY|CONSTRAINT)/ { if (!live) print; next }
    /^  [A-Za-z]+ = / {
      if ($1 in over) { print "  " $1 " = " over[$1]; seen[$1] = 1; next }
    }
    { print }
    END {
      for (key in over) if (!(key in seen)) { print "check.sh: " key " is not a constant of Allocator.cfg" > "/dev/stderr"; bad = 1 }
      if (live) print "PROPERTY " checks
      else { print "INVARIANTS"; n = split(checks, c, " "); for (i = 1; i <= n; i++) print "  " c[i] }
      exit bad
    }' "$model/Allocator.cfg" > "$3"
}

trim() { echo "$1" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//'; }


# Pick the runs, write their configs, and start them, at most $jobs at a time.
workers=$(( cores / jobs > 0 ? cores / jobs : 1 ))
picked=""; bad_cfg=0
rm -f "$out/jobs"
echo "TLC $TLC_VERSION, $jobs runs at once, output in $out"
began=$(date +%s)
while IFS='|' read -r name group expected checks overrides; do
  name=$(trim "$name"); group=$(trim "${group:-}")
  case $name in ''|'#'*) continue ;; esac
  if [ -n "$only" ]; then
    case " $only " in *" $name "*) ;; *) continue ;; esac
  else
    case " $groups " in *" $group "*) ;; *) continue ;; esac
  fi
  overrides=$(trim "${overrides:-}")
  checks=$(trim "$(echo "$checks" | sed "s/SAFE/$SAFE/")")
  dir=$out/$name
  mkdir -p "$dir"
  rm -f "$dir/result"
  cp "$model/Allocator.tla" "$dir/Allocator.tla"
  if ! write_cfg "$checks" "$overrides" "$dir/Allocator.cfg"; then bad_cfg=1; continue; fi
  picked="$picked $name"
  echo "$dir|$checks" >> "$out/jobs"
done < "$model/runs.txt"
[ -f "$out/jobs" ] && tr '\n' '\0' < "$out/jobs" | xargs -0 -n1 -P "$jobs" sh "$0" --run-one "$workers"
rm -f "$out/jobs"

[ -n "$picked" ] || { echo "check.sh: no run matched." >&2; exit 1; }

# Report in runs.txt order.
new=$bad_cfg; known=0; stale=0
while IFS='|' read -r name group expected checks overrides; do
  name=$(trim "$name"); group=$(trim "${group:-}")
  case $name in ''|'#'*) continue ;; esac
  case " $picked " in *" $name "*) ;; *) continue ;; esac
  expected=$(trim "$expected")
  checks=$(trim "$(echo "$checks" | sed "s/SAFE/$SAFE/")")
  dir=$out/$name
  result="TLC error"; states="?"; seconds="?"
  [ -f "$dir/result" ] && IFS='|' read -r result states seconds < "$dir/result"
  detail="$states states, ${seconds}s"
  if [ "$result" = "$expected" ]; then
    case $group in
      check|deep) echo "PASS       $name ($detail)" ;;
      finding) known=1; echo "FINDING    $name: $result breaks, as SKILL.md \"Known findings\" says ($detail)" ;;
      mutant) echo "FAILS-OK   $name: $result breaks, as it must ($detail)" ;;
    esac
  elif [ "$group" = finding ] && [ "$result" = pass ]; then
    stale=1
    echo "FIXED?     $name: $expected no longer breaks ($detail). Move it to the checks in runs.txt and SKILL.md."
  elif [ "$result" = pass ]; then
    new=1
    echo "MISSED     $name: expected $expected to break and TLC found no error ($detail). $dir"
  else
    new=1
    case $result in
      "TLC error"|stopped*) echo "ERROR      $name: $result. $(grep -m1 -E '^Error|error' "$dir/tlc.out") $dir/tlc.out" ;;
      *) echo "VIOLATION  $name: $result breaks ($detail)."
         echo "           Read it with /statechart: spec $dir/Allocator.tla, config $dir/Allocator.cfg, view $model/view.mjs" ;;
    esac
  fi
done < "$model/runs.txt"
echo "Took $(( $(date +%s) - began ))s."

if [ "$new" = 1 ]; then echo "Result: NEW VIOLATION or error. See the lines above."; exit 1; fi
if [ "$stale" = 1 ]; then echo "Result: a known finding no longer breaks."; exit 3; fi
if [ "$known" = 1 ]; then echo "Result: no new violation. The known findings still break."; exit 2; fi
echo "Result: every run did what runs.txt expects."
exit 0
