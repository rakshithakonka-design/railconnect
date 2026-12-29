#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

#ifdef RAILCONNECT_USE_CROW
#include <crow.h>
#elif defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
using socket_t = SOCKET;
#define INVALID_SOCK INVALID_SOCKET
#define close_sock(s) ::closesocket(s)
#define SHUT_SOCK SD_BOTH
#else
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>
using socket_t = int;
#define INVALID_SOCK (-1)
#define close_sock(s) ::close(s)
#define SHUT_SOCK SHUT_RDWR
#endif

#include "json.hpp"
#include "store.hpp"

using namespace rc;

namespace {

volatile std::sig_atomic_t g_running = 1;
#ifndef RAILCONNECT_USE_CROW
socket_t g_server_fd = INVALID_SOCK;
#endif

void handle_signal(int) {
    g_running = 0;
#ifndef RAILCONNECT_USE_CROW
    if (g_server_fd != INVALID_SOCK) {
        ::shutdown(g_server_fd, SHUT_SOCK);
        close_sock(g_server_fd);
        g_server_fd = INVALID_SOCK;
    }
#endif
}

std::string url_decode(const std::string& in) {
    std::string out;
    out.reserve(in.size());
    for (size_t i = 0; i < in.size(); ++i) {
        if (in[i] == '+') {
            out.push_back(' ');
        } else if (in[i] == '%' && i + 2 < in.size()) {
            auto hex_val = [](char c) -> int {
                if (c >= '0' && c <= '9') return c - '0';
                if (c >= 'a' && c <= 'f') return c - 'a' + 10;
                if (c >= 'A' && c <= 'F') return c - 'A' + 10;
                return -1;
            };
            int hi = hex_val(in[i + 1]);
            int lo = hex_val(in[i + 2]);
            if (hi >= 0 && lo >= 0) {
                out.push_back(static_cast<char>((hi << 4) | lo));
                i += 2;
            } else {
                out.push_back(in[i]);
            }
        } else {
            out.push_back(in[i]);
        }
    }
    return out;
}

std::map<std::string, std::string> parse_query(const std::string& qs) {
    std::map<std::string, std::string> out;
    size_t pos = 0;
    while (pos < qs.size()) {
        size_t amp = qs.find('&', pos);
        if (amp == std::string::npos) amp = qs.size();
        std::string pair = qs.substr(pos, amp - pos);
        size_t eq = pair.find('=');
        if (eq != std::string::npos) {
            out[url_decode(pair.substr(0, eq))] = url_decode(pair.substr(eq + 1));
        } else if (!pair.empty()) {
            out[url_decode(pair)] = "";
        }
        pos = amp + 1;
    }
    return out;
}

struct HttpRequest {
    std::string method;
    std::string path;
    std::map<std::string, std::string> query;
    std::map<std::string, std::string> headers;
    std::string body;

    std::string header(const std::string& name) const {
        auto it = headers.find(to_lower(name));
        return it == headers.end() ? "" : it->second;
    }

