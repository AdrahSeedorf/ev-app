# JSON output

Every command takes `--format json` and prints one document on one line:

```bash
evnet simulate --network data/hume --demands data/hume/demands.csv --format json
```

From C++, `evnet::json` gives the same documents for the results in
[`scenario.hpp`](../include/evnet/scenario.hpp).

## Conventions

- **Version.** `schemaVersion` is 1. New fields may appear without a new version;
  removing, renaming or redefining one raises it. Ignore fields you do not know.
- **Nodes are ids.** Results refer to nodes by number. `inspect` gives the names,
  positions and roads, so fetch it once per dataset and join on `id`.
- **Units are in the names:** `Hours`, `Km`, `Cost` (dollars). Times ending in `Hour`
  are on the simulation clock, which starts at 0. Amounts and levels are in the domain's
  resource: kWh for `ev`, legal driving hours for `truck`. `consumption` is resource per
  100 km, and `ratePerHour` is resource delivered per hour (kW, for a charger).
- **`null` means there is no such value**, never zero. Averages over no completed trips
  are `null`.
- **Numbers are exact.** Each reads back as the same double the engine held.
- **Static engine.** It has no clock, so it has no JSON; asking for both is an error.

## Every document

| field | meaning |
|---|---|
| `schemaVersion` | 1 |
| `kind` | `network`, `route`, `fleet`, `comparison` or `siting` |
| `scenario.name` | the dataset directory |
| `scenario.domain` | `ev` or `truck` |
| `scenario.vehicles` | fleet size; 0 where the command uses no fleet |
| `scenario.config` | the assumptions the run was made under |

`scenario.config` holds `travelCostPerKm` (`--travel-cost`), `valueOfTimePerHour`
(`--vot`), `reserveFraction` (`--reserve`, the share of capacity to
keep in hand at the destination),
`speedKmh` (`--speed`), `stopOverheadHours` (`--stop-overhead`) and `maxStepsPerVehicle`
(the guard against a planner that never arrives).

## `inspect` → `network`

- `nodes[]`: `id`, `name`, `latitude`, `longitude` (both may be `null`), and `station`,
  which is `null` or `{pricePerUnit, servers, ratePerHour}`.
- `edges[]`: `from`, `to`, `distanceKm`. One entry per road; every road is two-way.
- `warnings[]`: problems found in the data, as text.

## `simulate` → `fleet`

- `planner`, and `horizonHours`, the window that utilisation is measured over.
- `summary`: see below.
- `stations[]`: every station, used or not: `node`, `servers`, `served`, `peakWaiting`,
  `meanWaitHours`, `maxWaitHours`, `utilisation` (0 to 1).
- `trips[]`: in demand order: see below.
- `events[]`: the event log, present only with `--events`: see below.

### Summary

`demands`, `completed`, `incomplete`, `turnedAway` (refusals, so one vehicle can count
twice), `underfilled` (completed top-ups that got less than they asked for),
`makespanHours`, `peakWaiting` and `peakUtilisation`.

`meanMoneyCost`, `meanGeneralisedCost`, `meanWaitHours`, `p95WaitHours`, `maxWaitHours`,
`meanStops` and `meanElapsedHours` cover **completed trips only**. Do not compare them
between planners that completed different numbers; see `ranked` below.

### Trip

- `demandId`, `completed`, and `failure`: why it did not complete, or `null`.
- `releaseHour`, `finishHour`, `levelAtFinish`; the last two are `null` if incomplete.
- `distanceKm`, `drivingHours`, `waitHours`, `serviceHours`.
- `travelCost`, `energyCost`, `generalisedCost` (money plus time at the value of time).
- `turnedAway`, and `shortfall`: how much less a top-up got than it asked for.
- `stops[]`: `node`, `arrivalHour`, `waitHours`, `serviceHours` (including the per-stop
  overhead), `amount`, `levelAfter`, `cost`. Service starts at `arrivalHour + waitHours`.

### Event log

`simulate --format json --events` adds everything that happened, in time order. It is
enough on its own to replay the run. Every event has `hour`, `type`, `demandId`, `node`
and `level` (what the vehicle holds just after). Times are not rounded.

| `type` | meaning |
|---|---|
| `released` | the trip begins; always a vehicle's first event |
| `departed` | sets off from `node`; also has `arrivalHour`, `path[]` and `pathKm[]` |
| `arrived` | reaches the end of that leg |
| `turnedAway` | refused by a full station it drove to |
| `queued` | starts waiting; left out if there was no wait |
| `serviceStarted`, `serviceEnded` | takes and gives up a charger or parking bay |
| `completed`, `failed` | always a vehicle's last event; for `failed`, the trip's `failure` says why |

To draw a moving vehicle: `path` lists every node on the leg and `pathKm` the distance
covered on reaching each, starting at 0. Speed is constant, so at hour `t` it has covered
`pathKm`'s last value × (`t` − `hour`) / (`arrivalHour` − `hour`), and its level falls in
a straight line too.

To count vehicles at a station, apply events in the order given. When several share an
hour, a charger is always given up before the next vehicle takes it. `node` is `null`
only if the demand named a place that does not exist.

## `compare` → `comparison`

- `planners[]`: `planner` and `summary` for each.
- `ranked[]`: the planners that completed the most trips, the only ones whose means can
  fairly be compared. **In run order, not best first.**
- `notRanked[]`: the rest.

Per-trip detail is left out to keep this small; run `simulate` for the planner you want.

## `route` → `route`

- `planner`, and `demand`: `origin`, `destination`, `capacity`, `level`, `consumption`.
- `reachable`; `path[]`, the shortest road route as node ids; `shortestKm`.
- `trip`: as above, or `null` when unreachable. It may travel further than `shortestKm`
  if a charger is off the direct route.
- `events[]`: the same journey as an event log, always included; empty when unreachable.

Exits 1 if the journey cannot be completed. The document is still printed.

## `site` → `siting`

- `planner`; `prototype`, the station being placed; `baseline`, the summary with nothing
  built.
- `sites[]`, best first: `node`, `completed`, `meanGeneralisedCost`, `meanMoneyCost`,
  `meanWaitHours`, `peakWaiting`, `adoptionShare` (0 to 1), and `generalisedCostChange`
  against the baseline: negative is better, and `null` when the two runs completed
  different numbers of trips.
