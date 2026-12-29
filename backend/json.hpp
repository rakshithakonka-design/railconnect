#pragma once

#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <map>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace rc {

class Json {
public:
    enum class Type { Null, Bool, Int, Double, String, Array, Object };

    using Array = std::vector<Json>;
    using Object = std::map<std::string, Json>;

    Json() : type_(Type::Null) {}
    Json(std::nullptr_t) : type_(Type::Null) {}
    Json(bool b) : type_(Type::Bool), bool_val_(b) {}
    Json(int i) : type_(Type::Int), int_val_(i) {}
    Json(long i) : type_(Type::Int), int_val_(i) {}
    Json(long long i) : type_(Type::Int), int_val_(i) {}
    Json(size_t i) : type_(Type::Int), int_val_(static_cast<int64_t>(i)) {}
    Json(double d) : type_(Type::Double), double_val_(d) {}
    Json(const char* s) : type_(Type::String), str_val_(s ? s : "") {}
    Json(std::string s) : type_(Type::String), str_val_(std::move(s)) {}
    Json(Array a) : type_(Type::Array), arr_val_(std::move(a)) {}
    Json(Object o) : type_(Type::Object), obj_val_(std::move(o)) {}

    static Json object() { return Json(Object{}); }
    static Json array() { return Json(Array{}); }

    Type type() const { return type_; }
    bool is_null() const { return type_ == Type::Null; }
    bool is_bool() const { return type_ == Type::Bool; }
    bool is_int() const { return type_ == Type::Int; }
    bool is_double() const { return type_ == Type::Double; }
    bool is_number() const { return type_ == Type::Int || type_ == Type::Double; }
    bool is_string() const { return type_ == Type::String; }
    bool is_array() const { return type_ == Type::Array; }
    bool is_object() const { return type_ == Type::Object; }

    bool as_bool(bool def = false) const {
        return type_ == Type::Bool ? bool_val_ : def;
    }
    int64_t as_int(int64_t def = 0) const {
        if (type_ == Type::Int) return int_val_;
        if (type_ == Type::Double) return static_cast<int64_t>(double_val_);
        if (type_ == Type::String) {
            try { return std::stoll(str_val_); } catch (...) { return def; }
        }
        return def;
    }
    double as_double(double def = 0.0) const {
        if (type_ == Type::Double) return double_val_;
        if (type_ == Type::Int) return static_cast<double>(int_val_);
        return def;
    }
    const std::string& as_string() const {
        static const std::string empty;
        return type_ == Type::String ? str_val_ : empty;
    }
    std::string as_string_or(const std::string& def) const {
        return type_ == Type::String ? str_val_ : def;
    }
    const Array& as_array() const {
        static const Array empty;
        return type_ == Type::Array ? arr_val_ : empty;
    }
    Array& as_array_mut() {
        if (type_ != Type::Array) {
            type_ = Type::Array;
            arr_val_.clear();
        }
        return arr_val_;
    }
    const Object& as_object() const {
        static const Object empty;
        return type_ == Type::Object ? obj_val_ : empty;
    }
    Object& as_object_mut() {
        if (type_ != Type::Object) {
            type_ = Type::Object;
            obj_val_.clear();
        }
        return obj_val_;
    }

    bool has(const std::string& key) const {
        return type_ == Type::Object && obj_val_.find(key) != obj_val_.end();
    }

    const Json& get(const std::string& key) const {
        static const Json null_val;
        if (type_ != Type::Object) return null_val;
        auto it = obj_val_.find(key);
        return it == obj_val_.end() ? null_val : it->second;
    }

    Json& operator[](const std::string& key) {
        if (type_ != Type::Object) {
            type_ = Type::Object;
            obj_val_.clear();
        }
        return obj_val_[key];
    }

    void push_back(Json val) {
        if (type_ != Type::Array) {
            type_ = Type::Array;
            arr_val_.clear();
        }
        arr_val_.push_back(std::move(val));
    }

    static std::string escape_string(const std::string& s) {
        std::string out;
        out.reserve(s.size() + 2);
        out.push_back('"');
        for (unsigned char c : s) {
            switch (c) {
                case '"': out += "\\\""; break;
                case '\\': out += "\\\\"; break;
                case '\b': out += "\\b"; break;
                case '\f': out += "\\f"; break;
                case '\n': out += "\\n"; break;
                case '\r': out += "\\r"; break;
                case '\t': out += "\\t"; break;
                default:
                    if (c < 0x20) {
                        char buf[8];
                        std::snprintf(buf, sizeof(buf), "\\u%04x", c);
                        out += buf;
                    } else {
                        out.push_back(static_cast<char>(c));
                    }
                    break;
            }
        }
        out.push_back('"');
        return out;
    }