    std::string query_param(const std::string& key, const std::string& def = "") const {
        auto it = query.find(key);
        return it == query.end() ? def : it->second;
    }
};

std::string extract_token(const HttpRequest& req, bool& used_cookie) {
    used_cookie = false;
    std::string auth = req.header("authorization");
    if (auth.rfind("Bearer ", 0) == 0) {
        std::string tok = trim(auth.substr(7));
        if (!tok.empty()) return tok;
    }
    std::string cookie = req.header("cookie");
    size_t pos = 0;
    while (pos < cookie.size()) {
        size_t semi = cookie.find(';', pos);
        if (semi == std::string::npos) semi = cookie.size();
        std::string part = trim(cookie.substr(pos, semi - pos));
        if (part.rfind("railconnect_session=", 0) == 0) {
            used_cookie = true;
            return trim(part.substr(std::strlen("railconnect_session=")));
        }
        pos = semi + 1;
    }
    return "";
}

bool is_https(const HttpRequest& req) {
    std::string proto = to_lower(req.header("x-forwarded-proto"));
    std::string origin = to_lower(req.header("origin"));
    std::string referer = to_lower(req.header("referer"));
    if (origin.rfind("http://localhost", 0) == 0 || origin.rfind("http://127.0.0.1", 0) == 0 ||
        referer.rfind("http://localhost", 0) == 0 || referer.rfind("http://127.0.0.1", 0) == 0) {
        return false;
    }
    return proto.find("https") != std::string::npos || origin.rfind("https://", 0) == 0 || referer.rfind("https://", 0) == 0;
}

std::string build_session_cookie(const HttpRequest& req, const std::string& token, int max_age) {
    if (is_https(req)) {
        return "railconnect_session=" + token + "; Path=/; HttpOnly; SameSite=None; Secure; Partitioned; Max-Age=" + std::to_string(max_age);
    }
    return "railconnect_session=" + token + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + std::to_string(max_age);
}

Json parse_json_body(const HttpRequest& req) {
    if (req.body.empty()) return Json::object();
    Json out;
    std::string err;
    if (!Json::parse(req.body, out, err) || !out.is_object()) {
        throw HttpError{400, "Invalid JSON request body."};
    }
    return out;
}

void check_csrf_for_cookie_mutation(const HttpRequest& req, bool used_cookie) {
    if (!used_cookie) return;
    if (req.method == "GET" || req.method == "HEAD" || req.method == "OPTIONS") return;
    if (req.header("x-requested-with").empty()) {
        throw HttpError{403, "Cross-site request verification failed."};
    }
}

bool parse_positive_int(const std::string& s, int64_t& out) {
    if (s.empty()) return false;
    for (unsigned char c : s) {
        if (!std::isdigit(c)) return false;
    }
    try {
        out = std::stoll(s);
        return out > 0;
    } catch (...) {
        return false;
    }
}

void split_path(const std::string& path, std::vector<std::string>& parts) {
    parts.clear();
    size_t pos = 0;
    while (pos < path.size()) {
        if (path[pos] == '/') { ++pos; continue; }
        size_t slash = path.find('/', pos);
        if (slash == std::string::npos) slash = path.size();
        parts.push_back(url_decode(path.substr(pos, slash - pos)));
        pos = slash;
    }
}

// Unified REST dispatcher shared by both Crow (RAILCONNECT_USE_CROW=1) and POSIX HTTP/1.1 fallback.
void dispatch_request(const HttpRequest& req, RailConnectEngine* engine,
                      int& out_status, Json& out_payload, std::string& out_cookie) {
    out_status = 200;
    out_payload = Json::object();
    out_cookie.clear();

    bool used_cookie = false;
    std::string token = extract_token(req, used_cookie);
    const std::string& m = req.method;
    const std::string& p = req.path;
    std::vector<std::string> segs;
    split_path(p, segs);

    try {
        if (m == "GET" && p == "/api/health") {
            Json ok = Json::object();
            ok["status"] = engine->is_mongodb_healthy() ? "ok" : "degraded";
#ifdef RAILCONNECT_USE_CROW
            ok["engine"] = "cpp17-crow";
#else
            ok["engine"] = "cpp17-native";
#endif
            ok["database"] = engine->get_database_status();
            out_status = engine->is_mongodb_healthy() ? 200 : 503;
            out_payload = std::move(ok);
        } else if (m == "GET" && p == "/api/db/status") {
            out_status = engine->is_mongodb_healthy() ? 200 : 503;
            out_payload = engine->get_database_status();
        }
        // ---------------- AUTH ----------------
        else if (m == "POST" && p == "/api/auth/register") {
            out_payload = engine->register_user(parse_json_body(req));
            out_cookie = build_session_cookie(req, out_payload.get("token").as_string(), 86400);
            out_status = 201;
        } else if (m == "POST" && p == "/api/auth/login") {
            std::string ip = req.header("x-forwarded-for");
            if (ip.empty()) ip = "local";
            out_payload = engine->login_user(parse_json_body(req), ip);
            out_cookie = build_session_cookie(req, out_payload.get("token").as_string(), 86400);
            out_status = 200;
        } else if (m == "POST" && p == "/api/auth/logout") {
            out_payload["message"] = "Signed out successfully.";
            out_cookie = build_session_cookie(req, "", 0);
            out_status = 200;
        } else if (m == "GET" && p == "/api/auth/me") {
            User u = engine->require_user(token);
            out_payload["user"] = u.to_public_json();
        } else if (m == "PUT" && p == "/api/auth/me") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User u = engine->require_user(token);
            out_payload = engine->update_profile(u, parse_json_body(req));
        }
        // ---------------- NOTIFICATIONS ----------------
        else if (m == "GET" && p == "/api/notifications") {
            User u = engine->require_user(token);
            out_payload = engine->list_notifications(u);
        } else if (segs.size() == 4 && segs[0] == "api" && segs[1] == "notifications" && segs[3] == "read" && m == "POST") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User u = engine->require_user(token);
            int64_t nid = 0;
            if (!parse_positive_int(segs[2], nid)) throw HttpError{400, "Invalid notification identifier."};
            out_payload = engine->mark_notification_read(u, nid);
        }
        // ---------------- PUBLIC LANDING / OVERVIEW ----------------
        else if (m == "GET" && p == "/api/dashboard/public-stats") {
            out_payload = engine->get_public_stats();
        } else if (m == "GET" && p == "/api/public/overview") {
            out_payload = engine->get_public_overview();
        }
        // ---------------- TRAINS & STATIONS ----------------
        else if (m == "GET" && p == "/api/trains/stations") {
            engine->require_user(token);
            out_payload = engine->list_stations(req.query_param("q"));
        } else if (m == "GET" && p == "/api/trains/search") {
            engine->require_user(token);
            out_payload = engine->search_trains(
                req.query_param("source"), req.query_param("destination"), req.query_param("date"));
        } else if (m == "GET" && p == "/api/trains") {
            engine->require_user(token);
            out_payload = engine->list_trains(req.query_param("date"));
        }
        // /api/trains/:id/route[/stations[/:stationId]]
        else if (segs.size() == 4 && segs[0] == "api" && segs[1] == "trains" && segs[3] == "route" && m == "GET") {
            int64_t tid = 0;
            if (!parse_positive_int(segs[2], tid)) throw HttpError{400, "Invalid train identifier."};
            out_payload = engine->get_train_route(tid);
        } else if (segs.size() == 5 && segs[0] == "api" && segs[1] == "trains" && segs[3] == "route" && segs[4] == "stations" && m == "POST") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User admin = engine->require_admin(token);
            int64_t tid = 0;
            if (!parse_positive_int(segs[2], tid)) throw HttpError{400, "Invalid train identifier."};
            out_payload = engine->add_route_station(admin, tid, parse_json_body(req));
            out_status = 201;
        } else if (segs.size() == 6 && segs[0] == "api" && segs[1] == "trains" && segs[3] == "route" && segs[4] == "stations" && m == "PUT") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User admin = engine->require_admin(token);
            int64_t tid = 0;
            if (!parse_positive_int(segs[2], tid)) throw HttpError{400, "Invalid train identifier."};
            out_payload = engine->update_route_station(admin, tid, segs[5], parse_json_body(req));
        } else if (segs.size() == 6 && segs[0] == "api" && segs[1] == "trains" && segs[3] == "route" && segs[4] == "stations" && m == "DELETE") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User admin = engine->require_admin(token);
            int64_t tid = 0;
            if (!parse_positive_int(segs[2], tid)) throw HttpError{400, "Invalid train identifier."};
            out_payload = engine->delete_route_station(admin, tid, segs[5]);
        } else if (segs.size() == 4 && segs[0] == "api" && segs[1] == "trains" && segs[3] == "seats" && m == "GET") {
            engine->require_user(token);
            int64_t tid = 0;
            if (!parse_positive_int(segs[2], tid)) throw HttpError{400, "Invalid train identifier."};
            out_payload = engine->get_train_seats(
                tid,
                req.query_param("date"),
                req.query_param("class", req.query_param("travel_class", "3A")),
                req.query_param("boarding"),
                req.query_param("destination"));
        } else if (segs.size() == 3 && segs[0] == "api" && segs[1] == "trains" && m == "GET") {
            engine->require_user(token);
            int64_t tid = 0;
            if (!parse_positive_int(segs[2], tid)) throw HttpError{400, "Invalid train identifier."};
            out_payload = engine->get_train_by_id(tid, req.query_param("date"));
        }
        // ---------------- ADMIN ROUTES (RBAC: ADMIN ONLY) ----------------
        else if (m == "POST" && p == "/api/admin/trains") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User admin = engine->require_admin(token);
            out_payload = engine->admin_create_train(admin, parse_json_body(req));
            out_status = 201;
        } else if (segs.size() == 4 && segs[0] == "api" && segs[1] == "admin" && segs[2] == "trains" && m == "PUT") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User admin = engine->require_admin(token);
            int64_t tid = 0;
            if (!parse_positive_int(segs[3], tid)) throw HttpError{400, "Invalid train identifier."};
            out_payload = engine->admin_update_train(admin, tid, parse_json_body(req));
        } else if (segs.size() == 5 && segs[0] == "api" && segs[1] == "admin" && segs[2] == "trains" && segs[4] == "cancel-service" && m == "POST") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User admin = engine->require_admin(token);
            int64_t tid = 0;
            if (!parse_positive_int(segs[3], tid)) throw HttpError{400, "Invalid train identifier."};
            Json body = parse_json_body(req);
            out_payload = engine->admin_cancel_train_service(admin, tid, body.get("reason").as_string_or("Operational service cancellation"));
        } else if (segs.size() == 4 && segs[0] == "api" && segs[1] == "admin" && segs[2] == "trains" && m == "DELETE") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User admin = engine->require_admin(token);
            int64_t tid = 0;
            if (!parse_positive_int(segs[3], tid)) throw HttpError{400, "Invalid train identifier."};
            out_payload = engine->admin_delete_train(admin, tid);
        } else if (m == "GET" && p == "/api/admin/analytics") {
            engine->require_admin(token);
            out_payload = engine->admin_analytics();
        } else if (m == "GET" && p == "/api/admin/bookings") {
            User admin = engine->require_admin(token);
            int64_t tid = 0;
            parse_positive_int(req.query_param("train_id"), tid);
            out_payload = engine->list_bookings(
                admin, req.query_param("status"), "all",
                req.query_param("pnr"), tid, req.query_param("date"));
        } else if (m == "GET" && p == "/api/admin/users") {
            engine->require_admin(token);
            out_payload = engine->admin_users();
        } else if (m == "GET" && p == "/api/admin/activity") {
            engine->require_admin(token);
            int64_t limit = 80;
            parse_positive_int(req.query_param("limit"), limit);
            if (limit <= 0 || limit > 250) limit = 80;
            out_payload = engine->admin_activity(limit);
        }
        // ---------------- PAYMENTS ----------------
        else if (m == "GET" && p == "/api/payments/config") {
            engine->require_user(token);
            out_payload = engine->get_payment_config();
        } else if (m == "POST" && p == "/api/payments/create-order") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User u = engine->require_user(token);
            if (u.role == "admin") throw HttpError{403, "Admin accounts manage operations and cannot book passenger tickets."};
            out_payload = engine->create_payment_order(u, parse_json_body(req));
            out_status = 201;
        } else if (m == "POST" && p == "/api/payments/verify") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User u = engine->require_user(token);
            if (u.role == "admin") throw HttpError{403, "Admin accounts manage operations and cannot book passenger tickets."};
            out_payload = engine->verify_payment_and_book(u, parse_json_body(req));
            out_status = 201;
        }
        // ---------------- BOOKINGS ----------------
        else if (m == "POST" && p == "/api/bookings") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User u = engine->require_user(token);
            if (u.role == "admin") throw HttpError{403, "Admin accounts manage operations and cannot book passenger tickets."};
            out_payload = engine->create_booking(u, parse_json_body(req));
            out_status = 201;
        } else if (m == "GET" && p == "/api/bookings") {
            User u = engine->require_user(token);
            int64_t tid = 0;
            parse_positive_int(req.query_param("train_id"), tid);
            out_payload = engine->list_bookings(
                u, req.query_param("status"), req.query_param("scope", "mine"),
                req.query_param("pnr"), tid, req.query_param("date"));
        } else if (m == "POST" && p == "/api/bookings/cancel") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User u = engine->require_user(token);
            Json body = parse_json_body(req);
            out_payload = engine->cancel_booking(u, body.get("pnr").as_string());
        } else if (m == "POST" && p == "/api/bookings/cancel-group") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User u = engine->require_user(token);
            Json body = parse_json_body(req);
            out_payload = engine->cancel_group_booking(u, body.get("group_pnr").as_string_or(body.get("pnr").as_string()));
        } else if (segs.size() == 3 && segs[0] == "api" && segs[1] == "bookings" && m == "GET") {
            User u = engine->require_user(token);
            out_payload = engine->get_booking_by_pnr(u, segs[2]);
        }
        // ---------------- WAITING LIST (SCOPED & ANONYMIZED BY ROLE) ----------------
        else if (m == "GET" && p == "/api/waiting-list") {
            User u = engine->require_user(token);
            int64_t tid = 0;
            parse_positive_int(req.query_param("train_id"), tid);
            out_payload = engine->get_waiting_list(
                u, tid,
                req.query_param("date"),
                req.query_param("class", req.query_param("travel_class")),
                req.query_param("boarding"),
                req.query_param("destination"));
        } else if (segs.size() == 3 && segs[0] == "api" && segs[1] == "waiting-list" && m == "GET") {
            User u = engine->require_user(token);
            int64_t tid = 0;
            if (!parse_positive_int(segs[2], tid)) throw HttpError{400, "Invalid train identifier."};
            out_payload = engine->get_waiting_list(
                u, tid,
                req.query_param("date"),
                req.query_param("class", req.query_param("travel_class")),
                req.query_param("boarding"),
                req.query_param("destination"));
        }
        // ---------------- PRIORITY REQUESTS (SCOPED & ANONYMIZED; VERIFY/ASSIGN/DECIDE ADMIN ONLY) ----------------
        else if (m == "GET" && p == "/api/priority") {
            User u = engine->require_user(token);
            out_payload = engine->list_priority_requests(u);
        } else if (m == "POST" && p == "/api/priority") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User u = engine->require_user(token);
            out_payload = engine->create_priority_request(u, parse_json_body(req));
            out_status = 201;
        } else if (m == "POST" && p == "/api/priority/process") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User admin = engine->require_admin(token);
            out_payload = engine->process_next_priority_request(admin);
        } else if (segs.size() == 4 && segs[0] == "api" && segs[1] == "priority" && segs[3] == "priority" && m == "PUT") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User admin = engine->require_admin(token);
            int64_t rid = 0;
            if (!parse_positive_int(segs[2], rid)) throw HttpError{400, "Invalid request identifier."};
            out_payload = engine->admin_update_priority(admin, rid, parse_json_body(req));
        } else if (segs.size() == 4 && segs[0] == "api" && segs[1] == "priority" && segs[3] == "decision" && m == "POST") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User admin = engine->require_admin(token);
            int64_t rid = 0;
            if (!parse_positive_int(segs[2], rid)) throw HttpError{400, "Invalid request identifier."};
            Json body = parse_json_body(req);
            out_payload = engine->admin_decide_priority(admin, rid, body.get("decision").as_string());
        }
        // ---------------- RAILRESCUE (WEIGHTED GRAPH + DIJKSTRA) ----------------
        else if (m == "GET" && p == "/api/railrescue/search") {
            engine->require_user(token);
            int64_t pax = 1, min_tr = 30;
            parse_positive_int(req.query_param("passengers", "1"), pax);
            parse_positive_int(req.query_param("min_transfer", "30"), min_tr);
            out_payload = engine->search_rail_rescue(
                req.query_param("source"),
                req.query_param("destination"),
                req.query_param("date"),
                req.query_param("class", req.query_param("travel_class", "3A")),
                pax,
                min_tr,
                req.query_param("mode", "balanced"));
        } else if (m == "POST" && p == "/api/railrescue/book") {
            check_csrf_for_cookie_mutation(req, used_cookie);
            User u = engine->require_user(token);
            out_payload = engine->book_rail_rescue(u, parse_json_body(req));
            out_status = 201;
        }
        // ---------------- PASSENGER DASHBOARD ----------------
        else if (m == "GET" && p == "/api/dashboard/stats") {
            User u = engine->require_user(token);
            out_payload = engine->get_dashboard_stats(u);
        } else if (m == "GET" && p == "/api/dashboard/recent-bookings") {
            User u = engine->require_user(token);
            out_payload = engine->get_recent_bookings(u);
        }
        // ---------------- DSA VISUALIZER (ADMIN ONLY — LIVE C++17 STATE) ----------------
        else if (m == "GET" && (p == "/api/visualizer/route-list" || p == "/api/visualizer/linked-list")) {
            engine->require_admin(token);
            int64_t tid = 0;
            parse_positive_int(req.query_param("train_id"), tid);
            out_payload = engine->get_visualizer_route_list(tid);
        } else if (m == "GET" && p == "/api/visualizer/queue") {
            engine->require_admin(token);
            int64_t tid = 0;
            parse_positive_int(req.query_param("train_id"), tid);
            out_payload = engine->get_visualizer_queue(tid);
        } else if (m == "GET" && p == "/api/visualizer/confirmed-list") {
            engine->require_admin(token);
            int64_t tid = 0;
            parse_positive_int(req.query_param("train_id"), tid);
            out_payload = engine->get_visualizer_confirmed_list(tid);
        } else if (m == "GET" && p == "/api/visualizer/rac-queue") {
            engine->require_admin(token);
            int64_t tid = 0;
            parse_positive_int(req.query_param("train_id"), tid);
            out_payload = engine->get_visualizer_rac_queue(tid);
        } else if (m == "GET" && p == "/api/visualizer/rail-rescue-graph") {
            engine->require_admin(token);
            out_payload = engine->get_visualizer_rail_rescue_graph(
                req.query_param("source"),
                req.query_param("destination"),
                req.query_param("date"),
                req.query_param("class", "3A"),
                req.query_param("mode", "balanced"));
        } else if (m == "GET" && p == "/api/visualizer/hash-map") {
            engine->require_admin(token);
            out_payload = engine->get_visualizer_hash_map();
        } else if (m == "GET" && p == "/api/visualizer/priority-queue") {
            engine->require_admin(token);
            out_payload = engine->get_visualizer_priority_queue();
        } else {
            out_status = 404;
            out_payload["error"] = "Requested API endpoint was not found.";
        }
    } catch (const HttpError& err) {
        out_status = err.status;
        out_payload = Json::object();
        out_payload["error"] = err.message;
    } catch (const std::exception& exc) {
        out_status = 500;
        out_payload = Json::object();
        out_payload["error"] = std::string("Server error: ") + exc.what();
    }
}

