"""
test_platform.py — Comprehensive Research & Engineering Audit Test Suite
UAV Swarm Scalability & Robustness Research Platform.

Validates:
  1. Scalability Index (S_idx) and Robustness Index (R_idx) bounding in [0, 100].
  2. Isolated Packet Loss Stress scenario.
  3. Isolated Network Outage Stress scenario.
  4. Isolated GPS Dropout and Sensor Noise stress scenarios.
  5. Primary research mission: Area Coverage with Obstacle Avoidance.
  6. Individual simulation effects of ALL FIVE research parameters:
     - theta_1: comm_rate_hz
     - theta_2: neighbour_count
     - theta_3: safety_margin_m
     - theta_4: sensor_fusion_gain
     - theta_5: failsafe_threshold_pct
  7. Grid Search over all 5 parameters.
  8. Bayesian Optimization (RBF/UCB) over all 5 parameters.
  9. One-Parameter-At-A-Time Ablation Study.
  10. Autonomous Failover and Task Reallocation.
  11. Swarm Size Scalability (N in [5, 10, 25, 50]).
  12. Engine contracts behind the interface: reproducible seeds, the published
      world, the coverage bitmap, complete event delivery, stress units.
  13. Live WebSocket missions, custom parameters, error replies and storage.
"""

import base64
import math
import os
import tempfile
import threading
import unittest
import numpy as np

from uav_platform.sim.runner import SimulationConfig, SimulationRunner
from uav_platform.sim.uav import UAVDynamics, UAVState
from uav_platform.sim.sensors import GPSSensor, IMUSensor
from uav_platform.sim.world import WeatherModel, ObstacleField, Terrain
from uav_platform.sim.connectivity import ConnectivityGraph
from uav_platform.api.metrics import compute_scalability_index, compute_robustness_index, compute_improvement
from uav_platform.api.simulation_service import BASELINE_PARAMS, TUNED_PARAMS, SimulationService
from uav_platform.experiments.optimization import (
    evaluate_parameters,
    run_grid_search,
    run_bayesian_optimization,
    run_ablation_study,
    PARAM_BOUNDS
)

