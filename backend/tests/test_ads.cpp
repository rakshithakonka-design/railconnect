#include <cassert>
#include <iostream>
#include <string>
#include <vector>

#include "../structures/hash_map.hpp"
#include "../structures/linked_list.hpp"
#include "../structures/priority_queue.hpp"
#include "../structures/queue.hpp"
#include "../structures/rail_rescue_graph.hpp"
#include "../validation.hpp"

using namespace rc;
using namespace rc::structures;

static int g_passed = 0;

static void check(bool cond, const std::string& label) {
    if (!cond) {
        std::cerr << "[FAIL] " << label << std::endl;
        std::exit(1);
    }
    ++g_passed;
    std::cout << "[PASS] " << label << std::endl;
}

static void test_route_linked_list() {
    RouteLinkedList route;
    check(route.empty() && route.size() == 0, "RouteLinkedList starts empty");
    check(route.head_station() == nullptr && route.tail_station() == nullptr, "Empty route head/tail null");
    check(!route.delete_by_id("ST-NONE"), "Deleting from empty RouteLinkedList returns false");
    check(route.search("HYB") == nullptr, "Searching empty RouteLinkedList returns null");

    route.insert_tail({"ST-BZA", "Vijayawada", "BZA", "12:10", "12:25", 348});
    route.insert_head({"ST-HYB", "Hyderabad", "HYB", "--:--", "05:05", 0});
    route.insert_at({"ST-WL", "Warangal", "WL", "06:50", "06:52", 142}, 1);
    route.insert_tail({"ST-VSKP", "Visakhapatnam", "VSKP", "13:35", "--:--", 699});

    check(route.size() == 4, "RouteLinkedList size after 4 inserts");
    check(route.head_station()->station_code == "HYB", "HEAD is Hyderabad");
    check(route.tail_station()->station_code == "VSKP", "TAIL is Visakhapatnam");
    check(route.total_distance_km() == 699, "Total distance computed accurately");

    std::string verr;
    check(route.validate_route(verr), "Route validation passes on ordered unique route");
    check(route.has_duplicate("ST-HYB", "HYB", "Hyderabad"), "Duplicate station detection works");

    int64_t sidx = -1, eidx = -1;
    StationStop ss, es;
    check(route.validate_segment("Hyderabad", "Warangal", sidx, eidx, ss, es, verr) && sidx == 0 && eidx == 1,
          "Segment validation HYB->WL valid");
    check(!route.validate_segment("Visakhapatnam", "Hyderabad", sidx, eidx, ss, es, verr),
          "Reverse segment VSKP->HYB rejected");

    std::vector<int64_t> visited;
    int64_t found = -1;
    const auto* hit = route.search("WL", &visited, &found);
    check(hit != nullptr && found == 1 && visited.size() == 2, "RouteLinkedList linear search trace accurate");

    StationStop upd;
    upd.arrival_time = "06:55";
    upd.departure_time = "06:58";
    upd.distance_km = 145;
    check(route.update_station("ST-WL", upd), "RouteLinkedList update_station succeeds");
    check(route.search("WL")->distance_km == 145, "Updated distance persisted in node");

    StationStop rem;
    check(route.delete_by_id("ST-HYB", &rem) && rem.station_code == "HYB", "Delete HEAD node succeeds");
    check(route.head_station()->station_code == "WL", "HEAD advances cleanly after delete");
    check(route.delete_by_id("ST-VSKP", &rem) && route.tail_station()->station_code == "BZA",
          "Delete TAIL node updates tail_ pointer");
}

static void test_confirmed_passenger_list() {
    LinkedList ll;
    check(ll.empty(), "Confirmed LinkedList starts empty");
    check(!ll.remove_by_pnr("PNR000"), "Remove on empty LinkedList returns false");

    ll.insert({1, "PNR001", "Aarav", 28, 1, 0, 1, "2026-12-30", "3A", "HYB", "VSKP", 0, 3, "Lower", "Confirmed", ""});
    ll.insert({2, "PNR002", "Priya", 26, 2, 0, 1, "2026-12-30", "3A", "HYB", "VSKP", 0, 3, "Middle", "Confirmed", ""});
    ll.insert_head({3, "PNR000", "Vikram", 40, 3, 0, 1, "2026-12-30", "3A", "HYB", "VSKP", 0, 3, "Upper", "Confirmed", ""});

    check(ll.size() == 3 && ll.head_pnr() == "PNR000" && ll.tail_pnr() == "PNR002", "Confirmed LinkedList head/tail");
    check(ll.search("PNR001") != nullptr, "Confirmed LinkedList PNR search hit");
    check(ll.remove_by_pnr("PNR001") && ll.size() == 2 && ll.search("PNR001") == nullptr, "Delete middle PNR");
    check(ll.remove_by_pnr("PNR002") && ll.tail_pnr() == "PNR000", "Delete tail PNR updates tail_");
    check(ll.remove_by_pnr("PNR000") && ll.empty() && ll.head_pnr().empty() && ll.tail_pnr().empty(), "List empty after last delete");
}

