cmake_minimum_required(VERSION 3.16)
project(railconnect_server LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

find_package(Threads REQUIRED)

# Official MongoDB C++ driver (mongocxx / bsoncxx) is strictly mandatory.
find_package(mongocxx CONFIG REQUIRED)
find_package(bsoncxx CONFIG REQUIRED)

add_executable(railconnect_server
    main.cpp
)
target_include_directories(railconnect_server PRIVATE ${CMAKE_CURRENT_SOURCE_DIR})
target_compile_definitions(railconnect_server PRIVATE RAILCONNECT_USE_MONGODB=1)

if(MSVC)
    target_compile_options(railconnect_server PRIVATE /O2 /W4 /EHsc)
else()
    target_compile_options(railconnect_server PRIVATE -O2 -Wall -Wextra)
endif()
if(WIN32)
    target_compile_definitions(railconnect_server PRIVATE _WIN32_WINNT=0x0A00 NOMINMAX _CRT_SECURE_NO_WARNINGS)
endif()

target_link_libraries(railconnect_server PRIVATE Threads::Threads)

if(TARGET mongo::mongocxx_shared)
    target_link_libraries(railconnect_server PRIVATE mongo::mongocxx_shared)
elseif(TARGET mongo::mongocxx_static)
    target_link_libraries(railconnect_server PRIVATE mongo::mongocxx_static)
else()
    message(FATAL_ERROR "Found mongocxx package, but neither mongo::mongocxx_shared nor mongo::mongocxx_static target exists.")
endif()

if(TARGET mongo::bsoncxx_shared)
    target_link_libraries(railconnect_server PRIVATE mongo::bsoncxx_shared)
elseif(TARGET mongo::bsoncxx_static)
    target_link_libraries(railconnect_server PRIVATE mongo::bsoncxx_static)
endif()

# Optional Crow C++17 HTTP framework (defaults OFF when Crow package is not installed)
option(RAILCONNECT_ENABLE_CROW "Enable Crow C++ web framework integration" OFF)
if(RAILCONNECT_ENABLE_CROW)
    find_package(Crow CONFIG REQUIRED)
    target_compile_definitions(railconnect_server PRIVATE RAILCONNECT_USE_CROW=1)
    target_link_libraries(railconnect_server PRIVATE Crow::Crow)
endif()

if(WIN32)
    target_link_libraries(railconnect_server PRIVATE ws2_32)
endif()

# Unit test executable for custom C++17 ADS data structures
enable_testing()
add_executable(test_ads tests/test_ads.cpp)
target_include_directories(test_ads PRIVATE ${CMAKE_CURRENT_SOURCE_DIR})
if(MSVC)
    target_compile_options(test_ads PRIVATE /O2 /W4 /EHsc)
else()
    target_compile_options(test_ads PRIVATE -O2 -Wall -Wextra)
endif()
if(WIN32)
    target_compile_definitions(test_ads PRIVATE _WIN32_WINNT=0x0A00 NOMINMAX _CRT_SECURE_NO_WARNINGS)
endif()
add_test(NAME RailConnectADSTests COMMAND test_ads)