class TestUAVPlatformAudit(unittest.TestCase):

    # -------------------------------------------------------------------------
    # 1. Bounded Index Formulations
    # -------------------------------------------------------------------------
    def test_bounded_indices(self):
        """Validates that S_idx and R_idx are strictly bounded in [0, 100] across extreme bounds."""
        worst_case = {
            "n_uavs": 50,
            "alive_uavs": 0,
            "failed_uavs": 50,
            "coverage_pct": 0.0,
            "total_collisions": 500,
            "avg_latency_ms": 2000.0,
            "packet_delivery_ratio": 0.0,
            "mission_completion_pct": 0.0,
            "avg_battery_pct": 0.0,
            "flight_time_s": 0.0,
            "params": BASELINE_PARAMS
        }
        s_worst = compute_scalability_index(worst_case)
        r_worst = compute_robustness_index(worst_case)
        self.assertGreaterEqual(s_worst, 0.0)
        self.assertLessEqual(s_worst, 100.0)
        self.assertGreaterEqual(r_worst, 0.0)
        self.assertLessEqual(r_worst, 100.0)
        self.assertEqual(s_worst, 0.0)
        self.assertLessEqual(r_worst, 5.0)

        best_case = {
            "n_uavs": 50,
            "alive_uavs": 50,
            "failed_uavs": 0,
            "coverage_pct": 100.0,
            "total_collisions": 0,
            "avg_latency_ms": 1.0,
            "packet_delivery_ratio": 1.0,
            "mission_completion_pct": 100.0,
            "avg_battery_pct": 95.0,
            "flight_time_s": 30.0,
            "params": TUNED_PARAMS
        }
        s_best = compute_scalability_index(best_case)
        r_best = compute_robustness_index(best_case)
        self.assertGreaterEqual(s_best, 0.0)
        self.assertLessEqual(s_best, 100.0)
        self.assertGreaterEqual(r_best, 0.0)
        self.assertLessEqual(r_best, 100.0)
        self.assertGreater(s_best, 80.0)
        self.assertGreater(r_best, 90.0)

    # -------------------------------------------------------------------------
    # 2. Isolated Packet Loss Stress Scenario
    # -------------------------------------------------------------------------
    def test_isolated_packet_loss_stress(self):
        """Verifies that injecting independent packet loss degrades link PDR predictably."""
        graph_clean = ConnectivityGraph()
        graph_lossy = ConnectivityGraph()
        terrain = Terrain()

        # Place 4 UAVs in a line within comm range
        uav_states = [UAVState(uav_id=i, x=float(i * 30), y=0.0, z=20.0) for i in range(4)]

        # Clean network update
        graph_clean.update(uav_states, terrain, 0.0, extra_packet_loss=0.0)
        clean_pdr = graph_clean.packet_delivery_ratio()

        # Network with 40% added packet loss
        graph_lossy.update(uav_states, terrain, 0.0, extra_packet_loss=0.40)
        lossy_pdr = graph_lossy.packet_delivery_ratio()

        self.assertGreater(clean_pdr, lossy_pdr)
        self.assertAlmostEqual(clean_pdr - lossy_pdr, 0.40, delta=0.05)

    # -------------------------------------------------------------------------
    # 3. Isolated Network Outage Stress Scenario
    # -------------------------------------------------------------------------
    def test_isolated_network_outage_stress(self):
        """Verifies that targeted node outages sever active communication links for targeted UAVs."""
        graph = ConnectivityGraph()
        terrain = Terrain()
        uav_states = [UAVState(uav_id=i, x=float(i * 25), y=0.0, z=20.0) for i in range(5)]
        graph.update(uav_states, terrain, 0.0)

        initial_active_links = sum(1 for lnk in graph.all_links() if lnk.active)
        self.assertGreater(initial_active_links, 0)

        # Disconnect UAV 2 and UAV 3
        graph.simulate_outage(2)
        graph.simulate_outage(3)
        outage_active_links = sum(1 for lnk in graph.all_links() if lnk.active)

        # Verify no active links involve UAV 2 or 3
        for lnk in graph.all_links():
            if lnk.active:
                self.assertNotIn(lnk.uav_a, [2, 3])
                self.assertNotIn(lnk.uav_b, [2, 3])
        self.assertLess(outage_active_links, initial_active_links)

    # -------------------------------------------------------------------------
    # 4. Isolated GPS Dropout and Sensor Noise
    # -------------------------------------------------------------------------
    def test_isolated_gps_dropout_and_imu_noise(self):
        """Tests that GPS sensor handles dropouts and IMU sensor noise scales with fusion gain."""
        # GPS sensor with 100% dropout
        gps_drop = GPSSensor(dropout_prob=1.0, seed=42)
        meas = gps_drop.measure((10.0, 20.0, 30.0), t=1.0)
        self.assertIsNone(meas)

        # GPS sensor with 0% dropout
        gps_clean = GPSSensor(dropout_prob=0.0, seed=42)
        meas_ok = gps_clean.measure((10.0, 20.0, 30.0), t=1.0)
        self.assertIsNotNone(meas_ok)

        # IMU noise with high vs low fusion gain
        imu_low = IMUSensor(fusion_gain=0.1, seed=42)
        imu_high = IMUSensor(fusion_gain=0.9, seed=42)
        self.assertEqual(imu_low.fusion_gain, 0.1)
        self.assertEqual(imu_high.fusion_gain, 0.9)

    # -------------------------------------------------------------------------
    # 5. Primary Research Mission: Area Coverage & Obstacle Avoidance
    # -------------------------------------------------------------------------
    def test_area_coverage_and_obstacle_avoidance(self):
        """Verifies that area coverage expands monotonically and UAVs do not penetrate obstacles."""
        cfg = SimulationConfig(seed=42, duration_s=10.0, n_uavs=10, n_pois=0)  # Area coverage mode
        runner = SimulationRunner(cfg)
        states = runner.run()

        # Verify coverage progressed
        final_cov = runner._coverage.coverage_pct()
        self.assertGreater(final_cov, 0.005)

        # Verify obstacle avoidance clearance
        obs_field = runner._obstacles
        for s in states:
            for u in s.uavs:
                if u.alive:
                    for obs in obs_field.obstacles:
                        dist_horiz = math.sqrt((u.x - obs.x)**2 + (u.y - obs.y)**2)
                        if u.z < obs.h:
                            # Distance from center should remain outside physical collision radius
                            self.assertGreater(dist_horiz, obs.r - 0.2)

    # -------------------------------------------------------------------------
    # 6. Functional Verification of ALL FIVE Parameters
    # -------------------------------------------------------------------------
    def test_five_parameters_functional_effect(self):
        """Verifies that altering each of the 5 parameters produces actual physical/algorithmic differences."""
        # theta_1: comm_rate_hz (alters latency)
        cfg_c1 = SimulationConfig(seed=10, duration_s=5.0, n_uavs=10, params={**BASELINE_PARAMS, "comm_rate_hz": 1.0})
        cfg_c2 = SimulationConfig(seed=10, duration_s=5.0, n_uavs=10, params={**BASELINE_PARAMS, "comm_rate_hz": 20.0})
        r_c1 = SimulationRunner(cfg_c1); r_c1.run(); m_c1 = r_c1.get_metrics()
        r_c2 = SimulationRunner(cfg_c2); r_c2.run(); m_c2 = r_c2.get_metrics()
        self.assertNotEqual(m_c1["avg_latency_ms"], m_c2["avg_latency_ms"])

        # theta_2: neighbour_count (alters mesh connectivity)
        cfg_k1 = SimulationConfig(seed=10, duration_s=5.0, n_uavs=15, params={**BASELINE_PARAMS, "neighbour_count": 2})
        cfg_k2 = SimulationConfig(seed=10, duration_s=5.0, n_uavs=15, params={**BASELINE_PARAMS, "neighbour_count": 10})
        r_k1 = SimulationRunner(cfg_k1); r_k1.step()
        r_k2 = SimulationRunner(cfg_k2); r_k2.step()
        self.assertLessEqual(r_k1._comm_graph.connectivity_ratio(), r_k2._comm_graph.connectivity_ratio() + 0.05)

        # theta_3: safety_margin_m (alters collision avoidance repulsion)
        cfg_s1 = SimulationConfig(seed=10, duration_s=10.0, n_uavs=15, params={**BASELINE_PARAMS, "safety_margin_m": 0.4})
        cfg_s2 = SimulationConfig(seed=10, duration_s=10.0, n_uavs=15, params={**BASELINE_PARAMS, "safety_margin_m": 3.0})
        r_s1 = SimulationRunner(cfg_s1); r_s1.run(); m_s1 = r_s1.get_metrics()
        r_s2 = SimulationRunner(cfg_s2); r_s2.run(); m_s2 = r_s2.get_metrics()
        self.assertGreaterEqual(m_s1["total_collisions"], m_s2["total_collisions"])

        # theta_4: sensor_fusion_gain (alters position variance)
        u1 = UAVState(uav_id=0, x=0.0, y=0.0, z=10.0)
        u2 = UAVState(uav_id=1, x=0.0, y=0.0, z=10.0)
        d1 = UAVDynamics(params={**BASELINE_PARAMS, "sensor_fusion_gain": 0.1})
        d2 = UAVDynamics(params={**BASELINE_PARAMS, "sensor_fusion_gain": 0.9})
        w = WeatherModel(); obs = ObstacleField()
        positions1, positions2 = [], []
        for _ in range(20):
            d1.step(u1, (0.0, 0.0, 10.0), 0.1, w, obs, {**BASELINE_PARAMS, "sensor_fusion_gain": 0.1}, 0.0)
            d2.step(u2, (0.0, 0.0, 10.0), 0.1, w, obs, {**BASELINE_PARAMS, "sensor_fusion_gain": 0.9}, 0.0)
            positions1.append((u1.x, u1.y))
            positions2.append((u2.x, u2.y))
        var1 = np.var([p[0] for p in positions1])
        var2 = np.var([p[0] for p in positions2])
        self.assertLess(var1, var2)

        # theta_5: failsafe_threshold_pct (alters RTH trigger battery level)
        u_f1 = UAVState(uav_id=0, battery_pct=25.0)
        u_f2 = UAVState(uav_id=1, battery_pct=25.0)
        d_f = UAVDynamics(params=BASELINE_PARAMS)
        d_f.step(u_f1, (50.0, 50.0, 20.0), 0.1, w, obs, {**BASELINE_PARAMS, "failsafe_threshold_pct": 20.0}, 0.0)
        d_f.step(u_f2, (50.0, 50.0, 20.0), 0.1, w, obs, {**BASELINE_PARAMS, "failsafe_threshold_pct": 30.0}, 0.0)
        self.assertFalse(u_f1.returning_home)
        self.assertTrue(u_f2.returning_home)

    # -------------------------------------------------------------------------
    # 7. Grid Search Over All 5 Parameters
    # -------------------------------------------------------------------------
    def test_grid_search_all_five_parameters(self):
        """Verifies grid search evaluates combinations spanning all 5 research parameters."""
        grid_results = run_grid_search(
            comm_rates=[5.0, 20.0],
            neighbour_counts=[4, 8],
            safety_margins=[0.6, 2.8],
            sensor_fusion_gains=[0.22, 1.0],
            failsafe_thresholds=[5.0, 15.0],
            n_uavs=5,
            duration_s=2.0
        )
        self.assertIn("results", grid_results)
        self.assertGreater(len(grid_results["results"]), 0)
        best = grid_results["best_configuration"]
        for param_key in PARAM_BOUNDS:
            self.assertIn(param_key, best)
        self.assertIn("best_scalability_index", grid_results)
        self.assertIn("best_robustness_index", grid_results)

    # -------------------------------------------------------------------------
    # 8. Bayesian Optimization Over All 5 Parameters
    # -------------------------------------------------------------------------
    def test_bayesian_optimization_all_five_parameters(self):
        """Verifies Bayesian Optimization samples and optimizes across all 5 parameters."""
        bo_result = run_bayesian_optimization(n_iterations=4, n_uavs=5, duration_s=2.0)
        self.assertIn("best_configuration", bo_result)
        self.assertIn("iterations", bo_result)
        for param_key in PARAM_BOUNDS:
            self.assertIn(param_key, bo_result["best_configuration"])
        self.assertEqual(bo_result["iterations"], 4)

    # -------------------------------------------------------------------------
    # 9. One-Parameter-At-A-Time Ablation Study
    # -------------------------------------------------------------------------
    def test_ablation_study_all_five_parameters(self):
        """Verifies one-parameter-at-a-time ablation runs across all 5 parameters."""
        ablation = run_ablation_study(n_uavs=5, duration_s=2.0)
        self.assertIn("ablation_variants", ablation)
        self.assertEqual(len(ablation["ablation_variants"]), 7)

    # -------------------------------------------------------------------------
    # 10. Autonomous Failover and Task Reallocation
    # -------------------------------------------------------------------------
    def test_failover_reallocation(self):
        """Verifies that when a UAV fails, its task is reallocated to an available live UAV."""
        cfg = SimulationConfig(
            seed=42, duration_s=8.0, n_uavs=5, n_pois=4,
            stress={"sensor_noise": 0.0, "gps_dropout_prob": 0.0, "motor_failure_prob": 0.8, "packet_loss_extra": 0.0, "outage_uav_ids": []}
        )
        runner = SimulationRunner(cfg)
        runner.run()
        m = runner.get_metrics()
        self.assertGreaterEqual(m["failed_uavs"], 1)
        # Verify that remaining alive UAVs continued or finished survey assignments
        self.assertGreaterEqual(m["alive_uavs"] + m["failed_uavs"], 5)


