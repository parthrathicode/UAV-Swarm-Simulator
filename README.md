# AERO-SWARM

### UAV Swarm Simulation & Research Platform

AERO-SWARM is a browser-based environment for simulating and comparing UAV swarm configurations. A Python simulation engine and FastAPI service power a live Three.js interface, with REST and WebSocket APIs for experiments, benchmarking, and analysis.

> **Research prototype — not flight software.** The simulator uses simplified models and is not designed to control real aircraft, support operational decisions, or demonstrate flight safety.

## What you can do

- Compare baseline and tuned swarm configurations side by side in the dual-arena interface.
- Run interactive simulations and receive live state updates over WebSockets.
- Explore simulation configurations, experiment history, metrics, and analytics.
- Run batch benchmarks and compare swarm performance.
- Evaluate parameter choices with grid search, Bayesian-style search, and ablation analysis.

## Technology

- **Backend:** Python, FastAPI, Pydantic, NumPy, Uvicorn
- **Frontend:** static HTML and JavaScript with Three.js
- **Tests:** Python `unittest`

Node.js and npm are not needed to run the application. The browser loads Three.js from a CDN, so an internet connection is required when opening the interface.

## Quick start

### Windows (PowerShell)

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe main.py
```

### macOS or Linux

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
python main.py
```

Then open [http://localhost:8000](http://localhost:8000). The dual-arena screen is also available at [http://localhost:8000/dual-arena](http://localhost:8000/dual-arena). The app uses port `8000` by default; set the `PORT` environment variable to use another port.

## API

FastAPI's interactive API reference is available at [http://localhost:8000/docs](http://localhost:8000/docs) while the app is running.

| Route | Purpose |
| --- | --- |
| `GET /api/health` | Service health check |
| `POST /api/simulation/run` | Run a simulation |
| `GET /api/simulation/configs/baseline` | Read the baseline configuration |
| `GET /api/simulation/configs/tuned` | Read the tuned configuration |
| `POST /api/benchmark/batch` | Start a batch benchmark |
| `WS /ws/simulation` | Stream and control a live simulation |

## Tests

From the project root, run:

```bash
python -m unittest discover -s tests -p "test_*.py" -v
```

The tests cover simulation behavior, optimization, metrics, and stress scenarios.

## Project structure

```text
main.py                 FastAPI entry point and web routes
web/                    Browser interface
uav_platform/            Simulation engine, APIs, metrics, and optimization
data/                   Experiment records and stored result artifacts
scripts/                Standalone Monte Carlo campaign runner
tests/                  Python unit tests
requirements.txt        Python dependencies
```

Some checked-in JSON and CSV files are historical or reference artifacts, not necessarily inputs to a live run. `data/euroc_mav_telemetry.csv` is intentionally excluded from Git until its provenance and redistribution license are verified.

## License

Released under the [MIT License](LICENSE).
