CMAKE := cmake
BUILD_DIR := build
CXX := g++
CXXFLAGS := -std=c++17 -O2 -pthread -Wall -Wextra

ifeq ($(OS),Windows_NT)
	TEST_TARGET := tests/test_ads.exe
	CXXFLAGS += -DNOMINMAX -D_WIN32_WINNT=0x0A00
	RM := cmd /C rmdir /S /Q
else
	TEST_TARGET := tests/test_ads
	RM := rm -rf
endif

# Strictly builds via CMake with mandatory official MongoDB C++ driver (mongocxx / bsoncxx).
all:
	$(CMAKE) -S . -B $(BUILD_DIR) -DCMAKE_BUILD_TYPE=Release
	$(CMAKE) --build $(BUILD_DIR) --config Release

test: $(TEST_TARGET)
	./$(TEST_TARGET)

$(TEST_TARGET): tests/test_ads.cpp
	$(CXX) $(CXXFLAGS) -I. -o $(TEST_TARGET) tests/test_ads.cpp

clean:
	$(RM) $(BUILD_DIR)

.PHONY: all test clean
