# ProofDesk feasibility spike: copied proofs vs honest screenshots after compression

Throwaway test scripts, not app code. Nothing was pushed anywhere and no service was signed up for.

## Setup
- **Synthetic set:** 110 images. 40 base screenshots (10 posts x 4 viewers, iOS-like 1170x2532 and Android-like 1080x2400, light and dark), 40 class-a copies (8 each of crop 5-20%, JPEG q50-85, resize, screenshot-of-screenshot, overlay) and 30 class-b re-renders (same status bar, viewer and time-ago, small changes).
- **Pairs:** 40 class a, 30 class b, 60 class c (two different viewers of the same post; same post text, counts and author, different clock, battery, viewer and time-ago).
- **Compression levels:** orig; WhatsApp-like (long edge 1600, JPEG q65); Telegram-like (long edge 1280, q80); double (WhatsApp then Telegram).
- **Real set:** 10 iPhone X screenshots in `real/twitter/`, plus 10 class-a copies I made from them in `real/derived/`.
- The real files are **1206x2622**, not 471x1024 as described.

## 1. OCR accuracy

Status bar OCR: crop the top 5%, upscale, try 3 scales x 3 thresholds, majority vote, white border. Tesseract 5.5.
The crop height matters: at 4% the real iPhone clock is cut off (0/10 read); at 6% the synthetic clock gets confused by content below the status bar.

### Synthetic, 40 unedited base screenshots
| Level | Clock correct | Battery % correct |
|---|---|---|
| orig | 40/40 | 40/40 |
| WhatsApp | 40/40 | 39/40 |
| Telegram | 39/40 | 40/40 |
| double | 39/40 | 40/40 |

### Synthetic, all 110 images (includes class-a copies whose status bar was cropped or shrunk)
| Level | Clock correct | Battery % correct | Viewer handle exact | Post time-ago found |
|---|---|---|---|---|
| orig | 99/110 | 100/110 | 89/110 | 109/110 |
| WhatsApp | 99/110 | 97/110 | 95/110 | 105/110 |
| Telegram | 97/110 | 99/110 | 96/110 | 106/110 |
| double | 96/110 | 99/110 | 97/110 | 107/110 |

Most clock and battery misses in the "all" rows are class-a copies: crops that removed part of the top, and screenshot-of-screenshot (border added, so the top 5% is no longer the status bar). On class-a copies the clock was read on about 29/40.
Viewer-handle misses are mostly look-alike characters (0/O, 1/l), so pair comparison uses fuzzy matching.

### Real iPhone screenshots (10)
| Level | Clock correct (top 5%) |
|---|---|
| as delivered | 10/10 |
| WhatsApp | 10/10 |
| Telegram | 9/10 |
| double | 9/10 |

The misses were "no read", not wrong reads. The Dynamic Island live-activity icons did not stop the clock being read.

**Battery on the real iPhone: not readable as a number.** All 10 show the battery as an icon with no % (0/10 had a number, at every level). A rough icon-fill estimate put all 10 at "full", so it cannot separate anything here. **Battery % is not a usable signal on iPhones that hide the percentage.** Android and iPhones with the percentage shown still give it.

**Username and time-ago on real screenshots:** the real X screens do not show the viewer's own username. Only the post authors' handles appear, and those are shared by anyone who screenshots the same post, so they cannot tell viewers apart. OCR found handles on 9/10 real images; some post-detail screens showed none. Time-ago was read on most, but it changes over time.

## 2. Image matching

Hashes: pHash and dHash, flag if min distance <= 8. ORB: feature matches kept only if consistent with one crop/scale/shift, counted in the **content area** (excluding the top 13% and bottom 12%).

Why exclude the edges: on the real screenshots, different posts on the same screen type (e.g. two different "Post" pages) share the status bar, header and nav bar. Counting those, ORB found 300-480 inliers between honest screenshots. That falsely flagged 4 of 45 real honest pairs. Excluding the edges fixed it.

### Synthetic: caught copies / honest pairs falsely flagged
| Level | Hash only (a / b / c false) | Content ORB >= 220 (a / b / c false) |
|---|---|---|
| orig | 26/40, 30/30, 3/60 | 37/40, 30/30, 0/60 |
| WhatsApp | 26/40, 30/30, 3/60 | 39/40, 30/30, 0/60 |
| Telegram | 26/40, 30/30, 3/60 | 39/40, 30/30, 0/60 |
| double | 26/40, 30/30, 3/60 | 40/40, 30/30, 0/60 |

Hashes catch re-saves, resizes, overlays and all class b, but miss most crops (2/8) and screenshot-of-screenshot (0/8). ORB catches those.