#ifndef RAILCONNECT_USE_CROW
const char* status_text(int code) {
    switch (code) {
        case 200: return "OK";
        case 201: return "Created";
        case 400: return "Bad Request";
        case 401: return "Unauthorized";
        case 403: return "Forbidden";
        case 404: return "Not Found";
        case 409: return "Conflict";
        case 413: return "Payload Too Large";
        case 429: return "Too Many Requests";
        case 503: return "Service Unavailable";
        default: return "Internal Server Error";
    }
}

void send_all(socket_t fd, const char* data, size_t len) {
    size_t sent = 0;
    while (sent < len) {
#ifdef _WIN32
        int n = ::send(fd, data + sent, static_cast<int>(len - sent), 0);
#else
        ssize_t n = ::send(fd, data + sent, len - sent, MSG_NOSIGNAL);
#endif
        if (n <= 0) break;
        sent += static_cast<size_t>(n);
    }
}

void send_json(socket_t fd, int status, const Json& payload, const std::string& set_cookie = "") {
    std::string body = payload.dump();
    std::ostringstream resp;
    resp << "HTTP/1.1 " << status << " " << status_text(status) << "\r\n"
         << "Content-Type: application/json; charset=utf-8\r\n"
         << "Content-Length: " << body.size() << "\r\n"
         << "X-Content-Type-Options: nosniff\r\n"
         << "X-Frame-Options: DENY\r\n"
         << "Cache-Control: no-store\r\n";
    if (!set_cookie.empty()) {
        resp << "Set-Cookie: " << set_cookie << "\r\n";
    }
    resp << "Connection: close\r\n\r\n";
    std::string header_str = resp.str();
    send_all(fd, header_str.data(), header_str.size());
    send_all(fd, body.data(), body.size());
}

