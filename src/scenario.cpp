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

Scenario assemble(std::string name, Network network, std::vector<Demand> demands, const std::string& domain,
                  const SimulatorConfig& config) {
    network.setDomain(makeDomain(domain, SimulatorConfig{}.speedKmh));
    Scenario scenario{std::move(name), std::move(network), std::move(demands), {}};
    reconfigure(scenario, config);
    return scenario;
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

void requireUsable(const Station& station, const Domain& domain) {
    require(station.servers > 0, "a new station needs at least one charger");
    require(nonNegative(station.pricePerUnit), "a new station's price must be zero or more");
    // Only the domain knows whether power matters: a rest area needs none.
    require(nonNegative(station.ratePerHour) && (station.ratePerHour > 0.0 || domain.name() == "truck"),
            "a new station's power must be above zero");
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

DomainDefaults defaultsFor(const std::string& domain) {
    makeDomain(domain, SimulatorConfig{}.speedKmh);  // reject an unknown name
    const bool truck = domain == "truck";
    DomainDefaults out;
    out.vehicle.id = 1;
    out.vehicle.capacity = truck ? HeavyVehicleStandardHours::kMaxWorkHours : 60.0;
    out.vehicle.level = truck ? out.vehicle.capacity : out.vehicle.capacity * 0.2;
    // State-maintained rest areas do not charge. An EV price left in place here
    // would bill each hypothetical rest area's users ~$5 a stop, and tilt the
    // siting comparison against every candidate by exactly that.
    out.station = Station{truck ? 0.0 : 0.45, 4, 150.0};
    if (truck) {
        out.config.reserveFraction = 0.0;
        out.vehicle.consumption = 1.0;
    }
    return out;
}

void reconfigure(Scenario& scenario, const SimulatorConfig& config) {
    config.validate();
    scenario.network.setDomain(makeDomain(scenario.network.domain().name(), config.speedKmh));
    scenario.config = config;
}

void buildStation(Scenario& scenario, NodeId node, const Station& station) {
    require(scenario.network.contains(node), "the place to build is not a node in this network");
    requireUsable(station, scenario.network.domain());
    scenario.network.setStation(node, station);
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
    require(scenario.network.contains(demand.origin) && scenario.network.contains(demand.destination),
            "origin or destination is not a node in this network");
    demand.validate();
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
    requireUsable(prototype, scenario.network.domain());
    const Siting siting(scenario.network, scenario.config);
    SitingStudy study;
    study.planner = planner;
    study.prototype = prototype;
    study.baseline = siting.baselineTimed(scenario.demands, planner);
    study.sites = siting.rankTimed(scenario.demands, planner, prototype, topN);
    return study;
}

}  // namespace evnet
