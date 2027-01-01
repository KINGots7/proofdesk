| Scenario | Case | Engine ready after click: before / after (s) | Engine ready from page open: before / after (s) | First match: before / after (s) | Final verdict: before / after (s) | Runs (after) | Verdict (after) |
|-|-|-|-|-|-|-|-|
| A: click when ready | d002 clock-crop | 121.6 / **20.0** | 153.1 / **51.5** | 152.6 / **51.0** | 192.8 / **90.1** | 5 (gzip) | Needs a look: possible copy of #25 |
| A: click when ready | d003 recompressed | 121.2 / **19.5** | 152.7 / **51.0** | 124.9 / **23.1** | 142.8 / **40.5** | 5 (gzip) | Likely copy of #41 |
| B: 60 s editing first | d002 clock-crop | 62.5 / **1.1** | 152.9 / **91.6** | 93.5 / **32.0** | 133.2 / **71.2** | 5 (gzip) | Needs a look: possible copy of #25 |
| B: 60 s editing first | d003 recompressed | 62.2 / **0.6** | 152.9 / **91.2** | 65.7 / **4.2** | 83.2 / **21.8** | 5 (gzip) | Likely copy of #41 |
| C: 150 s on the page first | d002 clock-crop | 1.1 / **1.1** | 181.7 / **181.7** | 32.2 / **32.0** | 72.3 / **71.2** | 5 (gzip) | Needs a look: possible copy of #25 |
| C: 150 s on the page first | d003 recompressed | 0.7 / **0.6** | 181.2 / **181.2** | 4.3 / **4.2** | 22.3 / **21.8** | 5 (gzip) | Likely copy of #41 |