static void test_fifo_queue_o1_dequeue() {
    CustomQueue q("WL");
    PassengerRecord out;
    check(q.is_empty() && !q.dequeue(out) && q.peek() == nullptr, "Empty queue dequeue/peek safe");

    int64_t p1 = q.enqueue({1, "WL101", "A", 20, 0, 0, 1, "2026-12-30", "3A", "", "", 0, 1, "", "Waiting", ""});
    int64_t p2 = q.enqueue({2, "WL102", "B", 21, 0, 0, 1, "2026-12-30", "3A", "", "", 0, 1, "", "Waiting", ""});
    int64_t p3 = q.enqueue({3, "WL103", "C", 22, 0, 0, 1, "2026-12-30", "3A", "", "", 0, 1, "", "Waiting", ""});
    int64_t p4 = q.enqueue({4, "WL104", "D", 23, 0, 0, 1, "2026-12-30", "3A", "", "", 0, 1, "", "Waiting", ""});
    check(p1 == 1 && p2 == 2 && p3 == 3 && p4 == 4, "Sequential enqueue positions 1..4");

    // True O(1) dequeue (no renumber traversal) must dynamically shift positions!
    check(q.dequeue(out) && out.pnr == "WL101" && out.waiting_number == 1, "Dequeue front returns WL101 at pos 1");
    check(q.position_of_pnr("WL102") == 1 && q.position_of_pnr("WL103") == 2 && q.position_of_pnr("WL104") == 3,
          "Dynamic O(1) positions stay exact after dequeue without renumber()");

    // Middle removal compacts cleanly
    PassengerRecord rem;
    check(q.remove_by_pnr("WL103", &rem) && rem.pnr == "WL103", "Middle cancel WL103 succeeds");
    check(q.position_of_pnr("WL102") == 1 && q.position_of_pnr("WL104") == 2, "Positions stay exact after middle removal");

    int64_t p5 = q.enqueue({5, "WL105", "E", 24, 0, 0, 1, "2026-12-30", "3A", "", "", 0, 1, "", "Waiting", ""});
    check(p5 == 3, "Enqueue after middle cancel gets WL3");
    check(q.dequeue(out) && out.pnr == "WL102" && q.peek()->pnr == "WL104" && q.peek()->waiting_number == 1,
          "Subsequent O(1) dequeue & peek remain strictly FIFO");

    CustomQueue cutoff_q("WL");
    cutoff_q.enqueue({6, "WL_EXPIRED", "Expired", 23, 0, 0, 1, "2026-12-30", "3A", "", "", 0, 1, "", "Waiting", ""});
    cutoff_q.enqueue({7, "WL_ELIGIBLE", "Eligible", 24, 0, 0, 1, "2026-12-30", "3A", "", "", 0, 1, "", "Waiting", ""});
    PassengerRecord eligible;
    check(cutoff_q.dequeue_first_matching(
              [](const PassengerRecord& passenger) { return passenger.passenger_age == 24; }, eligible) &&
              eligible.pnr == "WL_ELIGIBLE",
          "Cutoff-aware dequeue skips an ineligible front passenger without breaking FIFO");
    check(cutoff_q.size() == 1 && cutoff_q.peek()->pnr == "WL_EXPIRED" &&
              cutoff_q.position_of_pnr("WL_EXPIRED") == 1,
          "Skipped cutoff passenger remains queued with a valid position");
    check(!cutoff_q.dequeue_first_matching(
              [](const PassengerRecord&) { return false; }, eligible) && cutoff_q.size() == 1,
          "No eligible passenger leaves the FIFO queue unchanged");

    // RAC label prefix test
    CustomQueue rac("RAC");
    rac.enqueue({10, "RAC01", "R1", 30, 0, 0, 1, "2026-12-30", "3A", "", "", 0, 1, "", "RAC", ""});
    auto rjson = rac.traverse_json();
    check(rjson.as_array()[0].get("wl_label").as_string() == "RAC1", "RAC queue formats labels as RAC1");
}