    std::string dump() const {
        std::string out;
        dump_to(out);
        return out;
    }

    static bool parse(const std::string& input, Json& out, std::string& err) {
        Parser p(input);
        if (!p.parse_value(out)) {
            err = p.error;
            return false;
        }
        p.skip_ws();
        if (p.pos != p.src.size()) {
            err = "Trailing characters after JSON value";
            return false;
        }
        return true;
    }

private:
    Type type_ = Type::Null;
    bool bool_val_ = false;
    int64_t int_val_ = 0;
    double double_val_ = 0.0;
    std::string str_val_;
    Array arr_val_;
    Object obj_val_;

    void dump_to(std::string& out) const {
        switch (type_) {
            case Type::Null:
                out += "null";
                break;
            case Type::Bool:
                out += (bool_val_ ? "true" : "false");
                break;
            case Type::Int:
                out += std::to_string(int_val_);
                break;
            case Type::Double: {
                if (std::isnan(double_val_) || std::isinf(double_val_)) {
                    out += "null";
                } else {
                    char buf[64];
                    std::snprintf(buf, sizeof(buf), "%.10g", double_val_);
                    out += buf;
                }
                break;
            }
            case Type::String:
                out += escape_string(str_val_);
                break;
            case Type::Array:
                out.push_back('[');
                for (size_t i = 0; i < arr_val_.size(); ++i) {
                    if (i > 0) out.push_back(',');
                    arr_val_[i].dump_to(out);
                }
                out.push_back(']');
                break;
            case Type::Object: {
                out.push_back('{');
                bool first = true;
                for (const auto& kv : obj_val_) {
                    if (!first) out.push_back(',');
                    first = false;
                    out += escape_string(kv.first);
                    out.push_back(':');
                    kv.second.dump_to(out);
                }
                out.push_back('}');
                break;
            }
        }
    }

    struct Parser {
        const std::string& src;
        size_t pos = 0;
        std::string error;
        int depth = 0;

        explicit Parser(const std::string& s) : src(s) {}

        void skip_ws() {
            while (pos < src.size() &&
                   (src[pos] == ' ' || src[pos] == '\t' || src[pos] == '\n' || src[pos] == '\r')) {
                ++pos;
            }
        }

        bool parse_value(Json& out) {
            if (++depth > 64) {
                error = "JSON nesting too deep";
                return false;
            }
            skip_ws();
            if (pos >= src.size()) {
                error = "Unexpected end of JSON";
                --depth;
                return false;
            }
            char c = src[pos];
            bool ok = false;
            if (c == 'n') ok = parse_literal("null", Json(nullptr), out);
            else if (c == 't') ok = parse_literal("true", Json(true), out);
            else if (c == 'f') ok = parse_literal("false", Json(false), out);
            else if (c == '"') {
                std::string s;
                ok = parse_string(s);
                if (ok) out = Json(std::move(s));
            } else if (c == '[') ok = parse_array(out);
            else if (c == '{') ok = parse_object(out);
            else if (c == '-' || std::isdigit(static_cast<unsigned char>(c))) ok = parse_number(out);
            else error = "Unexpected character in JSON";
            --depth;
            return ok;
        }

        bool parse_literal(const char* lit, Json val, Json& out) {
            size_t len = 0;
            while (lit[len]) ++len;
            if (src.compare(pos, len, lit) != 0) {
                error = "Invalid JSON literal";
                return false;
            }
            pos += len;
            out = std::move(val);
            return true;
        }

        bool parse_hex4(uint32_t& code) {
            if (pos + 4 > src.size()) {
                error = "Incomplete unicode escape";
                return false;
            }
            code = 0;
            for (int i = 0; i < 4; ++i) {
                char c = src[pos++];
                code <<= 4;
                if (c >= '0' && c <= '9') code |= static_cast<uint32_t>(c - '0');
                else if (c >= 'a' && c <= 'f') code |= static_cast<uint32_t>(c - 'a' + 10);
                else if (c >= 'A' && c <= 'F') code |= static_cast<uint32_t>(c - 'A' + 10);
                else {
                    error = "Invalid hex digit in unicode escape";
                    return false;
                }
            }
            return true;
        }

        static void append_utf8(std::string& out, uint32_t cp) {
            if (cp <= 0x7F) {
                out.push_back(static_cast<char>(cp));
            } else if (cp <= 0x7FF) {
                out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
                out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
            } else if (cp <= 0xFFFF) {
                out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
                out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
                out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
            } else {
                out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
                out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
                out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
                out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
            }
        }

