// The scenario API and its JSON: the interface every front end goes through.

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include <cstdlib>
#include <fstream>
#include <future>
#include <limits>
#include <sstream>
#include <string>
#include <vector>

#include "evnet/json.hpp"
#include "evnet/scenario.hpp"

using namespace evnet;
using Catch::Matchers::WithinAbs;

namespace {

const std::string kHume = std::string(EVNET_PROJECT_ROOT) + "/data/hume";
const std::string kTrucks = std::string(EVNET_PROJECT_ROOT) + "/data/hume-trucks";

std::string slurp(const std::string& path) {
    std::ifstream in(path);
    std::ostringstream text;
    text << in.rdbuf();
    return text.str();
}

Scenario hume(const SimulatorConfig& config = {}) {
    return loadScenario(kHume, kHume + "/demands.csv", config);
}

bool contains(const std::string& text, const std::string& part) { return text.find(part) != std::string::npos; }

/// Two places joined by a road, and a third joined to nothing.
Scenario island() {
    return parseScenario("island",
                         "id,name,has_station,price_per_kwh,chargers,power_kw\n"
                         "0,Near \"N\",1,0.5,1,50\n1,Far,0,,,\n2,Island,0,,,\n",
                         "from_id,to_id,distance_km\n0,1,10\n", "", "", {});
}

}  // namespace

TEST_CASE("a scenario from memory answers exactly as the same files on disk", "[scenario]") {
    for (const std::string& dir : {kHume, kTrucks}) {
        const Scenario disk = loadScenario(dir, dir + "/demands.csv", {});
        const Scenario memory = parseScenario(dir, slurp(dir + "/nodes.csv"), slurp(dir + "/edges.csv"),
                                              slurp(dir + "/demands.csv"), slurp(dir + "/domain.txt"), {});
        CHECK(json::describe(memory) == json::describe(disk));
        CHECK(json::write(memory, runFleet(memory, "generalised")) == json::write(disk, runFleet(disk, "generalised")));
    }
}

TEST_CASE("errors in data from memory still say where", "[scenario]") {
    const auto message = [](const std::string& nodes, const std::string& edges) -> std::string {
        try {
            parseScenario("x", nodes, edges, "", "", {});
        } catch (const std::exception& e) {
            return e.what();
        }
        return "";
    };
    CHECK(contains(message("", ""), "nodes.csv"));
    CHECK(contains(message("id,name,has_station,price_per_kwh,chargers,power_kw\n0,A,0,,,\n1,B,0,,,\n",
                           "from_id,to_id,distance_km\n0,1,nan\n"),
                   "line 2, column 'distance_km'"));
}

TEST_CASE("a domain manifest is its first word, and is optional", "[scenario]") {
    CHECK(parseDomainName("") == "ev");
    CHECK(parseDomainName("# a comment\n\n  truck  # trailing\n") == "truck");
    CHECK(readDomainName(kHume) == "ev");
    CHECK(readDomainName(kTrucks) == "truck");
}

TEST_CASE("an impossible config is refused before anything runs", "[scenario]") {
    SimulatorConfig config;
    config.speedKmh = 0.0;
    CHECK_THROWS_AS(hume(config), std::invalid_argument);
    CHECK_THROWS_AS(loadScenario(kTrucks, "", config), std::invalid_argument);
    RunOptions backwards;
    backwards.horizon = -1.0;
    CHECK_THROWS_AS(runFleet(hume(), "farthest", backwards), std::invalid_argument);
}

TEST_CASE("each domain brings its own defaults", "[scenario]") {
    const DomainDefaults ev = defaultsFor("ev");
    CHECK(ev.vehicle.level == ev.vehicle.capacity * 0.2);
    CHECK(ev.station.pricePerUnit > 0.0);
    const DomainDefaults truck = defaultsFor("truck");
    CHECK(truck.vehicle.level == truck.vehicle.capacity);
    CHECK(truck.vehicle.consumption == 1.0);
    CHECK(truck.station.pricePerUnit == 0.0);
    CHECK(truck.config.reserveFraction == 0.0);
    CHECK_THROWS_AS(defaultsFor("boat"), std::invalid_argument);
}

