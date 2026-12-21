// Regressions for defects found by auditing the engine's own output. Each test
// states an invariant the engine must hold, rather than a number it once printed.

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include <cmath>
#include <limits>
#include <string>
#include <vector>

#include "evnet/planner.hpp"
#include "evnet/simulator.hpp"
#include "evnet/siting.hpp"
#include "fixtures.hpp"

using namespace evnet;
using Catch::Matchers::WithinAbs;

namespace {

const std::string kData = std::string(EVNET_PROJECT_ROOT) + "/data/";

Network loadNetwork(const std::string& name) {
    return Network::load(kData + name + "/nodes.csv", kData + name + "/edges.csv");
}

std::vector<TimedTrip> simulate(const Network& network, const std::vector<Demand>& demands,
                                const std::string& planner, SimulatorConfig config = {}) {
    const Router router(network);
    const auto p = makePlanner(planner, network, router, config.valueOfTimePerHour, config.feasibility());
    StationRuntime runtime(network, config.stopOverheadHours);
    return Simulator(network, router, config).run(demands, *p, runtime);
}

Demand topUp(int id, NodeId home, Hours release, Resource amount) {
    Demand d;
    d.id = id;
    d.origin = home;
    d.destination = home;
    d.capacity = 80.0;
    d.level = 60.0;
    d.requiredAmount = amount;
    d.releaseHour = release;
    return d;
}

/// Near --8-- Stn (one 50 kW charger) --160-- Far
Network nearAndFar() {
    Network n;
    Node near, stn, far;
    near.name = "Near";
    stn.name = "Stn";
    stn.station = Station{0.5, 1, 50.0};
    far.name = "Far";
    n.addNode(near);
    n.addNode(stn);
    n.addNode(far);
    n.addEdge(0, 1, 8.0);
    n.addEdge(1, 2, 160.0);
    return n;
}

}  // namespace

TEST_CASE("energy is conserved: nobody is billed for charge the battery did not take", "[correctness]") {
    // The Hume is a chain, so a vehicle's level is exactly its start, less what the
    // distance cost, plus what it bought. The optimal planner buys in whole grid
    // levels, and used to be billed for the part of the last one that did not fit.
    const Network network = loadNetwork("hume");
    const auto demands = Demand::load(kData + "hume/demands.csv");
    for (const auto& planner : plannerNames()) {
        INFO("planner " << planner);
        const auto trips = simulate(network, demands, planner);
        for (std::size_t i = 0; i < trips.size(); ++i) {
            if (!trips[i].completed) continue;
            Resource bought = 0.0;
            for (const Stop& s : trips[i].stops) {
                bought += s.amount;
                CHECK(s.levelAfter <= demands[i].capacity + 1e-9);
            }
            const Resource spent =
                network.domain().resourceForDistance(trips[i].distanceKm, demands[i].consumption);
            CHECK_THAT(trips[i].levelAtFinish, WithinAbs(demands[i].level - spent + bought, 1e-6));
        }
    }
}

TEST_CASE("siting charges the session overhead it was configured with", "[correctness][siting]") {
    const Network network = testing::corridor();
    const std::vector<Demand> demands{testing::corridorJourney()};
    const Station prototype{0.45, 4, 150.0};

    for (const Hours overhead : {0.0, 0.1, 2.0}) {
        SimulatorConfig config;
        config.stopOverheadHours = overhead;
        const Siting siting(network, config);
        const auto base = siting.baselineTimed(demands, "farthest");
        const auto trip = simulate(network, demands, "farthest", config).front();
        INFO("overhead " << overhead);
        CHECK_THAT(base.meanGeneralisedCost, WithinAbs(trip.generalisedCost(config.valueOfTimePerHour), 1e-9));

        Network built = network;
        built.setStation(0, prototype);
        const auto expected = simulate(built, demands, "farthest", config).front();
        const auto scores = siting.rankTimed(demands, "farthest", prototype, 0);
        for (const auto& s : scores) {
            if (s.node == 0) {
                CHECK_THAT(s.meanGeneralisedCost,
                           WithinAbs(expected.generalisedCost(config.valueOfTimePerHour), 1e-9));
            }
        }
    }
}