static void test_max_heap_priority_queue() {
    PriorityQueue pq;
    PriorityItem out;
    check(pq.empty() && !pq.extract_max(out), "Empty Max-Heap extract_max returns false");

    std::vector<HeapSwapStep> trace;
    pq.insert({1, 0, 1, 1, "2026-12-30", "NormalA", 1, "Regular", "", "Pending"}, &trace);
    pq.insert({2, 0, 2, 1, "2026-12-30", "MediumA", 2, "Exam", "", "Pending"}, &trace);
    pq.insert({3, 0, 3, 1, "2026-12-30", "HighFirst", 3, "Medical", "", "Pending"}, &trace);
    pq.insert({4, 0, 4, 1, "2026-12-30", "HighSecond", 3, "Emergency", "", "Pending"}, &trace);
    pq.insert({5, 0, 5, 1, "2026-12-30", "MediumB", 2, "Senior", "", "Pending"}, &trace);

    check(pq.size() == 5 && pq.verify_heap_integrity(), "Max-Heap integrity holds after 5 inserts");
    check(!trace.empty(), "Heapify-up swap trace recorded");

    check(pq.extract_max(out) && out.passenger_name == "HighFirst", "Extract #1 returns earliest High (FIFO tie-break)");
    check(pq.verify_heap_integrity(), "Heap integrity holds after extract #1");
    check(pq.extract_max(out) && out.passenger_name == "HighSecond", "Extract #2 returns second High");
    check(pq.remove_by_id(2) && pq.size() == 2 && pq.verify_heap_integrity(), "remove_by_id preserves heap integrity");
    check(pq.extract_max(out) && out.passenger_name == "MediumB", "Extract #3 returns remaining Medium");
    check(pq.extract_max(out) && out.passenger_name == "NormalA" && pq.empty(), "Extract #4 returns Normal and empties heap");
}

static void test_pnr_hash_map() {
    PnrHashMap hm(7); // Intentionally tiny bucket count to force collisions & rehashing
    check(hm.empty() && !hm.contains("PNR123"), "HashMap starts empty");

    HashLookupTrace tr;
    for (int i = 0; i < 40; ++i) {
        std::string pnr = "PNR" + std::to_string(10000 + i * 7);
        hm.insert_or_update({pnr, pnr, i + 1, 1, 1, "Pax " + std::to_string(i), "Confirmed", "3A", "2026-12-30", i + 1, 0, "HYB", "VSKP"}, &tr);
    }
    check(hm.size() == 40, "HashMap stored all 40 PNRs");
    check(hm.rehash_count() >= 1, "HashMap automatically rehashed to maintain low load factor");
    check(hm.load_factor() <= 0.76, "HashMap load factor kept bounded <= 0.75");

    // Case-insensitive lookup trace
    const auto* f = hm.find("pnr10014", &tr);
    check(f != nullptr && tr.found && tr.probes >= 1, "HashMap case-insensitive O(1) avg search hit");

    // Update existing entry
    bool inserted = hm.insert_or_update({"PNR10014", "PNR10014", 3, 1, 1, "Updated Name", "Cancelled", "3A", "2026-12-30", 0, 0, "HYB", "VSKP"});
    check(!inserted && hm.find("PNR10014")->status == "Cancelled" && hm.size() == 40, "HashMap update does not duplicate size");

    check(hm.remove("PNR10014") && !hm.contains("PNR10014") && hm.size() == 39, "HashMap deletion works cleanly");
    check(!hm.remove("PNR_MISSING"), "Deleting absent key returns false");
}

static void test_validation_and_segments() {
    check(validate_and_normalize_class("3a") == "3A", "Class normalization accepts lowercase 3a");
    check(validate_and_normalize_class("XYZ").empty(), "Strict class validation rejects XYZ");
    check(validate_and_normalize_class("EC").empty(), "Strict class validation rejects unsupported EC");

    // Adjacent non-overlapping segments [0,1) and [1,2)
    check(!segments_overlap(0, 1, 1, 2), "Adjacent segments HYB->WL and WL->BZA do NOT overlap");
    // Overlapping [0,2) and [1,3)
    check(segments_overlap(0, 2, 1, 3), "Overlapping segments HYB->BZA and WL->VSKP DO overlap");
    // Contained [0,3) and [1,2)
    check(segments_overlap(0, 3, 1, 2), "Contained segment overlaps full journey");

    int64_t half_fare = calculate_segment_fare(1600, 350, 700);
    check(half_fare == 800, "Segment fare scales proportionally with distance");
    int64_t tiny_fare = calculate_segment_fare(1600, 50, 1000);
    check(tiny_fare == 400, "Segment fare respects 25% minimum floor");
}