bool read_http_request(socket_t fd, HttpRequest& req) {
    constexpr size_t MAX_HEADER = 32768;
    constexpr size_t MAX_BODY = 1048576;

    std::string buffer;
    buffer.reserve(4096);
    char chunk[4096];
    size_t header_end = std::string::npos;

    while (header_end == std::string::npos) {
#ifdef _WIN32
        int n = ::recv(fd, chunk, static_cast<int>(sizeof(chunk)), 0);
#else
        ssize_t n = ::recv(fd, chunk, sizeof(chunk), 0);
#endif
        if (n <= 0) return false;
        buffer.append(chunk, static_cast<size_t>(n));
        if (buffer.size() > MAX_HEADER && buffer.find("\r\n\r\n") == std::string::npos) {
            return false;
        }
        header_end = buffer.find("\r\n\r\n");
    }

    std::string header_part = buffer.substr(0, header_end);
    std::string body_part = buffer.substr(header_end + 4);

    std::istringstream hs(header_part);
    std::string request_line;
    if (!std::getline(hs, request_line)) return false;
    if (!request_line.empty() && request_line.back() == '\r') request_line.pop_back();

    std::istringstream rls(request_line);
    std::string target, version;
    if (!(rls >> req.method >> target >> version)) return false;

    size_t qpos = target.find('?');
    if (qpos != std::string::npos) {
        req.path = target.substr(0, qpos);
        req.query = parse_query(target.substr(qpos + 1));
    } else {
        req.path = target;
    }
    while (req.path.size() > 1 && req.path.back() == '/') req.path.pop_back();

    std::string line;
    size_t content_length = 0;
    while (std::getline(hs, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        size_t colon = line.find(':');
        if (colon == std::string::npos) continue;
        std::string key = to_lower(trim(line.substr(0, colon)));
        std::string val = trim(line.substr(colon + 1));
        req.headers[key] = val;
        if (key == "content-length") {
            try {
                content_length = static_cast<size_t>(std::stoul(val));
            } catch (...) {
                return false;
            }
        }
    }

    if (content_length > MAX_BODY) return false;
    while (body_part.size() < content_length) {
#ifdef _WIN32
        int n = ::recv(fd, chunk, static_cast<int>(sizeof(chunk)), 0);
#else
        ssize_t n = ::recv(fd, chunk, sizeof(chunk), 0);
#endif
        if (n <= 0) break;
        body_part.append(chunk, static_cast<size_t>(n));
    }
    if (body_part.size() > content_length) body_part.resize(content_length);
    req.body = std::move(body_part);
    return true;
}

void handle_client(socket_t client_fd, RailConnectEngine* engine) {
#ifdef _WIN32
    DWORD timeout_ms = 5000;
    ::setsockopt(client_fd, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&timeout_ms), sizeof(timeout_ms));
    ::setsockopt(client_fd, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&timeout_ms), sizeof(timeout_ms));