TEST_CASE("a top-up holds a charger from when it arrives, not from when it sets off", "[correctness]") {
    // The far car leaves first and arrives at 2.0h. The near one arrives at 0.2h to
    // an empty charger, and used to wait 2.3h for a car that was still on the road.
    const auto trips = simulate(nearAndFar(), {topUp(1, 2, 0.0, 20.0), topUp(2, 0, 0.1, 10.0)}, "cheapest");
    REQUIRE(trips[0].completed);
    REQUIRE(trips[1].completed);
    CHECK_THAT(trips[1].waitHours, WithinAbs(0.0, 1e-12));
    CHECK_THAT(trips[0].waitHours, WithinAbs(0.0, 1e-12));
    CHECK_THAT(trips[1].finishTime, WithinAbs(0.1 + 0.1 + 0.1 + 10.0 / 50.0 + 0.1, 1e-9));
    CHECK_THAT(trips[0].distanceKm, WithinAbs(320.0, 1e-9));
    // 60 less 28.8 out, plus 20, less 28.8 home.
    CHECK_THAT(trips[0].levelAtFinish, WithinAbs(22.4, 1e-9));
}

TEST_CASE("sessions are admitted in arrival order on the shipped top-up fleet", "[correctness]") {
    const Network network = loadNetwork("sydney");
    const Router router(network);
    const SimulatorConfig config;
    const auto planner = makePlanner("cheapest", network, router, config.valueOfTimePerHour, config.feasibility());
    StationRuntime runtime(network, config.stopOverheadHours);
    Simulator(network, router, config).run(Demand::load(kData + "sydney/demands.csv"), *planner, runtime);
    for (const NodeId id : network.stationNodes()) {
        const auto& records = runtime.records(id);
        for (std::size_t i = 1; i < records.size(); ++i) CHECK(records[i - 1].arrival <= records[i].arrival);
    }
}

TEST_CASE("the runtime refuses an arrival older than one it has already admitted", "[correctness][runtime]") {
    // First-come-first-served by min-scan is only exact when fed in time order.
    const Network network = testing::corridor();
    StationRuntime runtime(network, 0.0);
    runtime.admit(1, 1, 2.0, 10.0);
    CHECK_THROWS_AS(runtime.admit(1, 2, 1.0, 10.0), std::logic_error);
}

TEST_CASE("a top-up refused on arrival is counted and looks elsewhere", "[correctness][admission]") {
    class Refusing final : public Domain {
    public:
        std::string name() const override { return "refusing"; }
        Resource resourceForDistance(Km d, PerDistance c) const override { return ev_.resourceForDistance(d, c); }
        Km distanceOnResource(Resource a, PerDistance c) const override { return ev_.distanceOnResource(a, c); }
        Hours serviceDuration(Resource a, Rate r) const override { return ev_.serviceDuration(a, r); }
        Admission admission() const override { return Admission::TurnAway; }
        Resource levelAfterService(Resource, Resource wanted, Resource) const override { return wanted; }

    private:
        ElectricVehicle ev_;
    };
    Network network = nearAndFar();
    network.setDomain(std::make_shared<Refusing>());
    Demand a = topUp(1, 0, 0.0, 10.0);
    Demand b = topUp(2, 0, 0.05, 10.0);  // sees a free charger on leaving, a full one on arrival

    auto trips = simulate(network, {a, b}, "cheapest");
    CHECK(trips[0].completed);
    CHECK_FALSE(trips[1].completed);
    CHECK(trips[1].turnedAway == 1);

    network.setStation(2, Station{0.9, 1, 50.0});  // now there is somewhere else to go
    trips = simulate(network, {a, b}, "cheapest");
    REQUIRE(trips[1].completed);
    CHECK(trips[1].turnedAway == 1);
    REQUIRE(trips[1].stops.size() == 1);
    CHECK(trips[1].stops[0].node == 2);
    CHECK_THAT(trips[1].distanceKm, WithinAbs(8.0 + 160.0 + 168.0, 1e-9));  // and home, not back to Stn
}

TEST_CASE("a top-up that does not fit says how much was missing", "[correctness]") {
    // 80 kWh battery, 58.56 on arrival: 21.44 fits, 50 was asked for.
    const auto trips = simulate(nearAndFar(), {topUp(1, 0, 0.0, 50.0), topUp(2, 0, 5.0, 10.0)}, "cheapest");
    CHECK(trips[0].completed);
    CHECK_THAT(trips[0].shortfall, WithinAbs(50.0 - 21.44, 1e-9));
    CHECK(trips[1].shortfall == 0.0);

    const Network network = nearAndFar();
    const Router router(network);
    const StationRuntime runtime(network, 0.1);
    CHECK(Simulator(network, router).summarise(trips, runtime, "x").underfilled == 1);

    StationState state(network);
    const auto result = Allocator(network, router).runOne(topUp(1, 0, 0.0, 50.0), CheapestEnergyPolicy{}, state);
    CHECK_THAT(result.shortfall, WithinAbs(50.0 - 21.44, 1e-9));
}