## 3. Combined rule
Flag a pair if ANY of:
1. content ORB inliers >= 220
2. min hash distance <= 4
3. min hash distance <= 8 AND content ORB inliers >= 170
4. content ORB inliers >= 190 AND both clocks were read and are equal

Rule 4 is a tie-breaker for borderline ORB scores. It was added after the real copies showed two crops landing at 202 and 211 inliers.

### Synthetic confusion (pairs flagged)
| Level | a caught | b caught | c false flags |
|---|---|---|---|
| orig | 40/40 | 30/30 | 0/60 |
| WhatsApp | 40/40 | 30/30 | 0/60 |
| Telegram | 40/40 | 30/30 | 0/60 |
| double | 40/40 | 30/30 | 0/60 |

OCR details alone (same clock plus same handle or time-ago) caught only 29/40 of class a, because cropped copies lose the status bar. They added nothing on top of image matching here.

## 4. Real data

**(3) False-flag check, 45 pairs among the 10 real screenshots.** All are from one phone, minutes apart, none are copies.
| Level | Combined rule false flags | Hash <= 8 | ORB counting chrome, >= 220 |
|---|---|---|---|
| as delivered | 0/45 | 0/45 | 4/45 |
| WhatsApp | 0/45 | 0/45 | 4/45 |
| Telegram | 0/45 | 0/45 | 4/45 |
| double | 0/45 | 0/45 | 4/45 |

The closest honest pair was the two "For you" feed screens (46564f at 9:56 and d7f15c at 9:54), with 214 content inliers as delivered. That is just above the 190 borderline, but their clocks differ, so it was not flagged. Margin is thin.

Same clock is common: 12 of 45 honest pairs share a clock reading, because screenshots taken in the same minute show the same time. **A matching clock alone means little.**

**(4) Class-a copies made from the real screenshots** (crop 10/15/18/20%, JPEG q60, WhatsApp-like, crop+WhatsApp, resize+WhatsApp, WhatsApp twice, JPEG q50 + WhatsApp):
| Level | Caught |
|---|---|
| as delivered | 10/10 |
| WhatsApp | 10/10 |
| Telegram | 10/10 (8/10 without tie-breaker rule 4) |
| double | 10/10 |

No copy was linked to the wrong original. The clock was read correctly on 10/10 copies at every level.

**Later WhatsApp images:** `real/whatsapp/` does not exist yet. When it arrives, run `python extract.py --dir real/whatsapp --out data/features_real_whatsapp.json --asis` and then the matching scripts on that folder. Real WhatsApp files may be smaller (often around 720-1600 px) than these.

## 5. Verdict
- **Image matching carries the decision.** Content-area ORB plus hashes caught every synthetic copy (a and b) with no false flags, and caught all 10 real copies with no false flags on the 45 real honest pairs.
- **Clock OCR is viable as a supporting signal**, about 90-100% on unedited screenshots at every compression level, including real iPhone shots. But it fails when a copy is cropped or re-framed, and the same clock repeats across honest screenshots taken in the same minute. Use it for rule 4 and for explaining flags, not alone.
- **Battery % is unreliable as a general signal**: absent on the real iPhone.
- **Viewer username is not available on real X screens**, so "lean on hashes plus username and time" only partly holds. Lean on content-area ORB plus hashes; use the clock as a tie-breaker; treat usernames and time-ago as weak hints.
- **Class b vs class c:** class b (same status bar and details, re-rendered) was caught 30/30 by image matching alone, so it did not need OCR.

## 6. AWS Textract (not tested, no signup)
Textract would likely read the clock and handles more accurately than Tesseract on compressed or odd crops, and needs less preprocessing. It would not help with the real limits found here: a cropped-away status bar, no battery percentage shown, no viewer username on screen, and repeated clocks within the same minute. The free tier for DetectDocumentText is limited to the first months on new accounts; check current terms before relying on it. Since image matching did the work, Textract is optional.

## Caveats
- The synthetic set is rendered HTML, not real phone output: clean fonts, no real camera noise, no real messenger re-encoding. Numbers there are optimistic.
- The real check is small: 10 screenshots, one iPhone, one app, all dark mode, taken within about 3 minutes. The class-a copies were made by me from those 10.
- Thresholds were chosen on this data, including the real set, so they may be tuned to it. Re-check on the coming WhatsApp images before fixing them.
- Real screenshots include varied screens (feeds, post pages, a wallet), not only single posts.

## Re-running
- `generate.py` rebuilds the synthetic set.
- `extract.py --dir <folder> --out <file> --asis` OCRs any folder of screenshots (set `OMP_THREAD_LIMIT=1`; it uses a spawn pool).
- `pipeline.py` has compression and OCR; `matching.py` has hashes and ORB; `score.py`, `real_eval.py` and `final_eval.py` compute pair scores and the numbers above.