#else
    timeval tv{};
    tv.tv_sec = 5;
    tv.tv_usec = 0;
    ::setsockopt(client_fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
    ::setsockopt(client_fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));
#endif

    HttpRequest req;
    if (!read_http_request(client_fd, req)) {
        close_sock(client_fd);
        return;
    }

    int status = 200;
    Json payload;
    std::string set_cookie;
    dispatch_request(req, engine, status, payload, set_cookie);
    send_json(client_fd, status, payload, set_cookie);
    close_sock(client_fd);
}
#endif

} // namespace

void load_dotenv_file(const std::string& env_path) {
    std::ifstream ifs(env_path);
    if (!ifs.is_open()) return;
    std::string line;
    while (std::getline(ifs, line)) {
        line = trim(line);
        if (line.empty() || line[0] == '#') continue;
        size_t eq = line.find('=');
        if (eq == std::string::npos || eq == 0) continue;
        std::string key = trim(line.substr(0, eq));
        std::string val = trim(line.substr(eq + 1));
        if (val.size() >= 2 &&
            ((val.front() == '"' && val.back() == '"') ||
             (val.front() == '\'' && val.back() == '\''))) {
            val = val.substr(1, val.size() - 2);
        }
        const char* existing = std::getenv(key.c_str());
        if (existing && existing[0] != '\0') continue;
#ifdef _WIN32
        _putenv_s(key.c_str(), val.c_str());
#else
        setenv(key.c_str(), val.c_str(), 0);
#endif
    }
}

