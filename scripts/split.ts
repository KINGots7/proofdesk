/**
 * Phase 1 tuning / held-out split, exactly as pre-registered in docs/phase1-pass-marks.md (section 4).
 * Synthetic: by post id (even post number = tuning). Real: by original prefix (lists below). Copies follow their original.
 */
export type Split = "tuning" | "heldout";

const REAL_TUNING = ["27111096", "405fe914", "46564fcc", "8c06df31", "bebdca94", "0da1545c", "6d094e6e", "cee5c4ee"];
const REAL_HELDOUT = ["40024ebb", "43979cd2", "675908c5", "9a50d7a5", "d7f15c0d", "64f30d7d", "c2c5af44"];

/** Split of one image id (synthetic `p03v08_a`, real `c2c5af44` or `c2c5af44~crop20`). Same-post set ids return null. */
export function splitOf(ds: string, id: string): Split | null {
  if (ds === "synthetic") {
    const m = /^p(\d\d)v/.exec(id);
    if (!m) throw new Error(`unexpected synthetic id ${id}`);
    return Number(m[1]) % 2 === 0 ? "tuning" : "heldout";
  }
  if (ds === "real") {
    const pre = id.split("~")[0]!;
    if (REAL_TUNING.includes(pre)) return "tuning";
    if (REAL_HELDOUT.includes(pre)) return "heldout";
    throw new Error(`real prefix ${pre} is not in the pre-registered split`);
  }
  return null;
}

/** Split of a pair: only when both images are in the same split, else null (cross-split pairs are not used). */
export function pairSplit(ds: string, a: string, b: string): Split | null {
  const sa = splitOf(ds, a);
  return sa && sa === splitOf(ds, b) ? sa : null;
}
