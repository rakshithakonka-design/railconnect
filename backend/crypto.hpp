#pragma once

#ifdef _WIN32
#ifndef _CRT_RAND_S
#define _CRT_RAND_S
#endif
#include <cstdlib>
#include <io.h>
#else
#include <cstdlib>
#include <fcntl.h>
#include <unistd.h>
#endif

#include <array>
#include <cstdint>
#include <cstring>
#include <ctime>
#include <fstream>
#include <random>
#include <sstream>
#include <string>
#include <sys/stat.h>
#include <vector>

#include "json.hpp"

namespace rc::crypto {

namespace detail {

inline uint32_t rotr(uint32_t x, uint32_t n) { return (x >> n) | (x << (32 - n)); }

constexpr uint32_t K[64] = {
    0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
    0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
    0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
    0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
    0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
    0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
    0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
    0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u
};

inline std::array<uint8_t, 32> sha256_bytes(const uint8_t* data, size_t len) {
    uint32_t h[8] = {
        0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au,
        0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u
    };

    std::vector<uint8_t> msg(data, data + len);
    uint64_t bit_len = static_cast<uint64_t>(len) * 8ULL;
    msg.push_back(0x80);
    while ((msg.size() % 64) != 56) msg.push_back(0x00);
    for (int i = 7; i >= 0; --i) {
        msg.push_back(static_cast<uint8_t>((bit_len >> (i * 8)) & 0xFF));
    }

    for (size_t offset = 0; offset < msg.size(); offset += 64) {
        uint32_t w[64];
        for (int i = 0; i < 16; ++i) {
            w[i] = (static_cast<uint32_t>(msg[offset + i * 4]) << 24) |
                   (static_cast<uint32_t>(msg[offset + i * 4 + 1]) << 16) |
                   (static_cast<uint32_t>(msg[offset + i * 4 + 2]) << 8) |
                   (static_cast<uint32_t>(msg[offset + i * 4 + 3]));
        }
        for (int i = 16; i < 64; ++i) {
            uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
            uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16] + s0 + w[i - 7] + s1;
        }
        uint32_t a = h[0], b = h[1], c = h[2], d = h[3];
        uint32_t e = h[4], f = h[5], g = h[6], hh = h[7];
        for (int i = 0; i < 64; ++i) {
            uint32_t S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            uint32_t ch = (e & f) ^ ((~e) & g);
            uint32_t temp1 = hh + S1 + ch + K[i] + w[i];
            uint32_t S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
            uint32_t temp2 = S0 + maj;
            hh = g; g = f; f = e; e = d + temp1;
            d = c; c = b; b = a; a = temp1 + temp2;
        }
        h[0] += a; h[1] += b; h[2] += c; h[3] += d;
        h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
    }