        bool parse_string(std::string& out) {
            if (pos >= src.size() || src[pos] != '"') {
                error = "Expected string";
                return false;
            }
            ++pos;
            out.clear();
            while (pos < src.size()) {
                char c = src[pos++];
                if (c == '"') return true;
                if (c == '\\') {
                    if (pos >= src.size()) {
                        error = "Unterminated escape";
                        return false;
                    }
                    char e = src[pos++];
                    switch (e) {
                        case '"': out.push_back('"'); break;
                        case '\\': out.push_back('\\'); break;
                        case '/': out.push_back('/'); break;
                        case 'b': out.push_back('\b'); break;
                        case 'f': out.push_back('\f'); break;
                        case 'n': out.push_back('\n'); break;
                        case 'r': out.push_back('\r'); break;
                        case 't': out.push_back('\t'); break;
                        case 'u': {
                            uint32_t cp = 0;
                            if (!parse_hex4(cp)) return false;
                            if (cp >= 0xD800 && cp <= 0xDBFF && pos + 2 <= src.size() &&
                                src[pos] == '\\' && src[pos + 1] == 'u') {
                                pos += 2;
                                uint32_t low = 0;
                                if (!parse_hex4(low)) return false;
                                if (low >= 0xDC00 && low <= 0xDFFF) {
                                    cp = 0x10000 + (((cp - 0xD800) << 10) | (low - 0xDC00));
                                }
                            }
                            append_utf8(out, cp);
                            break;
                        }
                        default:
                            error = "Invalid escape sequence";
                            return false;
                    }
                } else {
                    out.push_back(c);
                }
            }
            error = "Unterminated string";
            return false;
        }

        bool parse_number(Json& out) {
            size_t start = pos;
            if (src[pos] == '-') ++pos;
            if (pos >= src.size() || !std::isdigit(static_cast<unsigned char>(src[pos]))) {
                error = "Invalid number";
                return false;
            }
            while (pos < src.size() && std::isdigit(static_cast<unsigned char>(src[pos]))) ++pos;
            bool is_float = false;
            if (pos < src.size() && src[pos] == '.') {
                is_float = true;
                ++pos;
                if (pos >= src.size() || !std::isdigit(static_cast<unsigned char>(src[pos]))) {
                    error = "Invalid fraction in number";
                    return false;
                }
                while (pos < src.size() && std::isdigit(static_cast<unsigned char>(src[pos]))) ++pos;
            }
            if (pos < src.size() && (src[pos] == 'e' || src[pos] == 'E')) {
                is_float = true;
                ++pos;
                if (pos < src.size() && (src[pos] == '+' || src[pos] == '-')) ++pos;
                if (pos >= src.size() || !std::isdigit(static_cast<unsigned char>(src[pos]))) {
                    error = "Invalid exponent in number";
                    return false;
                }
                while (pos < src.size() && std::isdigit(static_cast<unsigned char>(src[pos]))) ++pos;
            }
            std::string num_str = src.substr(start, pos - start);
            try {
                if (is_float) {
                    out = Json(std::stod(num_str));
                } else {
                    out = Json(static_cast<int64_t>(std::stoll(num_str)));
                }
                return true;
            } catch (...) {
                error = "Number out of range";
                return false;
            }
        }

        bool parse_array(Json& out) {
            ++pos; // '['
            Array arr;
            skip_ws();
            if (pos < src.size() && src[pos] == ']') {
                ++pos;
                out = Json(std::move(arr));
                return true;
            }
            while (pos < src.size()) {
                Json elem;
                if (!parse_value(elem)) return false;
                arr.push_back(std::move(elem));
                skip_ws();
                if (pos >= src.size()) break;
                if (src[pos] == ']') {
                    ++pos;
                    out = Json(std::move(arr));
                    return true;
                }
                if (src[pos] != ',') {
                    error = "Expected ',' or ']' in array";
                    return false;
                }
                ++pos;
            }
            error = "Unterminated array";
            return false;
        }

        bool parse_object(Json& out) {
            ++pos; // '{'
            Object obj;
            skip_ws();
            if (pos < src.size() && src[pos] == '}') {
                ++pos;
                out = Json(std::move(obj));
                return true;
            }
            while (pos < src.size()) {
                skip_ws();
                std::string key;
                if (!parse_string(key)) return false;
                skip_ws();
                if (pos >= src.size() || src[pos] != ':') {
                    error = "Expected ':' after object key";
                    return false;
                }
                ++pos;
                Json val;
                if (!parse_value(val)) return false;
                obj[std::move(key)] = std::move(val);
                skip_ws();
                if (pos >= src.size()) break;
                if (src[pos] == '}') {
                    ++pos;
                    out = Json(std::move(obj));
                    return true;
                }
                if (src[pos] != ',') {
                    error = "Expected ',' or '}' in object";
                    return false;
                }
                ++pos;
            }
            error = "Unterminated object";
            return false;
        }
    };
};

} // namespace rc