int main(int argc, char* argv[]) {
    std::signal(SIGINT, handle_signal);
    std::signal(SIGTERM, handle_signal);
#ifndef _WIN32
    std::signal(SIGPIPE, SIG_IGN);
#endif

    bool reset_admin_cli = false;
    std::string base_dir = ".";
    for (int i = 1; i < argc; ++i) {
        std::string arg(argv[i]);
        if (arg == "--reset-admin") {
            reset_admin_cli = true;
        } else if (!arg.empty() && arg[0] != '-') {
            base_dir = arg;
        }
    }
    load_dotenv_file(base_dir + "/.env");
    load_dotenv_file(base_dir + "/../.env");

    if (reset_admin_cli) {
        try {
            RailConnectEngine::reset_admin_credentials_from_env();
            return 0;
        } catch (const std::exception& ex) {
            std::cerr << "[admin-reset] ERROR: " << ex.what() << std::endl;
            return 1;
        }
    }

    int port = 5000;
    const char* env_port = std::getenv("CPP_PORT");
    if (!env_port || std::string(env_port).empty()) {
        std::cerr << "[fatal] CPP_PORT environment variable is required." << std::endl;
        return 1;
    }
    int parsed = std::atoi(env_port);
    if (parsed <= 0 || parsed >= 65536) {
        std::cerr << "[fatal] CPP_PORT must be a valid port between 1 and 65535." << std::endl;
        return 1;
    }
    port = parsed;

    try {
        RailConnectEngine engine(base_dir);

#ifdef RAILCONNECT_USE_CROW
        crow::SimpleApp app;

        auto crow_handler = [&engine](const crow::request& creq) {
            HttpRequest req;
            req.method = crow::method_name(creq.method);
            req.path = creq.url;
            while (req.path.size() > 1 && req.path.back() == '/') req.path.pop_back();
            for (const auto& kv : creq.headers) {
                req.headers[to_lower(kv.first)] = kv.second;
            }
            std::string raw_url = creq.raw_url;
            size_t qpos = raw_url.find('?');
            if (qpos != std::string::npos) {
                req.query = parse_query(raw_url.substr(qpos + 1));
            }
            req.body = creq.body;

            int status = 200;
            Json payload;
            std::string set_cookie;
            dispatch_request(req, &engine, status, payload, set_cookie);

            crow::response res{status, payload.dump()};
            res.set_header("Content-Type", "application/json; charset=utf-8");
            res.set_header("X-Content-Type-Options", "nosniff");
            res.set_header("Cache-Control", "no-store");
            if (!set_cookie.empty()) {
                res.set_header("Set-Cookie", set_cookie);
            }
            return res;
        };

        CROW_ROUTE(app, "/api/<path>")
            .methods(crow::HTTPMethod::GET, crow::HTTPMethod::POST,
                     crow::HTTPMethod::PUT, crow::HTTPMethod::DELETE,
                     crow::HTTPMethod::OPTIONS)(
                [&crow_handler](const crow::request& req, const std::string&) {
                    return crow_handler(req);
                });

        std::cout << "RailConnect C++17 Crow backend running on http://127.0.0.1:" << port << std::endl;
        app.bindaddr("127.0.0.1").port(static_cast<uint16_t>(port)).multithreaded().run();
        return 0;
#else
#ifdef _WIN32
        WSADATA wsa{};
        if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) {
            std::cerr << "WSAStartup failed\n";
            return 1;
        }
#endif
        g_server_fd = ::socket(AF_INET, SOCK_STREAM, 0);
        if (g_server_fd == INVALID_SOCK) {
            std::cerr << "Failed to create socket\n";
#ifdef _WIN32
            WSACleanup();
#endif
            return 1;
        }

        int opt = 1;
#ifdef _WIN32
        ::setsockopt(g_server_fd, SOL_SOCKET, SO_REUSEADDR, reinterpret_cast<const char*>(&opt), sizeof(opt));
#else
        ::setsockopt(g_server_fd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));