TEST_CASE("a config that would hang or lie is refused", "[correctness][validation]") {
    const Network network = testing::corridor();
    const Router router(network);
    const double nan = std::numeric_limits<double>::quiet_NaN();
    const double inf = std::numeric_limits<double>::infinity();
    const auto refused = [&](auto change) {
        SimulatorConfig config;
        change(config);
        CHECK_THROWS_AS(Simulator(network, router, config), std::invalid_argument);
    };
    refused([](SimulatorConfig& c) { c.speedKmh = 0.0; });  // used to mean instant travel
    refused([](SimulatorConfig& c) { c.speedKmh = -80.0; });
    refused([](SimulatorConfig& c) { c.valueOfTimePerHour = -20.0; });  // a negative cycle: never returned
    refused([](SimulatorConfig& c) { c.stopOverheadHours = -1.0; });
    refused([](SimulatorConfig& c) { c.travelCostPerKm = -0.1; });
    refused([](SimulatorConfig& c) { c.reserveFraction = 1.0; });
    refused([](SimulatorConfig& c) { c.reserveFraction = -0.1; });
    refused([](SimulatorConfig& c) { c.maxStepsPerVehicle = 0; });
    refused([nan](SimulatorConfig& c) { c.speedKmh = nan; });
    refused([inf](SimulatorConfig& c) { c.valueOfTimePerHour = inf; });

    SimulationConfig bad;
    bad.valueOfTimePerHour = -1.0;
    CHECK_THROWS_AS(Allocator(network, router, bad), std::invalid_argument);

    FeasibilityConfig feasibility;
    CHECK_THROWS_AS(makePlanner("optimal", network, router, -20.0, feasibility), std::invalid_argument);
    CHECK_THROWS_AS(makePlanner("cheapest", network, router, nan, feasibility), std::invalid_argument);
}

TEST_CASE("an impossible demand is refused, by both engines", "[correctness][validation]") {
    const Network network = testing::corridor();
    const Router router(network);
    const double nan = std::numeric_limits<double>::quiet_NaN();
    const auto refused = [&](auto change) {
        Demand d = testing::corridorJourney();
        change(d);
        CHECK_THROWS_AS(simulate(network, {d}, "optimal"), std::invalid_argument);
        StationState state(network);
        CHECK_THROWS_AS(Allocator(network, router).run({d}, CheapestEnergyPolicy{}, state), std::invalid_argument);
    };
    refused([](Demand& d) { d.level = -50.0; });  // used to "complete" with 87 kWh into an 80 kWh battery
    refused([](Demand& d) { d.level = d.capacity + 1.0; });
    refused([nan](Demand& d) { d.level = nan; });
    refused([nan](Demand& d) { d.releaseHour = nan; });
    refused([](Demand& d) { d.releaseHour = -1.0; });
    refused([](Demand& d) { d.capacity = 0.0; });
    refused([](Demand& d) { d.consumption = 0.0; });
    refused([](Demand& d) { d.requiredAmount = -5.0; });
    refused([](Demand& d) { d.requiredAmount = 5.0; });  // a top-up must come home, and this one goes elsewhere
}

TEST_CASE("a station that cannot serve is avoided rather than crashed into or free", "[correctness]") {
    // No chargers used to abort the run; no power used to charge instantly.
    for (const Station broken : {Station{0.0, 0, 100.0}, Station{0.0, 2, 0.0}}) {
        INFO("chargers " << broken.servers << ", power " << broken.ratePerHour);
        Network network = testing::corridor();
        network.setStation(0, broken);
        CHECK_FALSE(network.canServe(0));
        CHECK(network.canServe(1));
        for (const auto& planner : plannerNames()) {
            INFO("planner " << planner);
            const auto trip = simulate(network, {testing::corridorJourney()}, planner).front();
            CHECK(trip.completed);
            for (const Stop& s : trip.stops) CHECK(s.node != 0);
        }
        const auto home = simulate(network, {topUp(1, 0, 0.0, 10.0)}, "cheapest").front();
        REQUIRE(home.completed);
        CHECK(home.stops[0].node == 1);
    }
}

TEST_CASE("stopping often is not the same as being stranded", "[correctness][data]") {
    // README Finding 8 once reported 9 and 8 stranded vehicles here. All of them had
    // simply hit a 40-step cap while topping up a little at a time.
    const Network network = loadNetwork("sydney-real");
    const auto demands = Demand::load(kData + "sydney-real/demands.csv");
    for (const auto& planner : {"cheapest", "generalised"}) {
        INFO("planner " << planner);
        for (const auto& trip : simulate(network, demands, planner)) CHECK(trip.completed);
    }
}
