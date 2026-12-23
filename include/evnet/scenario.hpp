#pragma once

#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "evnet/network.hpp"
#include "evnet/planner.hpp"
#include "evnet/simulation.hpp"
#include "evnet/simulator.hpp"
#include "evnet/siting.hpp"

// The one way to ask the engine a question.
//
// A Scenario is everything a run depends on; the functions below answer it with
// plain values. Every front end -- the CLI, a browser build, a service -- goes
// through here, so none of them assembles a router, a planner, a simulator and a
// station runtime for itself. The CLI used to, once per command, and two of its
// commands wired the pieces together differently: they planned with one stop
// overhead and simulated with another.
//
// Results hold no pointers into the scenario or the engine. They can outlive both,
// and be serialised (see json.hpp) or handed to another thread. Each call builds
// its own Router, whose cache is not thread safe, so concurrent calls on one
// Scenario do not share any mutable state.
//
// This is the event-driven engine only. The static one is kept for comparison with
// the coursework it came from and is not part of the interface.

namespace evnet {

struct Scenario {
    std::string name;  ///< for display, e.g. the dataset's directory
    Network network;
    std::vector<Demand> demands;
    SimulatorConfig config;
};

/// The domain named by a domain.txt's text: its first word, ignoring blank lines
/// and `#` comments. "ev" when there is none, as in every dataset predating it.
std::string parseDomainName(const std::string& manifest);
/// The same, read from `<networkDir>/domain.txt`, which need not exist.
std::string readDomainName(const std::string& networkDir);

/// What to assume when nobody says otherwise. A truck driver starts with a full
/// day's legal hours, and rest areas do not charge.
struct DomainDefaults {
    SimulatorConfig config;
    Demand vehicle;   ///< for planRoute: everything but where it is going
    Station station;  ///< for rankSites
};
/// Throws std::invalid_argument on an unknown domain.
DomainDefaults defaultsFor(const std::string& domain);

/// Load a dataset directory. `demandsPath` may be empty, for questions that need
/// no fleet. Throws std::runtime_error on malformed data, std::invalid_argument on
/// an impossible config.
Scenario loadScenario(const std::string& networkDir, const std::string& demandsPath,
                      const SimulatorConfig& config);

/// Build the same thing from file contents already in memory, for callers with no
/// file system. `demandsCsv` and `domainManifest` may be empty.
Scenario parseScenario(const std::string& name, const std::string& nodesCsv, const std::string& edgesCsv,
                       const std::string& demandsCsv, const std::string& domainManifest,
                       const SimulatorConfig& config);

/// Change a scenario's assumptions, leaving its data alone. Use this rather than
/// assigning `config`: a domain whose resource is time has to be told the speed. On
/// an impossible config it throws and the scenario is left as it was.
void reconfigure(Scenario& scenario, const SimulatorConfig& config);

/// Build `station` at `node`, replacing any already there, so that every later
/// question is answered as if it had always existed. Throws std::invalid_argument on
/// an unknown node or a station that could serve nobody.
void buildStation(Scenario& scenario, NodeId node, const Station& station);

/// What one station did over a run.
struct StationLoad {
    NodeId node{kNoNode};
    int servers{0};
    int served{0};
    int peakWaiting{0};
    Hours meanWaitHours{0.0};
    Hours maxWaitHours{0.0};
    double utilisation{0.0};  ///< share of server-hours used, over the run's horizon
};

struct RunOptions {
    Hours horizon{0.0};         ///< reporting window; 0 means until the last trip finishes
    Hours sampleInterval{0.0};  ///< occupancy sampling step; 0 means do not sample
    bool recordEvents{false};   ///< keep the full event log; large for a large fleet
};

struct FleetRun {
    std::string planner;
    Hours horizon{0.0};
    TimedSummary summary;
    std::vector<TimedTrip> trips;       ///< in demand order
    std::vector<StationLoad> stations;  ///< every station, used or not, by node id
    std::vector<TimeSeriesSample> timeSeries;
    std::vector<TripEvent> events;  ///< in time order; empty unless asked for
};

/// Run the whole fleet under one planner.
FleetRun runFleet(const Scenario& scenario, const std::string& planner, const RunOptions& options = {});

/// Which planners may be compared on their means: those that completed the most
/// trips. The others averaged a different and easier set of journeys. Nobody is
/// ranked if nobody completed anything.
struct Ranking {
    std::vector<std::string> ranked;
    std::vector<std::string> notRanked;
};
Ranking rankByCompletion(const std::vector<std::pair<std::string, int>>& completed);

struct Comparison {
    std::vector<FleetRun> runs;  ///< in the order asked for
    Ranking ranking;
};

/// Run the same fleet under several planners.
Comparison comparePlanners(const Scenario& scenario,
                           const std::vector<std::string>& planners = plannerNames());

struct RoutePlan {
    std::string planner;
    Demand demand;
    std::vector<NodeId> path;       ///< shortest route by distance; empty if unreachable
    Km shortestKm{0.0};             ///< meaningful only when `path` is not empty
    std::optional<TimedTrip> trip;  ///< the charging plan; absent if unreachable
    std::vector<TripEvent> events;  ///< the same journey, step by step

    bool reachable() const { return !path.empty(); }
};

/// Plan one vehicle's journey on an otherwise empty network. The scenario's own
/// demands are ignored. Throws std::invalid_argument if either end is not a node.
RoutePlan planRoute(const Scenario& scenario, const Demand& demand, const std::string& planner);

struct SitingStudy {
    std::string planner;
    Station prototype;
    TimedSummary baseline;         ///< the fleet with nothing built
    std::vector<SiteScore> sites;  ///< best first
};

/// Rank every node without a station as a place to build `prototype`. `topN == 0`
/// keeps them all.
SitingStudy rankSites(const Scenario& scenario, const std::string& planner, const Station& prototype,
                      std::size_t topN = 0);

}  // namespace evnet