#endif

        sockaddr_in addr{};
        addr.sin_family = AF_INET;
        addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
        addr.sin_port = htons(static_cast<uint16_t>(port));

        if (::bind(g_server_fd, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) < 0) {
            std::cerr << "Failed to bind 127.0.0.1:" << port << "\n";
            close_sock(g_server_fd);
#ifdef _WIN32
            WSACleanup();
#endif
            return 1;
        }

        if (::listen(g_server_fd, 64) < 0) {
            std::cerr << "Failed to listen on port " << port << "\n";
            close_sock(g_server_fd);
#ifdef _WIN32
            WSACleanup();
#endif
            return 1;
        }

        std::cout << "RailConnect C++17 backend running on http://127.0.0.1:" << port << std::endl;

        while (g_running) {
            sockaddr_in cli{};
            socklen_t cli_len = sizeof(cli);
            socket_t cli_fd = ::accept(g_server_fd, reinterpret_cast<sockaddr*>(&cli), &cli_len);
            if (cli_fd == INVALID_SOCK) {
                if (!g_running) break;
                continue;
            }
            std::thread(handle_client, cli_fd, &engine).detach();
        }

        if (g_server_fd != INVALID_SOCK) close_sock(g_server_fd);
#ifdef _WIN32
        WSACleanup();
#endif
        return 0;
#endif
    } catch (const std::exception& ex) {
        std::cerr << "[fatal] RailConnect backend failed to start: " << ex.what() << std::endl;
        return 1;
    }
}
