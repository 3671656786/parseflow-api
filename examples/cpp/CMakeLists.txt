cmake_minimum_required(VERSION 3.10)
project(parseflow_cpp_example CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(CURL REQUIRED)
add_executable(parseflow-parse parse.cpp)
target_link_libraries(parseflow-parse PRIVATE CURL::libcurl)
