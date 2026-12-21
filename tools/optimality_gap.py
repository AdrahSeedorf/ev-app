#!/usr/bin/env python3
"""How often does a greedy planner beat the one called `optimal`?

Each vehicle is run alone, so there is no queue to forecast wrongly: whatever gap
is left belongs to the planner. An optimal planner would never lose here. This one
searches a 41-level charge grid and rounds every edge's consumption up to a whole
level, so it can.

Run:  python3 tools/optimality_gap.py [--network data/hume]
"""

from __future__ import annotations

import argparse
import csv
import io
import os
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
from saturation_sweep import find_evnet  # noqa: E402

TIE = 0.005  # dollars; closer than this is the same plan


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--network", type=Path, default=ROOT / "data" / "hume")
    args = parser.parse_args()
    evnet = find_evnet()

    with (args.network / "demands.csv").open() as fh:
        header, *rows = [line for line in fh if line.strip() and not line.startswith("#")]

    with tempfile.TemporaryDirectory() as tmp:
        def excess(indexed: tuple[int, str]) -> float | None:
            i, row = indexed
            path = Path(tmp) / f"{i}.csv"
            path.write_text(header + row)
            out = subprocess.run([str(evnet), "compare", "--network", str(args.network), "--demands", str(path),
                                  "--format", "csv"], capture_output=True, text=True, check=True).stdout
            cost = {r["planner"]: float(r["mean_generalised"]) for r in csv.DictReader(io.StringIO(out))
                    if r["completed"] == "1"}
            ours = cost.pop("optimal", None)
            return None if ours is None or not cost else ours - min(cost.values())

        with ThreadPoolExecutor(max_workers=max(1, (os.cpu_count() or 2) // 2)) as pool:
            gaps = [g for g in pool.map(excess, enumerate(rows)) if g is not None]

    lost = [g for g in gaps if g > TIE]
    won = [-g for g in gaps if g < -TIE]
    print(f"{args.network}: {len(gaps)} journeys, each alone on the network")
    print(f"  best greedy planner cheaper   {len(lost):>4}" + (f"   by ${sum(lost) / len(lost):.2f} on average, "
          f"${max(lost):.2f} at most" if lost else ""))
    print(f"  `optimal` cheaper             {len(won):>4}" + (f"   by ${sum(won) / len(won):.2f} on average, "
          f"${max(won):.2f} at most" if won else ""))
    print(f"  same cost                     {len(gaps) - len(lost) - len(won):>4}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
