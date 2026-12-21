# Runs the real binary on arguments it must refuse, and on ones it must honour.
# A script rather than Catch2 because these are defects in main.cpp, which no
# unit test links against: `route` ignored --stop-overhead for exactly that reason.
#
#   cmake -DEVNET=<binary> -DROOT=<repo> -P tests/test_cli.cmake

set(hume --network ${ROOT}/data/hume)
set(trip route ${hume} --from Sydney --to Melbourne --battery 67 --soc 56 --planner optimal)
set(fleet ${hume} --demands ${ROOT}/data/hume/demands.csv)

function(run)  # expected-exit pattern args...
    list(POP_FRONT ARGN expected pattern)
    execute_process(COMMAND ${EVNET} ${ARGN} RESULT_VARIABLE code OUTPUT_VARIABLE out ERROR_VARIABLE err TIMEOUT 20)
    if(NOT code STREQUAL expected OR NOT "${out}${err}" MATCHES "${pattern}")
        message(SEND_ERROR "evnet ${ARGN}\n  expected exit ${expected} matching '${pattern}'\n  got ${code}: ${out}${err}")
    endif()
endfunction()

run(2 "--vot must be zero or more" ${trip} --vot -20)
run(2 "--stop-overhead must be zero or more" ${trip} --stop-overhead -1)
run(2 "--speed must be above zero" ${trip} --speed 0)
run(2 "--speed must be zero or more" ${trip} --speed nan)
run(2 "not a number" ${trip} --speed 80km)
run(2 "--soc must be zero or more" ${trip} --soc -5)
run(2 "--site-chargers must be at least 1" site ${fleet} --site-chargers 0)
run(2 "--site-chargers must be a whole number" site ${fleet} --site-chargers 1.5)
run(2 "--site-power must be above zero" site ${fleet} --site-power 0)
run(2 "unknown format" compare ${fleet} --format yaml)
run(2 "only apply to simulate" compare ${fleet} --trips trips.csv)

# The overhead a plan is priced at is the overhead it is charged: every session on
# this trip delivers its energy at 150 kW, so an hour of overhead shows as over 1h.
run(0 "charge 1\\.[0-9]+h" ${trip} --stop-overhead 1)
# With no overhead the search is free to split a stop, but never to be charged for it.
run(0 "generalised cost \\$5[0-9][0-9]\\." ${trip} --stop-overhead 0)
run(0 "completed top-ups asked for more" compare --network ${ROOT}/data/sydney --demands ${ROOT}/data/sydney/demands.csv)

# JSON: one valid document on stdout from every command, whatever else is asked for.
function(run_json kind)
    execute_process(COMMAND ${EVNET} ${ARGN} --format json RESULT_VARIABLE code OUTPUT_VARIABLE out
                    ERROR_VARIABLE err TIMEOUT 60)
    if(CMAKE_VERSION VERSION_LESS 3.19)
        set(problem NOTFOUND)
        if(NOT out MATCHES "\"kind\":\"${kind}\"")
            set(problem "wrong kind")
        endif()
    else()
        string(JSON got ERROR_VARIABLE problem GET "${out}" kind)
        if(NOT problem AND NOT got STREQUAL kind)
            set(problem "kind is ${got}")
        endif()
    endif()
    if(problem OR NOT code EQUAL 0)
        message(SEND_ERROR "evnet ${ARGN} --format json: ${problem} (exit ${code}) ${err}")
    endif()
endfunction()

run_json(network inspect ${hume})
run_json(route ${trip})
run_json(comparison compare ${fleet})
run_json(siting site ${fleet})
run_json(fleet simulate ${fleet} --trips ${CMAKE_CURRENT_BINARY_DIR}/cli-trips.csv)
run_json(fleet simulate ${fleet} --events)
run(0 "\"type\":\"serviceStarted\"" simulate ${fleet} --format json --events)
run(2 "--events only applies" simulate ${fleet} --events)
run(2 "--events only applies" compare ${fleet} --format json --events)
file(REMOVE ${CMAKE_CURRENT_BINARY_DIR}/cli-trips.csv)
run(2 "needs the events engine" compare ${fleet} --format json --engine static)
run(2 "^error: cannot write" simulate ${fleet} --format json --trips ${ROOT}/no/such/dir/trips.csv)
