cmake_minimum_required(VERSION 3.16)

project(ev-network-toolkit
        VERSION 0.1.0
        DESCRIPTION "Capacitated network routing, congestion and facility siting"
        LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(NOT CMAKE_BUILD_TYPE AND NOT CMAKE_CONFIGURATION_TYPES)
    set(CMAKE_BUILD_TYPE Release CACHE STRING "Build type" FORCE)
endif()

# Same arithmetic on every machine. ARM compilers fuse a*b+c into one rounding by
# default and x86 ones do not, which was enough to flip near-ties in the optimal
# planner: the committed sweeps did not reproduce on Apple Silicon.
if(NOT MSVC)
    add_compile_options(-ffp-contract=off)
endif()

# The browser build: `emcmake cmake --preset web`. It makes one thing, the engine as
# a JavaScript module; the CLI and the tests are native programs.
if(EMSCRIPTEN)
    add_compile_options(-fwasm-exceptions)
    add_link_options(-fwasm-exceptions)
endif()

option(EVNET_WERROR "Treat warnings as errors" OFF)

# Emit compile_commands.json unconditionally: clangd, VS Code's C++ extension and
# clang-tidy all read it, so IntelliSense works without anyone hand-maintaining an
# include path.
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)
option(EVNET_BUILD_TESTS "Build the test suite" ON)

# The core is a library rather than a pile of headers. Both legacy projects put
# every method body in a header, which compiled only because each had a single
# translation unit -- adding a second .cpp that included them would have produced
# duplicate-symbol link errors.
add_library(evnet_core STATIC
        src/candidates.cpp
        src/csv.cpp
        src/domain.cpp
        src/json.cpp
        src/network.cpp
        src/planner.cpp
        src/policy.cpp
        src/router.cpp
        src/scenario.cpp
        src/simulation.cpp
        src/simulator.cpp
        src/siting.cpp
        src/station_runtime.cpp
        src/station_state.cpp)

target_include_directories(evnet_core PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/include)

if(MSVC)
    target_compile_options(evnet_core PRIVATE /W4)
    if(EVNET_WERROR)
        target_compile_options(evnet_core PRIVATE /WX)
    endif()
else()
    target_compile_options(evnet_core PRIVATE
            -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wsign-conversion)
    if(EVNET_WERROR)
        target_compile_options(evnet_core PRIVATE -Werror)
    endif()
endif()

if(EMSCRIPTEN)
    add_executable(evnet_web src/wasm.cpp)
    target_link_libraries(evnet_web PRIVATE evnet_core)
    target_link_options(evnet_web PRIVATE
            -lembind
            -sMODULARIZE=1 -sEXPORT_ES6=1
            -sENVIRONMENT=web,worker,node  # node for the parity check
            -sALLOW_MEMORY_GROWTH=1
            -sSTACK_SIZE=1MB               # the default is 64 KB
            -sFILESYSTEM=0                 # datasets arrive as text
            -sDYNAMIC_EXECUTION=0)         # no eval, so a strict CSP can serve it
    set_target_properties(evnet_web PROPERTIES
            OUTPUT_NAME evnet
            SUFFIX .mjs
            RUNTIME_OUTPUT_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR}/web/engine/dist)
    return()
endif()

add_executable(evnet src/main.cpp)
target_link_libraries(evnet PRIVATE evnet_core)

if(EVNET_BUILD_TESTS)
    enable_testing()
    add_subdirectory(tests)
endif()

# Convenience: regenerate the datasets from their raw sources.
find_package(Python3 COMPONENTS Interpreter QUIET)
if(Python3_FOUND)
    add_custom_target(datasets
            COMMAND ${Python3_EXECUTABLE} ${CMAKE_CURRENT_SOURCE_DIR}/tools/build_datasets.py
            WORKING_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR}
            COMMENT "Rebuilding data/ from raw legacy sources")
endif()
