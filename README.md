# STG-HRL

[Interactive Visualization](https://ni1o1.github.io/STG-HRL/)

The STG-HRL training and evaluation code will be released in this repository after publication of the paper.

Explore how dispatch and charging policies affect simulated fleets of 2,000 to 20,000 electric taxis across 2,170 cells in Shenzhen on 30 September 2019. The dashboard accompanies *Hierarchical reinforcement learning with shared urban representations for electric taxi dispatch and charging*.

## Repository contents

| Directory | Contents |
| --- | --- |
| [docs](docs/) | Interactive dashboard, comparison metrics and simulated replays |
| [code](code/) | Reserved for training and evaluation code |

## Explore the results

- Select a fleet size using the tabs in the header. On narrow screens, swipe across the tabs to see all sizes. Changing the fleet size preserves the selected strategy or ablation and the current simulation time.
- Select a strategy or ablation in a table to load its replay. Hover over a row to highlight its curves and over a metric to see its definition.
- Switch map layers, inspect individual taxis, or drag the timeline to compare conditions throughout the day.
- Click the color bar to preview new limits for a map layer. Apply saves the range across fleet sizes and policies on this browser. Reset restores the default for the current layer.
- Switch between English and Chinese in the header. Display settings control vehicle trails and marker size.

The comparison tables summarize three simulation runs with seeds 42, 43 and 44. Each replay shows 300 simulated taxi trajectories from seed 43. The hourly completed-order chart uses the same replay. The data directory contains dashboard statistics and simulated replay frames.

## Replay coverage

The dashboard opens at 10,000 taxis. All 12 fleet sizes use the same two comparison tables. Each of the 240 replays corresponds to one fleet size and one policy or ablation.

| Table | Rows | Contents |
| --- | ---: | --- |
| Dispatch policies | 12 | Four rule-based policies, four learning baselines, three optimization baselines and STG-HRL |
| Ablation study | 9 | Full STG-HRL, six component ablations and two shuffles of the shared representation |

The full model appears in both tables. Each ablation's revenue difference is measured against STG-HRL at the same fleet size and seed, then averaged across seeds. Training diagnostics refer to the same STG-HRL model across fleet sizes.

For **w/o Dispatcher**, the 10,000-taxi table retains the paper’s original seed 42 result. The original checkpoint was unavailable, so the other 11 fleet sizes use a seed 42 model retrained with the same configuration as seeds 43 and 44. At 10,000 taxis, the retrained model yielded CNY 619.73 per taxi in daily net revenue, compared with CNY 609.39 for the archived run. All sizes share the same seed 43 and 44 checkpoints for this variant.

## Run locally

Serve the `docs/` directory with any static HTTP server. For example, run the following command and open [localhost](http://127.0.0.1:8000/).

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory docs
```

Use a current browser with support for the Compression Streams API. The browser loads compressed JSON from `data/` on demand. GitHub Pages serves `docs/` from the `main` branch directly.