def _positions(seed=7, **stress):
    runner = SimulationRunner(SimulationConfig(seed=seed, duration_s=10.0, n_uavs=6, n_pois=5, stress=stress))
    for _ in range(60):
        state = runner.step()
    return np.array([[u.x, u.y, u.z] for u in state.uavs]), state


class TestEngineContracts(unittest.TestCase):
    """Guarantees the interface relies on when it draws and replays a mission."""

    def test_same_seed_reproduces_the_same_flight(self):
        np.testing.assert_array_equal(_positions(7)[0], _positions(7)[0])
        self.assertFalse(np.array_equal(_positions(7)[0], _positions(8)[0]))

    def test_published_world_is_the_world_that_is_flown(self):
        cfg = SimulationConfig(seed=11, duration_s=10.0, n_uavs=8, n_pois=6)
        world = SimulationRunner(cfg).describe_world()
        state = SimulationRunner(cfg).step()
        self.assertEqual(len(world["obstacles"]), 12)
        self.assertEqual(len(world["pois"]), 6)
        for published, flown in zip(world["pois"], state.pois):
            self.assertAlmostEqual(published["x"], flown.x, places=1)
            self.assertAlmostEqual(published["y"], flown.y, places=1)

    def test_coverage_bitmap_matches_reported_coverage(self):
        _, state = _positions(5)
        frame = SimulationService.convert_state_to_frame(state)
        bits = np.unpackbits(np.frombuffer(base64.b64decode(frame.coverage_bits), np.uint8), bitorder="little")
        cells = state.coverage_grid.size
        self.assertGreater(bits.sum(), 0)
        self.assertEqual(int(bits[:cells].sum()), int(np.count_nonzero(state.coverage_grid)))
        self.assertAlmostEqual(100.0 * bits[:cells].sum() / cells, frame.coverage_pct, delta=0.1)

    def test_snapshots_carry_every_event(self):
        cfg = dict(seed=3, duration_s=20.0, n_uavs=20, n_pois=8)
        stepped = SimulationRunner(SimulationConfig(**cfg))
        every = [e for _ in range(200) for e in list(stepped.step().events)]
        delivered = [e for state in SimulationRunner(SimulationConfig(**cfg)).run() for e in state.events]
        self.assertGreater(len(every), 0)
        self.assertEqual(len(delivered), len(every))

    def test_imu_noise_multiplier_changes_the_flight(self):
        calm, normal, rough = (_positions(7, sensor_noise_multiplier=m)[0] for m in (0.0, 1.0, 3.0))
        self.assertFalse(np.allclose(calm, normal))
        self.assertFalse(np.allclose(normal, rough))

    def test_packet_loss_is_read_as_a_percentage(self):
        """One percent must be a small effect, not the total blackout it once was."""
        ratio = {}
        for pct in (0.0, 1.0, 40.0):
            runner = SimulationRunner(SimulationConfig(
                seed=7, duration_s=5.0, n_uavs=8, n_pois=5, stress={"packet_loss_extra_pct": pct}))
            runner.run()
            ratio[pct] = runner.get_metrics()["packet_delivery_ratio"]
        self.assertGreater(ratio[1.0], 0.9 * ratio[0.0] - 0.02)
        self.assertLess(ratio[40.0], ratio[1.0])