static void test_rail_rescue_graph_dijkstra() {
    StationGraph g;
    size_t a = g.ensure_vertex("StationA", "STA");
    size_t h = g.ensure_vertex("HubStation", "HUB");
    size_t b = g.ensure_vertex("StationB", "STB");
    size_t iso = g.ensure_vertex("Isolated", "ISO");

    // Leg 1: STA 06:00 -> HUB 08:00 (120m, ₹400, 3 seats)
    GraphEdge e1;
    e1.from_idx = a; e1.to_idx = h;
    e1.from_station = "StationA"; e1.to_station = "HubStation";
    e1.from_code = "STA"; e1.to_code = "HUB";
    e1.train_id = 101; e1.train_number = "10101"; e1.train_name = "Link One";
    e1.departure_time = "06:00"; e1.arrival_time = "08:00";
    e1.dep_minutes = 360; e1.arr_minutes = 480; e1.duration_minutes = 120;
    e1.distance_km = 120; e1.fare = 400; e1.available_seats = 3;
    g.add_edge(e1);

    // Leg 2 (valid transfer 09:00 = 60m layover >= 30m): HUB 09:00 -> STB 11:00
    GraphEdge e2;
    e2.from_idx = h; e2.to_idx = b;
    e2.from_station = "HubStation"; e2.to_station = "StationB";
    e2.from_code = "HUB"; e2.to_code = "STB";
    e2.train_id = 102; e2.train_number = "10202"; e2.train_name = "Link Two";
    e2.departure_time = "09:00"; e2.arrival_time = "11:00";
    e2.dep_minutes = 540; e2.arr_minutes = 660; e2.duration_minutes = 120;
    e2.distance_km = 150; e2.fare = 500; e2.available_seats = 2;
    g.add_edge(e2);

    // Leg 3 (tight invalid transfer 08:10 = 10m layover < 30m — wraps +1440 next day > 720m max wait)
    GraphEdge e3 = e2;
    e3.train_id = 103; e3.train_number = "10303"; e3.train_name = "TooTight";
    e3.departure_time = "08:10"; e3.arrival_time = "10:00";
    e3.dep_minutes = 490; e3.arr_minutes = 600; e3.duration_minutes = 110;
    e3.fare = 200;
    g.add_edge(e3);

    auto res = g.find_alternatives("StationA", "StationB", "2026-12-30", 1, 30, 720, 2, "balanced", 5, false);
    check(res.alternatives.size() == 1, "Dijkstra returns 1 valid transfer and skips too-tight transfer");
    check(res.alternatives[0].transfers == 1 && res.alternatives[0].total_fare == 900,
          "Connecting route has 1 transfer and exact combined fare 900");
    check(res.alternatives[0].layovers_min[0] == 60, "Transfer layover computed as 60 minutes");
    check(res.min_heap_pops >= 2 && res.relaxations >= 2, "CustomMinHeap recorded real pops and relaxations");

    auto no_route = g.find_alternatives("StationA", "Isolated", "2026-12-30", 1, 30, 720, 2, "balanced", 5, false);
    check(no_route.alternatives.empty(), "Disconnected station returns empty alternatives cleanly");
    (void)iso;

    // Direct CustomMinHeap ordering check
    CustomMinHeap<int, std::less<int>> mh;
    mh.push(42); mh.push(7); mh.push(19); mh.push(3); mh.push(25);
    int v = 0;
    check(mh.pop(v) && v == 3, "CustomMinHeap pop #1 returns 3");
    check(mh.pop(v) && v == 7, "CustomMinHeap pop #2 returns 7");
    check(mh.pop(v) && v == 19, "CustomMinHeap pop #3 returns 19");
}

int main() {
    test_route_linked_list();
    test_confirmed_passenger_list();
    test_fifo_queue_o1_dequeue();
    test_max_heap_priority_queue();
    test_pnr_hash_map();
    test_validation_and_segments();
    test_rail_rescue_graph_dijkstra();
    std::cout << "\nALL " << g_passed << " C++17 ADS UNIT ASSERTIONS PASSED!" << std::endl;
    return 0;
}
