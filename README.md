# AERO-SWARM

AERO-SWARM is a local web application for simulating and comparing UAV swarms. It combines a FastAPI backend, a Python simulation engine, and a browser-based Three.js interface for live simulation, benchmarks, analytics, and optimization.

> **Research software only:** this is a simplified software simulation. It does not control real aircraft and is not flight-control, operational-safety, or certification software.

## Features

- Compare baseline and tuned swarm configurations in a live dual-arena view.
- Stream simulation updates over WebSockets and access the backend through REST APIs.
- Run batch benchmarks and inspect experiment and analytics results.
- Explore grid-search, Bayesian-style, and ablation optimization endpoints.

## Requirements

- Python 3.10 or newer
- A modern browser with WebGL enabled
- Internet access for the Three.js library loaded by the web interface

The frontend is served as static HTML; Node.js and npm are not required.

## Run locally

### Windows PowerShell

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

Open [http://localhost:8000](http://localhost:8000) or [http://localhost:8000/dual-arena](http://localhost:8000/dual-arena). Set the `PORT` environment variable before starting `main.py` to use a different port.

## API and tests

- Interactive API documentation: `http://localhost:8000/docs`
- Health check: `http://localhost:8000/api/health`
- Live simulation WebSocket: `/ws/simulation`
- Batch benchmark: `POST /api/benchmark/batch`

Run the Python tests from the project root:

```bash
python -m unittest discover -s tests -p "test_*.py" -v
```

## Project layout

| Path | Purpose |
| --- | --- |
| `main.py` | FastAPI application entry point and static UI routes |
| `web/` | Browser interface |
| `uav_platform/` | Simulation engine, API routes, metrics, and optimization |
| `data/` | Experiment records and stored benchmark/calibration artifacts |
| `scripts/` | Standalone Monte Carlo campaign runner |
| `tests/` | Python unit tests |
| `requirements.txt` | Python dependencies |

The local file `data/euroc_mav_telemetry.csv` is excluded from Git until its provenance and redistribution license are verified. Other checked-in data files are stored project artifacts; they are not all inputs to the live simulation.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE).
