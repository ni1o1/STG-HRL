# STG-HRL

[Interactive Visualization](https://ni1o1.github.io/STG-HRL/)

The STG-HRL training and evaluation code will be released in this repository after publication of the paper.

Explore how dispatch and charging policies affect a simulated fleet of 10,000 electric taxis across 2,170 cells in Shenzhen on 30 September 2019. The dashboard accompanies *Hierarchical reinforcement learning with shared urban representations for electric taxi dispatch and charging*.

## Repository contents

| Directory | Contents |
| --- | --- |
| [docs](docs/) | Interactive dashboard, comparison metrics and simulated replays |
| [code](code/) | Reserved for training and evaluation code |

## Explore the results

- Select a strategy or ablation in a table to load its replay. Hover over a row to highlight its curves and over a metric to see its definition.
- Switch map layers, inspect individual taxis, or drag the timeline to compare conditions throughout the day.
- Switch between English and Chinese in the header. Display settings control vehicle trails and marker size.

The comparison tables summarize three simulation runs with seeds 42, 43 and 44. Each replay shows 300 simulated taxi trajectories from seed 43. The hourly completed-order chart uses the same replay. The data directory contains dashboard statistics and simulated replay frames.

## Run locally

Serve the `docs/` directory with any static HTTP server. For example, run the following command and open [localhost](http://127.0.0.1:8000/).

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory docs
```

Use a current browser with support for the Compression Streams API. The browser loads compressed JSON from `data/` on demand. GitHub Pages serves `docs/` from the `main` branch directly.