    std::array<uint8_t, 32> digest{};
    for (int i = 0; i < 8; ++i) {
        digest[i * 4] = static_cast<uint8_t>((h[i] >> 24) & 0xFF);
        digest[i * 4 + 1] = static_cast<uint8_t>((h[i] >> 16) & 0xFF);
        digest[i * 4 + 2] = static_cast<uint8_t>((h[i] >> 8) & 0xFF);
        digest[i * 4 + 3] = static_cast<uint8_t>(h[i] & 0xFF);
    }
    return digest;
}

inline std::array<uint8_t, 32> hmac_sha256_bytes(const std::string& key, const uint8_t* data, size_t len) {
    std::array<uint8_t, 64> block_key{};
    if (key.size() > 64) {
        auto kh = sha256_bytes(reinterpret_cast<const uint8_t*>(key.data()), key.size());
        std::memcpy(block_key.data(), kh.data(), kh.size());
    } else {
        std::memcpy(block_key.data(), key.data(), key.size());
    }

    std::vector<uint8_t> inner;
    inner.reserve(64 + len);
    for (size_t i = 0; i < 64; ++i) inner.push_back(block_key[i] ^ 0x36);
    inner.insert(inner.end(), data, data + len);
    auto inner_hash = sha256_bytes(inner.data(), inner.size());

    std::array<uint8_t, 96> outer{};
    for (size_t i = 0; i < 64; ++i) outer[i] = block_key[i] ^ 0x5c;
    std::memcpy(outer.data() + 64, inner_hash.data(), 32);
    return sha256_bytes(outer.data(), outer.size());
}

inline std::string to_hex(const uint8_t* data, size_t len) {
    static const char hex[] = "0123456789abcdef";
    std::string out;
    out.reserve(len * 2);
    for (size_t i = 0; i < len; ++i) {
        out.push_back(hex[(data[i] >> 4) & 0x0F]);
        out.push_back(hex[data[i] & 0x0F]);
    }
    return out;
}

inline std::string base64url_encode(const std::string& input) {
    static const char tbl[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    std::string out;
    int val = 0;
    int valb = -6;
    for (unsigned char c : input) {
        val = (val << 8) + c;
        valb += 8;
        while (valb >= 0) {
            out.push_back(tbl[(val >> valb) & 0x3F]);
            valb -= 6;
        }
    }
    if (valb > -6) out.push_back(tbl[((val << 8) >> (valb + 8)) & 0x3F]);
    return out;
}

inline bool base64url_decode(const std::string& input, std::string& out) {
    static const int8_t dec[256] = {
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,62,-1,-1,
        52,53,54,55,56,57,58,59,60,61,-1,-1,-1,-1,-1,-1,
        -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9,10,11,12,13,14,
        15,16,17,18,19,20,21,22,23,24,25,-1,-1,-1,-1,63,
        -1,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,
        41,42,43,44,45,46,47,48,49,50,51,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1
    };
    out.clear();
    int val = 0;
    int valb = -8;
    for (unsigned char c : input) {
        if (c == '=') break;
        int8_t d = dec[c];
        if (d < 0) return false;
        val = (val << 6) + d;
        valb += 6;
        if (valb >= 0) {
            out.push_back(static_cast<char>((val >> valb) & 0xFF));
            valb -= 8;
        }
    }
    return true;
}

} // namespace detail

inline bool constant_time_equal(const std::string& a, const std::string& b) {
    if (a.size() != b.size()) return false;
    unsigned char diff = 0;
    for (size_t i = 0; i < a.size(); ++i) {
        diff |= static_cast<unsigned char>(a[i] ^ b[i]);
    }
    return diff == 0;
}

inline std::string random_hex(size_t num_bytes) {
    std::vector<uint8_t> buf(num_bytes);
#ifdef _WIN32
    std::random_device rd;
    size_t i = 0;
    while (i < num_bytes) {
        unsigned int rnd = rd();
        for (int b = 0; b < 4 && i < num_bytes; ++b, ++i) {
            buf[i] = static_cast<uint8_t>((rnd >> (b * 8)) & 0xFF);
        }
    }
#else
    int fd = ::open("/dev/urandom", O_RDONLY);
    if (fd >= 0) {
        size_t got = 0;
        while (got < num_bytes) {
            ssize_t n = ::read(fd, buf.data() + got, num_bytes - got);
            if (n <= 0) break;
            got += static_cast<size_t>(n);
        }
        ::close(fd);
    } else {
        std::random_device rd;
        for (size_t i = 0; i < num_bytes; ++i) {
            buf[i] = static_cast<uint8_t>(rd() & 0xFF);
        }
    }
#endif
    return detail::to_hex(buf.data(), buf.size());
}

inline std::string hmac_sha256_hex(const std::string& key, const std::string& msg) {
    auto mac = detail::hmac_sha256_bytes(key, reinterpret_cast<const uint8_t*>(msg.data()), msg.size());
    return detail::to_hex(mac.data(), mac.size());
}

// PBKDF2-HMAC-SHA256 returning 32-byte derived key in hex
inline std::string pbkdf2_sha256_hex(const std::string& password, const std::string& salt, uint32_t iterations) {
    std::vector<uint8_t> salt_block(salt.begin(), salt.end());
    salt_block.push_back(0);
    salt_block.push_back(0);
    salt_block.push_back(0);
    salt_block.push_back(1);

    auto u = detail::hmac_sha256_bytes(password, salt_block.data(), salt_block.size());
    auto result = u;
    for (uint32_t i = 1; i < iterations; ++i) {
        u = detail::hmac_sha256_bytes(password, u.data(), u.size());
        for (size_t j = 0; j < 32; ++j) result[j] ^= u[j];
    }
    return detail::to_hex(result.data(), result.size());
}

inline std::string hash_password(const std::string& password) {
    constexpr uint32_t ITERATIONS = 25000;
    std::string salt = random_hex(16);
    std::string derived = pbkdf2_sha256_hex(password, salt, ITERATIONS);
    return "pbkdf2:sha256:" + std::to_string(ITERATIONS) + "$" + salt + "$" + derived;
}

inline bool verify_password(const std::string& password, const std::string& stored_raw) {
    std::string stored = stored_raw;
    while (!stored.empty() && (stored.back() == '\r' || stored.back() == '\n' || stored.back() == ' ' || stored.back() == '\t')) {
        stored.pop_back();
    }
    if (stored.empty() || stored == "!") return false;
    const std::string prefix = "pbkdf2:sha256:";
    if (stored.rfind(prefix, 0) != 0) return false;
    size_t d1 = stored.find('$', prefix.size());
    if (d1 == std::string::npos) return false;
    size_t d2 = stored.find('$', d1 + 1);
    if (d2 == std::string::npos) return false;

    uint32_t iterations = 0;
    try {
        iterations = static_cast<uint32_t>(std::stoul(stored.substr(prefix.size(), d1 - prefix.size())));
    } catch (...) {
        return false;
    }
    if (iterations < 1000 || iterations > 1000000) return false;

    std::string salt = stored.substr(d1 + 1, d2 - d1 - 1);
    std::string expected = stored.substr(d2 + 1);
    std::string actual = pbkdf2_sha256_hex(password, salt, iterations);
    return constant_time_equal(actual, expected);
}

inline std::string load_required_secret() {
    auto trim_ws = [](std::string s) {
        size_t a = 0;
        while (a < s.size() && (s[a] == ' ' || s[a] == '\t' || s[a] == '\r' || s[a] == '\n')) ++a;
        size_t b = s.size();
        while (b > a && (s[b - 1] == ' ' || s[b - 1] == '\t' || s[b - 1] == '\r' || s[b - 1] == '\n')) --b;
        return s.substr(a, b - a);
    };

    const char* env_sec = std::getenv("SECRET_KEY");
    if (!env_sec) {
        throw std::runtime_error(
            "FATAL: SECRET_KEY environment variable is required and must be at least 32 characters.");
    }
    std::string trimmed = trim_ws(std::string(env_sec));
    if (trimmed.size() < 32) {
        throw std::runtime_error(
            "FATAL: SECRET_KEY must be at least 32 characters long. Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"");
    }
    std::string lower = trimmed;
    for (char& c : lower) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    if (lower.find("changeme") != std::string::npos || lower.find("replace-with") != std::string::npos ||
        lower.find("your-secret") != std::string::npos || lower.find("example") != std::string::npos) {
        throw std::runtime_error(
            "FATAL: SECRET_KEY appears to be a placeholder value. Configure a cryptographically random secret.");
    }
    return trimmed;
}

inline std::string base64url_encode_bytes(const uint8_t* data, size_t len) {
    return detail::base64url_encode(std::string(reinterpret_cast<const char*>(data), len));
}

inline std::string create_session_token(const std::string& secret, int64_t uid,
                                        const std::string& email, const std::string& role,
                                        int64_t ttl_seconds = 86400) {
    int64_t now = static_cast<int64_t>(std::time(nullptr));
    Json header = Json::object();
    header["alg"] = "HS256";
    header["typ"] = "JWT";

    Json payload = Json::object();
    payload["sub"] = std::to_string(uid);
    payload["uid"] = uid;
    payload["email"] = email;
    payload["role"] = role;
    payload["iat"] = now;
    payload["exp"] = now + ttl_seconds;
    payload["jti"] = random_hex(8);

    std::string header_b64 = detail::base64url_encode(header.dump());
    std::string payload_b64 = detail::base64url_encode(payload.dump());
    std::string signing_input = header_b64 + "." + payload_b64;
    auto mac = detail::hmac_sha256_bytes(
        secret,
        reinterpret_cast<const uint8_t*>(signing_input.data()),
        signing_input.size());
    std::string sig_b64 = base64url_encode_bytes(mac.data(), mac.size());
    return signing_input + "." + sig_b64;
}

inline bool verify_session_token(const std::string& secret, const std::string& token, Json& out_payload) {
    size_t d1 = token.find('.');
    if (d1 == std::string::npos || d1 == 0) return false;
    size_t d2 = token.find('.', d1 + 1);
    if (d2 == std::string::npos || d2 == d1 + 1 || d2 + 1 >= token.size()) return false;
    if (token.find('.', d2 + 1) != std::string::npos) return false;

    std::string header_b64 = token.substr(0, d1);
    std::string payload_b64 = token.substr(d1 + 1, d2 - d1 - 1);
    std::string sig_b64 = token.substr(d2 + 1);

    std::string header_json;
    if (!detail::base64url_decode(header_b64, header_json)) return false;
    Json header;
    std::string hdr_err;
    if (!Json::parse(header_json, header, hdr_err) || !header.is_object()) return false;
    if (header.get("alg").as_string() != "HS256" || header.get("typ").as_string() != "JWT") return false;

    std::string signing_input = header_b64 + "." + payload_b64;
    auto expected_mac = detail::hmac_sha256_bytes(
        secret,
        reinterpret_cast<const uint8_t*>(signing_input.data()),
        signing_input.size());
    std::string expected_sig = base64url_encode_bytes(expected_mac.data(), expected_mac.size());
    if (!constant_time_equal(sig_b64, expected_sig)) return false;

    std::string raw_json;
    if (!detail::base64url_decode(payload_b64, raw_json)) return false;
    std::string err;
    if (!Json::parse(raw_json, out_payload, err) || !out_payload.is_object()) return false;
    if (out_payload.get("exp").as_int(0) < static_cast<int64_t>(std::time(nullptr))) return false;
    return true;
}

} // namespace rc::crypto