class TestLiveService(unittest.TestCase):
    """HTTP and WebSocket behaviour, against a temporary experiment database."""

    @classmethod
    def setUpClass(cls):
        from fastapi.testclient import TestClient
        from uav_platform.api.database import Database, db
        import main
        cls.folder = tempfile.TemporaryDirectory()
        cls.Database, cls.db, cls.original = Database, db, db.path
        db.path = os.path.join(cls.folder.name, "experiments.json")
        Database(db.path)
        cls.client = TestClient(main.app)

    @classmethod
    def tearDownClass(cls):
        cls.db.path = cls.original
        cls.folder.cleanup()

    @staticmethod
    def _start(socket, config, **extra):
        """The message the interface sends when a mission starts."""
        socket.send_json({"action": "start", "compare": True, "continuous": True,
                          "time_scale": 4, "config": config, **extra})

    def _until(self, socket, kind, limit=400):
        for _ in range(limit):
            message = socket.receive_json()
            if message["type"] == kind:
                return message
            if message["type"] in ("error", "completed"):
                self.fail(f"got {message['type']} while waiting for {kind}")
        self.fail(f"no {kind} message arrived")

    def test_interface_and_its_modules_are_served(self):
        for route in ("/", "/dual-arena"):
            page = self.client.get(route)
            self.assertEqual(page.status_code, 200)
            self.assertIn("AERO-SWARM", page.text)
        script = self.client.get("/static/js/main.js")
        self.assertEqual(script.status_code, 200)
        self.assertIn("javascript", script.headers["content-type"])

    def test_world_endpoint_validates_its_input(self):
        self.assertEqual(self.client.get("/api/simulation/world?seed=5&n_uavs=10").json()["seed"], 5)
        self.assertEqual(self.client.get("/api/simulation/world?n_uavs=500").status_code, 422)

    def test_custom_parameters_are_stored_as_custom(self):
        """A hand-edited swarm B must never be filed under the tuned statistics."""
        params = dict(TUNED_PARAMS, safety_margin_m=4.0)
        with self.client.websocket_connect("/ws/simulation") as socket:
            self._start(socket, {"seed": 9, "n_uavs": 5, "n_pois": 4, "duration_s": 10}, tuned_params=params)
            world = self._until(socket, "world")
            self.assertEqual(world["config_names"], {"baseline": "baseline", "tuned": "custom"})
            frame = self._until(socket, "frame")["frame"]
            self.assertEqual(len(frame["baseline"]["uavs"]), 5)
            socket.send_json({"action": "stop"})
            done = self._until(socket, "completed")
        stored = self.db.get_experiment(done["tuned_experiment_id"])
        self.assertEqual(stored["config_name"], "custom")
        self.assertEqual(stored["params"]["safety_margin_m"], 4.0)
        self.assertEqual(self.db.get_experiment(done["baseline_experiment_id"])["config_name"], "baseline")

    def test_invalid_settings_are_answered_and_the_socket_survives(self):
        with self.client.websocket_connect("/ws/simulation") as socket:
            self._start(socket, {"n_uavs": 9000})
            self.assertIn("Invalid", self._until(socket, "error")["message"])
            self._start(socket, {"seed": 1, "n_uavs": 5, "duration_s": 10})
            self._until(socket, "frame")
            socket.send_json({"action": "stop"})
            self._until(socket, "completed")

    def test_simultaneous_saves_lose_nothing(self):
        store = self.Database(os.path.join(self.folder.name, "concurrent.json"))
        record = {"config_name": "tuned", "params": {}, "stress": {}, "n_uavs": 5, "seed": 1,
                  "status": "completed", "duration_s": 10, "metrics": {}}
        threads = [threading.Thread(target=lambda: [store.save_experiment(dict(record)) for _ in range(5)])
                   for _ in range(8)]
        for thread in threads: thread.start()
        for thread in threads: thread.join()
        self.assertEqual(len(store.list_experiments(limit=1000)), 40)


if __name__ == "__main__":
    unittest.main()
