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

AERO-SWARM combines a Python simulation engine, a FastAPI backend, and a Three.js web interface. Two swarms fly the same generated world at the same time and differ only in five tuned parameters. Watch them live in 3D, introduce stress conditions, replay the recording, and compare results across stored experiments.

> **Research prototype, not flight software.** The simulator uses simplified models. It does not control real aircraft and is not suitable for operational or safety decisions.

## Features

The interface has six screens:

| Screen | What it does |
| --- | --- |
| **Mission** | Two linked 3D arenas with obstacles, survey targets, radio links, wind, surveyed ground and vehicle trails, all drawn from simulated values. Seven cameras, ten display layers, a timeline to pause, scrub and replay, and a vehicle inspector. |
| **Analysis** | Telemetry trends, how each index is built up, fleet inspector, diagnostics and an event log you can filter by type. |
| **Experiments** | Run history with sorting, filtering, pair comparison and CSV export; fleet-size study; statistics with confidence intervals; paired Monte Carlo benchmark with ablation. |
| **Optimizer** | Grid search, Bayesian-style search and one-parameter ablation. Any result can be flown in arena B. |
| **Session** | Save and load replays, alert limits, printable HTML report, saved setups, system health and workspace preferences. |
| **Method** | How an experiment works, what each parameter does, and how the two indices are scored. |

**Stress testing.** Set IMU noise, packet loss, GPS dropout and vehicle failures while a mission is running, or start from a ready-made scenario. Arena B can also fly your own parameters; those runs are stored as `custom`, so they never alter the tuned statistics.

**Reproducible.** A seed fixes the obstacles, targets, wind and every noise sequence. The same seed and settings give the same flight.

Press <kbd>Ctrl</kbd>+<kbd>K</kbd> for the command palette. <kbd>S</kbd> starts a mission, <kbd>Space</kbd> pauses, <kbd>1</kbd>–<kbd>7</kbd> switch camera, <kbd>T</kbd> changes theme, and <kbd>?</kbd> lists every shortcut.

### Architecture

```mermaid
flowchart LR
    Browser["Three.js web interface"] <-->|"REST + WebSocket"| API["FastAPI application"]
    API --> Services["Simulation services"]
    Services --> Engine["UAV swarm engine"]
    Services --> Analysis["Metrics, experiments, optimization"]
```

## Quick start

**Requirements:** Python 3.10 or newer and a modern browser with WebGL. Node.js and npm are not required. The browser loads Three.js and the interface font from a CDN, so an internet connection is needed to display the interface.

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
| `GET` | `/api/simulation/world` | Get the obstacles, targets, wind and launch positions of a seed |
| `GET` | `/api/experiments/export/csv` | Export stored experiments |
| `POST` | `/api/optimization/grid-search` | Search the parameters on a grid |
| `POST` | `/api/optimization/bayesian` | Search the parameters with a surrogate model |
| `POST` | `/api/optimization/ablation` | Return one tuned parameter at a time to its baseline |
| `POST` | `/api/benchmark/batch` | Start a batch benchmark |
| `WS` | `/ws/simulation` | Stream and control a live simulation |

## Tests

Run the unit tests from the project root:

```bash
python -m unittest discover -s tests -p "test_*.py" -v
```

The service tests use a temporary database and leave `data/experiments_db.json` alone.

## Project structure

```text
main.py          FastAPI entry point and web routes
web/index.html   Interface markup
web/css/         Design tokens and controls, mission screen, other screens
web/js/          Interface code as ES modules, with no build step
uav_platform/    Simulation engine, APIs, metrics, and optimization
data/            Experiment records and stored result artifacts
scripts/         Standalone Monte Carlo campaign runner
tests/           Python unit tests
requirements.txt Python dependencies
```

Some checked-in data files are historical or reference artifacts, not inputs to every live run. `data/euroc_mav_telemetry.csv` is excluded from Git until its provenance and redistribution license are verified.

## License

Released under the [MIT License](LICENSE).
