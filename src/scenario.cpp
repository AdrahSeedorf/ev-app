#include "evnet/scenario.hpp"

#include <algorithm>
#include <fstream>
#include <sstream>
#include <stdexcept>

#include "evnet/validate.hpp"

namespace evnet {
namespace {

std::string domainName(std::istream& in) {
    std::string line;
    while (std::getline(in, line)) {
        std::istringstream words(line.substr(0, line.find('#')));
        std::string word;
        if (words >> word) return word;
    }
    return "ev";
}

/// `config` must be valid before the domain is built: a domain whose resource is
/// time takes the simulator's speed.
Scenario assemble(std::string name, Network network, std::vector<Demand> demands, const std::string& domain,
                  const SimulatorConfig& config) {
    config.validate();
    network.setDomain(makeDomain(domain, config.speedKmh));
    return Scenario{std::move(name), std::move(network), std::move(demands), config};
}

std::vector<StationLoad> stationLoads(const Network& network, const StationRuntime& runtime, Hours horizon) {
    std::vector<StationLoad> loads;
    for (const NodeId id : network.stationNodes()) {
        const auto& records = runtime.records(id);
        StationLoad load;
        load.node = id;
        load.servers = network.node(id).station->servers;
        load.served = static_cast<int>(records.size());
        load.peakWaiting = runtime.peakWaiting(id).first;
        load.utilisation = runtime.utilisation(id, horizon);
        for (const auto& record : records) {
            load.meanWaitHours += record.wait();
            load.maxWaitHours = std::max(load.maxWaitHours, record.wait());
        }
        if (!records.empty()) load.meanWaitHours /= static_cast<double>(records.size());
        loads.push_back(load);
    }
    return loads;
}

/// The only place outside Siting that puts an event-driven run together.
FleetRun run(const Scenario& scenario, const Router& router, const std::vector<Demand>& demands,
             const std::string& plannerName, const RunOptions& options) {
    require(nonNegative(options.horizon), "horizon must be zero or more");
    require(nonNegative(options.sampleInterval), "sampling interval must be zero or more");

    const SimulatorConfig& config = scenario.config;
    const Simulator simulator(scenario.network, router, config);
    const auto planner = makePlanner(plannerName, scenario.network, router, config.valueOfTimePerHour,
                                     config.feasibility());
    StationRuntime runtime(scenario.network, config.stopOverheadHours);

    FleetRun out;
    out.planner = planner->name();
    out.trips = simulator.run(demands, *planner, runtime, options.recordEvents ? &out.events : nullptr);
    out.summary = simulator.summarise(out.trips, runtime, out.planner);
    out.horizon = options.horizon > 0.0 ? options.horizon : out.summary.makespan;
    out.stations = stationLoads(scenario.network, runtime, out.horizon);
    if (options.sampleInterval > 0.0) {
        out.timeSeries = sampleTimeSeries(scenario.network, runtime, out.horizon, options.sampleInterval);
    }
    return out;
}

}  // namespace

std::string parseDomainName(const std::string& manifest) {
    std::istringstream in(manifest);
    return domainName(in);
}

std::string readDomainName(const std::string& networkDir) {
    std::ifstream in(networkDir + "/domain.txt");
    return domainName(in);
}

Scenario loadScenario(const std::string& networkDir, const std::string& demandsPath,
                      const SimulatorConfig& config) {
    return assemble(networkDir, Network::load(networkDir + "/nodes.csv", networkDir + "/edges.csv"),
                    demandsPath.empty() ? std::vector<Demand>{} : Demand::load(demandsPath),
                    readDomainName(networkDir), config);
}

Scenario parseScenario(const std::string& name, const std::string& nodesCsv, const std::string& edgesCsv,
                       const std::string& demandsCsv, const std::string& domainManifest,
                       const SimulatorConfig& config) {
    std::istringstream nodes(nodesCsv);
    std::istringstream edges(edgesCsv);
    std::istringstream demands(demandsCsv);
    return assemble(name, Network::load(nodes, edges),
                    demandsCsv.empty() ? std::vector<Demand>{} : Demand::load(demands),
                    parseDomainName(domainManifest), config);
}

FleetRun runFleet(const Scenario& scenario, const std::string& planner, const RunOptions& options) {
    const Router router(scenario.network);
    return run(scenario, router, scenario.demands, planner, options);
}

Ranking rankByCompletion(const std::vector<std::pair<std::string, int>>& completed) {
    int most = 0;
    for (const auto& entry : completed) most = std::max(most, entry.second);
    Ranking ranking;
    for (const auto& entry : completed) {
        const bool counts = most > 0 && entry.second == most;
        (counts ? ranking.ranked : ranking.notRanked).push_back(entry.first);
    }
    return ranking;
}

Comparison comparePlanners(const Scenario& scenario, const std::vector<std::string>& planners) {
    const Router router(scenario.network);  // depends only on the roads, so every planner can share it
    Comparison comparison;
    std::vector<std::pair<std::string, int>> completed;
    for (const auto& planner : planners) {
        comparison.runs.push_back(run(scenario, router, scenario.demands, planner, {}));
        completed.emplace_back(comparison.runs.back().planner, comparison.runs.back().summary.completed);
    }
    comparison.ranking = rankByCompletion(completed);
    return comparison;
}

RoutePlan planRoute(const Scenario& scenario, const Demand& demand, const std::string& planner) {
    const Router router(scenario.network);
    RoutePlan plan;
    plan.planner = planner;
    plan.demand = demand;
    plan.path = router.path(demand.origin, demand.destination);
    if (!plan.reachable()) return plan;
    plan.shortestKm = router.distance(demand.origin, demand.destination);

    RunOptions options;
    options.recordEvents = true;
    FleetRun alone = run(scenario, router, {demand}, planner, options);
    plan.planner = alone.planner;
    plan.trip = std::move(alone.trips.front());
    plan.events = std::move(alone.events);
    return plan;
}

SitingStudy rankSites(const Scenario& scenario, const std::string& planner, const Station& prototype,
                      std::size_t topN) {
    const Siting siting(scenario.network, scenario.config);
    SitingStudy study;
    study.planner = planner;
    study.prototype = prototype;
    study.baseline = siting.baselineTimed(scenario.demands, planner);
    study.sites = siting.rankTimed(scenario.demands, planner, prototype, topN);
    return study;
}

}  // namespace evnet
