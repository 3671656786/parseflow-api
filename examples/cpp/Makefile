# ParseFlow C++ 示例构建（需 g++ 与 libcurl 开发头文件）
# Ubuntu: sudo apt install g++ libcurl4-openssl-dev
CXX ?= g++
CXXFLAGS ?= -std=c++17 -O2 -Wall
LIBS := -lcurl

parseflow-parse: parse.cpp
	$(CXX) $(CXXFLAGS) $< $(LIBS) -o $@

clean:
	rm -f parseflow-parse

.PHONY: clean