## Second device (WhatsApp)

5 WhatsApp-delivered screenshots in `real/whatsapp/`, 591x1280 JPEG. They come from a different iPhone: battery % shown inside the battery icon (no % sign), Wi-Fi, moon/focus icon, dark mode. Ground truth: 6d094e6e 11:26 / 84 (Back Tap banner), 64f30d7d 11:24 / 85, 0da1545c 11:26 / 84, c2c5af44 11:26 / 84 (busy banner behind the status bar), cee5c4ee 11:26 / 84. All 5 are different screens, so none are copies. Pipeline and thresholds were run unchanged.

### (1) Clock and battery OCR, unchanged
| Level | Clock correct | Battery % correct |
|---|---|---|
| as delivered | 3/5 | 0/5 |
| Telegram-like | 3/5 | 0/5 |
| double | 3/5 | 0/5 |

- Clock misses are the two profile pages whose status bar sits on a photo banner: 0da1545c (blue banner) and c2c5af44 (busy sticker banner). Both returned no read, not a wrong read. The Back Tap banner on 6d094e6e sits below the status bar and did not stop the clock (11:26 read correctly).
- Battery: 0/5. Tesseract does not read the digits drawn inside the battery icon on these images, even where they are legible to the eye. So on this phone the battery % is visible but still not usable with the current OCR.
- Effect on the decision: the clock tie-breaker (rule 4) cannot fire when a clock is unread, and battery is never used by the rule. Matching does not depend on either.

### (2) False flags within the 5 (10 pairs, unchanged rule)
| Level | False flags |
|---|---|
| as delivered | 2/10 |
| Telegram-like | 1/10 |
| double | 1/10 |

The flagged pairs are different profile pages with the same layout: 0da1545c (@Kitu_safi) vs c2c5af44 (@doIapov) at every level (content inliers 228, 297, 253), and 0da1545c vs 64f30d7d (@OneModupe) as delivered (222). The matches sit on the shared profile buttons (Follow / Message) and the Posts tab row, which are inside the content area, so excluding the status bar and nav bar does not remove them. Hashes did not flag any of these pairs (min hash distance >= 14). The shared 11:26 clock and 84 battery did not cause flags, because the rule only uses the clock as a tie-breaker.

### (3) Cross-device false flags: these 5 vs the earlier 10 (50 pairs)
0/50 at every level. The closest pair had 42 content inliers, far below the thresholds.

### (4) Class-a copies of these 5
10 copies: crop 12/18/20%, crop 8% + Telegram, crop 15% + JPEG q70, JPEG q55, Telegram, double, resize 70% + double, JPEG q50 + Telegram.
| Level | Caught | Also linked to a different one of the 5 |
|---|---|---|
| as delivered | 10/10 | 2 |
| Telegram-like | 10/10 | 2 |
| double | 10/10 | 1 |

Every copy matched its own source. The extra links are copies of the two profile pages that already false-match each other (see (2)), so the wrong-original links come from the same layout problem.

### Possible fix: require matches to be spread vertically (not adopted yet)
The profile-page false matches are concentrated in a narrow horizontal band. True copies have matches spread over the screen. Measure: split the content area into 10 horizontal strips and count how many contain a match.
- Profile-page false pairs: matches in 2-4 strips.
- Synthetic copies (class a and b, original and double): at least 6 strips.
- Copies of the first real set: at least 6 strips, except one re-saved copy as delivered with 4 strips. That copy is caught by the hash distance <= 4 rule, so a spread check must only apply to ORB-based flags.
- Copies of the WhatsApp set: at least 8 strips.
- The closest honest pair in the first real set (the two "For you" screens) has matches in only 2 strips.

So requiring ORB-based flags to span at least 5 strips looks promising and would probably remove the profile-page false flags without losing copies. It was **not** fully validated: the full evaluation script ended without output, and I only checked original and double compression for the synthetic set and two levels for the first real set. Treat it as a candidate, to be checked on more profile pages before use. Raising the ORB threshold instead would not work cleanly: the false pairs reach 297 inliers, while some true copies sit near 200.

### Updated verdict
- Image matching still catches copies well: 10/10 copies of the new set, and no cross-device false flags.
- New weakness: different profile pages from the same app layout can be falsely flagged as copies. This is the case to fix before relying on the flag for profile screenshots.
- Clock OCR dropped to 3/5 on this device because of photo banners behind the status bar, and battery % was unreadable (0/5). Neither is reliable enough to decide on its own.