TEST_CASE("reconfiguring is the same as loading with that config", "[scenario]") {
    SimulatorConfig other;
    other.speedKmh = 95.0;
    other.valueOfTimePerHour = 37.5;
    // Trucks, because their resource is time: a stale speed would show.
    Scenario changed = loadScenario(kTrucks, kTrucks + "/demands.csv", {});
    reconfigure(changed, other);
    const Scenario fresh = loadScenario(kTrucks, kTrucks + "/demands.csv", other);
    const std::string expected = json::write(fresh, runFleet(fresh, "optimal"));
    CHECK(json::write(changed, runFleet(changed, "optimal")) == expected);

    SimulatorConfig impossible;
    impossible.speedKmh = 0.0;
    CHECK_THROWS_AS(reconfigure(changed, impossible), std::invalid_argument);
    CHECK(json::write(changed, runFleet(changed, "optimal")) == expected);
}

TEST_CASE("questions about places or stations that cannot exist are refused", "[scenario]") {
    const Scenario scenario = hume();
    Demand demand = defaultsFor("ev").vehicle;
    demand.origin = 0;
    demand.destination = 999;
    CHECK_THROWS_AS(planRoute(scenario, demand, "optimal"), std::invalid_argument);
    CHECK_THROWS_AS(rankSites(scenario, "farthest", Station{0.5, 0, 50.0}), std::invalid_argument);
    CHECK_THROWS_AS(rankSites(scenario, "farthest", Station{0.5, 1, 0.0}), std::invalid_argument);
}

TEST_CASE("building at a site gives what ranking it promised", "[scenario]") {
    const std::string dir = std::string(EVNET_PROJECT_ROOT) + "/data/sydney";
    const Scenario scenario = loadScenario(dir, dir + "/demands.csv", {});
    const Station station = defaultsFor("ev").station;
    const SitingStudy study = rankSites(scenario, "generalised", station);
    REQUIRE(study.sites.size() > 1);
    for (const SiteScore& site : study.sites) {
        Scenario built = scenario;
        buildStation(built, site.node, station);
        const FleetRun after = runFleet(built, "generalised");
        CHECK(after.summary.completed == site.completed);
        CHECK(after.summary.meanGeneralisedCost == site.meanGeneralisedCost);
        CHECK(after.summary.meanWaitHours == site.meanWaitHours);
    }
}

TEST_CASE("more chargers at the busiest stop shorten the queue there", "[scenario]") {
    const Scenario before = hume();
    const NodeId yass = before.network.findByName("Yass");
    REQUIRE(yass != kNoNode);
    Station larger = *before.network.node(yass).station;
    larger.servers += 4;
    Scenario after = before;
    buildStation(after, yass, larger);
    CHECK(runFleet(after, "farthest").summary.meanWaitHours < runFleet(before, "farthest").summary.meanWaitHours);
}

TEST_CASE("a station that cannot be built leaves the scenario alone", "[scenario]") {
    Scenario scenario = hume();
    const std::string expected = json::describe(scenario);
    const Station good{0.5, 2, 50.0};
    CHECK_THROWS_AS(buildStation(scenario, 999, good), std::invalid_argument);
    CHECK_THROWS_AS(buildStation(scenario, -1, good), std::invalid_argument);
    CHECK_THROWS_AS(buildStation(scenario, 0, Station{0.5, 0, 50.0}), std::invalid_argument);
    CHECK_THROWS_AS(buildStation(scenario, 0, Station{-0.5, 2, 50.0}), std::invalid_argument);
    CHECK_THROWS_AS(buildStation(scenario, 0, Station{0.5, 2, 0.0}), std::invalid_argument);
    CHECK(json::describe(scenario) == expected);
}

TEST_CASE("comparing planners is running each of them", "[scenario]") {
    const Scenario scenario = hume();
    const Comparison comparison = comparePlanners(scenario);
    REQUIRE(comparison.runs.size() == plannerNames().size());
    for (const FleetRun& run : comparison.runs) {
        INFO(run.planner);
        CHECK(json::write(scenario, run) == json::write(scenario, runFleet(scenario, run.planner)));
    }
}

TEST_CASE("station loads account for every stop", "[scenario]") {
    const Scenario scenario = hume();
    const FleetRun run = runFleet(scenario, "farthest");
    int stops = 0;
    int served = 0;
    double tripWait = 0.0;
    double stationWait = 0.0;
    for (const TimedTrip& trip : run.trips) {
        stops += static_cast<int>(trip.stops.size());
        tripWait += trip.waitHours;
        Hours previous = trip.releaseTime;
        for (const Stop& stop : trip.stops) {
            CHECK(stop.arrivalHour >= previous);
            previous = stop.arrivalHour + stop.waitHours + stop.serviceHours;
        }
        if (trip.completed) CHECK(trip.finishTime >= previous - 1e-9);
    }
    for (const StationLoad& load : run.stations) {
        served += load.served;
        stationWait += load.meanWaitHours * load.served;
        CHECK(load.maxWaitHours >= load.meanWaitHours);
    }
    CHECK(run.stations.size() == scenario.network.stationNodes().size());
    CHECK(served == stops);
    CHECK(served > 0);
    CHECK_THAT(stationWait, WithinAbs(tripWait, 1e-6));
}

