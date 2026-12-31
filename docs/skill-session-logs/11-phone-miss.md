# 11: phone crop miss: diagnosis, crop rescue rule, Run check again, preview and production (2026-12-31)

**Correction (2026-12-31, reviewer):** phone test #1 (Tempest) and #2 (Sam) were **two separate screenshots** of the same post, one of them cropped, not one screenshot and its crop. "Not flagged" is the correct result for them, so the earlier "P3C-1 missed" was **not a miss**: the 15.6% of differing body tiles measured below are real differences between two captures. The true crop in that campaign is **#3 Dora / #5 Love**; Mohammed is rechecking that pair himself ("Run check again" was not run on production for it, and no production campaign data was touched). The text below is kept as it was written; where it says "the same real phone screenshot", "the crop" or "P3C-1 MISSED", read it with this correction. See also log 12.

**The aws-amplify skill was loaded through the Skill tool** (`Skill` with skill name `aws-amplify`) at the start of
this session, before any other step, and that load was logged.

Redacted: account ID, bucket name, the reviewer test account, local paths. The real screenshots were never put in the
repo, docs or any public place; the temporary copies (downloaded once, see step 4) were deleted and the deletion checked.
Nothing on production was approved, rejected or deleted; both production campaigns are kept.

## 1. Diagnosis from the stored fingerprints only (read-only)
```
$ aws amplifygen3 app list                                     # credentials ok
$ aws amplifygen3 db query --env production --psql /usr/bin/psql "begin read only; select … from public.submissions s
    left join public.fingerprints f on f.submission_id = s.id where s.campaign_id = '<phone test>'; commit;"
Tempest  pending  checked  image/png 3264579  fp 1206 x 2622   trim null  clock (not read)
Sam      pending  checked  image/png 5020082  fp 1206 x 2261   trim null  clock (not read)
$ npx tsx <outside repo>/diag.ts <fps.json in a temp folder>    # engine compare() on the two stored fingerprints
earlier -> later: not-flagged; 511 content inliers; strips used 5 of 10 (inliers per strip 0,39,170,70,0,0,0,0,14,218);
                  pHash 18, dHash 17 -> hash distance 17
later -> earlier: 538 inliers, 5 of 10 strips
every inlier moves by dy = +361 px (p10-p90 360.8-361.4), dx = 0  -> the crop removed exactly 361 px from the TOP
```
Dimensions: the two stored images are **not** both 1206 x 2261. Read from the PNG headers (33-byte range GET, no full
download; `s3api head-object` + `get-object --range bytes=0-4095`): original **1206 x 2622**, 16-bit RGB; crop
**1206 x 2261**, 16-bit **RGBA** (alpha channel added by the editor, 92 pixels not opaque). 2622 - 2261 = 361 = the
measured shift. The crop is larger (5.02 vs 3.26 MB) because of the extra alpha channel and a fresh PNG encode, not
more pixels. Same chunks in both (iCCP Display P3, cICP, eXIf, iTXt XMP).

## 2. Rule + pass marks committed before any test
```
878fd64  Phase 3C pre-registration: crop rescue rule …, crop test set generator, rescue eval script   (pushed)
```
Rule: first stage not-flagged and contentInliers >= 150 -> difference check; aligned, >= 25 body tiles, <= 1% differ ->
"needs-a-look" (never likely-copy); otherwise not-flagged. New value: `rescueMinInliers` 150 only.

## 3. Tests and results
```
$ python eval/generator/generate.py --samepost4     # 190 images (150 originals, 30 crops 10-30% top/bottom/both, 10 re-renders)
$ scripts/eval.ts → eval-stage2.ts → eval-rescue.ts  (4 levels); eval-rescue.ts on synthetic, real, samepost, samepost2,
  samepost3 (stored stage-2 rows) and --demo; eval-per-person.ts before/after; p3c-summary.ts
P3C-2 met everywhere: honest people flagged at N=100, after - before: +0.00 on every row except samepost4 double +0.01;
       demo honest proofs 11 -> 11 of 90
crop set, copies caught: 10 -> 36 / 35 / 32 / 32 of 40 (delivered / whatsapp / telegram / double); top crops 0 -> 5-6 of 10
       (all misses have < 150 inliers)
$ npx vitest run     # 17 files, 149 tests passed (new: tests/phase3c.test.ts)
$ npx tsc --noEmit   # ok
$ npm run build      # ok
```
A first per-person run hit the 10-minute background limit and was stopped; it was rerun with a longer limit.

## 4. UI
"Run check again" (detail view, `data-testid=recheck`): re-checks one proof against the earlier ones with the current
engine; other proofs keep their result. "Not checked yet" pill until `checked` is true (queue and detail).

## Preview
```
$ aws amplifygen3 env get -e preview          # Permissions: Scoped
$ aws amplifygen3 deploy -e preview           # 87e6utnkyg, migrations 0 applied / 3 skipped, succeeded (44s)
$ python pages.py <preview>                   # 15/15 pages (direct open + refresh)
$ python live.py <preview>                    # demo campaign in the browser: fake original + its 16% bottom crop (samepost4)
Crop Tester: Needs a look · #101; "Content: 0 of 252 areas differ (0.0%)"; Run check again: done in 7 s, same verdict, no errors
```

## Production (reviewer's yes, conditional on all checks passing)
```
$ aws amplifygen3 env get -e production       # Permissions: Scoped
$ aws amplifygen3 deploy -e production        # m6klhhjjfx, migrations 0 applied / 3 skipped, succeeded (46s)
$ aws amplifygen3 deployment get --id m6klhhjjfx -e production   # SessionPolicy present (scoped), SUCCEEDED
$ python pages.py https://proofdesk.amplify.app                   # 15/15
$ python recheck.py <prod> <phone test> --dry                     # 2 rows, both Pending, Run check again button present
$ python recheck.py <prod> <phone test>                           # Run check again on #2 (the crop), 10 s
queue after: #2 Sam Pending, #1 Tempest Pending; no badge; no errors   -> P3C-1 MISSED
$ aws amplifygen3 db query --env production … (read only)          # both pending, checked, 0 matches, no decision
```
Why (fingerprints alone cannot show the second stage, so the two images were downloaded once to a temp folder outside
the repo, under the reviewer's step-1 condition): difference check aligned (719 inliers), 577 body tiles, **90 differ
(15.6%)**; 67 of them in one block over the large image. Per 150-row band at the 361 px offset: interface rows mean
|diff| 0.04-0.41 (pixel-identical), image rows 13-29, one band above it 21.9. Both files SDR Display P3 (cICP 12/13/0/1).
```
$ rm …/a.png …/b.png …/fps.json; rmdir <temp>   # ls: cannot access → deleted
$ find / -xdev -name '*.png' -size 3264579c -o -size 5020082c   # nothing
$ git log --all --name-only | grep …             # 0
```
