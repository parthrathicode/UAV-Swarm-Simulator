<div align="center">

# AERO-SWARM

### UAV Swarm Simulation & Research Platform

**Simulate. Compare. Optimize.**

Explore baseline and tuned UAV swarm behavior in a live, browser-based research environment.

[![Python 3.10+](https://img.shields.io/badge/Python-3.10%2B-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/API-FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![MIT License](https://img.shields.io/badge/License-MIT-2ea44f?style=for-the-badge)](LICENSE)

[Quick start](#quick-start) · [Features](#features) · [API](#api-at-a-glance) · [Tests](#tests)

</div>

---

## Overview

AERO-SWARM combines a Python simulation engine, a FastAPI backend, and a Three.js web interface. Use the dual-arena view to compare swarm configurations, inspect live metrics, introduce stress conditions, and explore experiment and optimization endpoints.

> **Research prototype, not flight software.** The simulator uses simplified models. It does not control real aircraft and is not suitable for operational or safety decisions.

## Features

| Live comparison | Stress testing | Experiment tools |
| --- | --- | --- |
| Compare baseline and tuned swarms side by side. Follow coverage, collisions, packet delivery, scalability, and robustness. | Explore packet loss, sensor conditions, GPS dropouts, vehicle failures, and task failover. | Run batch benchmarks and inspect experiment history, analytics, grid search, Bayesian-style search, and ablation results. |

### Architecture

```mermaid
flowchart LR
    Browser["Three.js web interface"] <-->|"REST + WebSocket"| API["FastAPI application"]
    API --> Services["Simulation services"]
    Services --> Engine["UAV swarm engine"]
    Services --> Analysis["Metrics, experiments, optimization"]
```

## Quick start

**Requirements:** Python 3.10 or newer and a modern browser with WebGL. Node.js and npm are not required. The browser loads Three.js from a CDN, so an internet connection is needed to display the interface.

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

Open **[http://localhost:8000](http://localhost:8000)**. The dual-arena page is also available at **[/dual-arena](http://localhost:8000/dual-arena)**. The default port is `8000`; set the `PORT` environment variable to use a different port.

## API at a glance

With the server running, open **[http://localhost:8000/docs](http://localhost:8000/docs)** for the interactive API explorer.

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Check service health |
| `POST` | `/api/simulation/run` | Run a simulation |
| `GET` | `/api/simulation/configs/baseline` | Get baseline settings |
| `GET` | `/api/simulation/configs/tuned` | Get tuned settings |
| `POST` | `/api/benchmark/batch` | Start a batch benchmark |
| `WS` | `/ws/simulation` | Stream and control a live simulation |

## Tests

Run the unit tests from the project root:

```bash
python -m unittest discover -s tests -p "test_*.py" -v
```

## Project structure

```text
main.py          FastAPI entry point and web routes
web/             Browser interface
uav_platform/    Simulation engine, APIs, metrics, and optimization
data/            Experiment records and stored result artifacts
scripts/         Standalone Monte Carlo campaign runner
tests/           Python unit tests
requirements.txt Python dependencies
```

Some checked-in data files are historical or reference artifacts, not inputs to every live run. `data/euroc_mav_telemetry.csv` is excluded from Git until its provenance and redistribution license are verified.

## License

Released under the [MIT License](LICENSE).