TEST_CASE("occupancy is sampled only when asked for", "[scenario]") {
    const Scenario scenario = hume();
    CHECK(runFleet(scenario, "farthest").timeSeries.empty());
    RunOptions sampled;
    sampled.sampleInterval = 1.0;
    CHECK_FALSE(runFleet(scenario, "farthest", sampled).timeSeries.empty());
}

TEST_CASE("only planners that finished the most trips are ranked", "[scenario]") {
    const Ranking some = rankByCompletion({{"a", 9}, {"b", 10}, {"c", 10}});
    CHECK(some.ranked == std::vector<std::string>{"b", "c"});
    CHECK(some.notRanked == std::vector<std::string>{"a"});
    CHECK(rankByCompletion({{"a", 0}, {"b", 0}}).ranked.empty());
}

TEST_CASE("an unreachable destination is an answer, not an error", "[scenario]") {
    const Scenario scenario = island();
    Demand demand;
    demand.origin = 0;
    demand.destination = 2;
    demand.capacity = 60.0;
    demand.level = 60.0;
    const RoutePlan plan = planRoute(scenario, demand, "optimal");
    CHECK_FALSE(plan.reachable());
    CHECK_FALSE(plan.trip.has_value());
    const std::string text = json::write(scenario, plan);
    CHECK(contains(text, "\"reachable\":false,\"path\":[],\"shortestKm\":null,\"trip\":null"));
}

TEST_CASE("one scenario can answer several callers at once", "[scenario]") {
    const Scenario scenario = hume();
    const std::string alone = json::write(scenario, runFleet(scenario, "optimal"));
    std::vector<std::future<std::string>> calls;
    for (int i = 0; i < 4; ++i) {
        calls.push_back(std::async(std::launch::async,
                                   [&] { return json::write(scenario, runFleet(scenario, "optimal")); }));
    }
    for (auto& call : calls) CHECK(call.get() == alone);
}

TEST_CASE("JSON strings are escaped", "[json]") {
    CHECK(json::quote("a\"b\\c\n\t\x01") == "\"a\\\"b\\\\c\\n\\t\\u0001\"");
    CHECK(json::quote("Caf\xc3\xa9") == "\"Caf\xc3\xa9\"");
    CHECK(contains(json::describe(island()), "\"name\":\"Near \\\"N\\\"\""));
}

TEST_CASE("JSON numbers are short, exact and never infinite", "[json]") {
    CHECK(json::number(0.1) == "0.1");
    CHECK(json::number(20.0) == "20");
    for (const double value : {1.0 / 3.0, 0.1 + 0.2, 1e-300, -12345.678901234567}) {
        CHECK(std::strtod(json::number(value).c_str(), nullptr) == value);
    }
    CHECK(json::number(std::numeric_limits<double>::infinity()) == "null");
    CHECK(json::number(std::numeric_limits<double>::quiet_NaN()) == "null");
}

TEST_CASE("each road is described once, though it is stored from both ends", "[json]") {
    const std::string text = json::describe(island());
    CHECK(contains(text, "\"edges\":[{\"from\":0,\"to\":1,\"distanceKm\":10}]"));
    CHECK(contains(text, "\"schemaVersion\":1,\"kind\":\"network\""));
}

TEST_CASE("a fleet that completed nothing has no averages", "[json]") {
    Scenario scenario = island();
    Demand demand;
    demand.id = 7;
    demand.origin = 1;  // no charger here, and too little charge to reach one
    demand.destination = 0;
    demand.capacity = 60.0;
    demand.level = 0.5;
    scenario.demands = {demand};
    const std::string text = json::write(scenario, runFleet(scenario, "farthest"));
    CHECK(contains(text, "\"completed\":0,\"incomplete\":1"));
    CHECK(contains(text, "\"meanGeneralisedCost\":null"));
    CHECK(contains(text, "\"finishHour\":null"));
    CHECK_FALSE(contains(text, "\"failure\":null"));
}
