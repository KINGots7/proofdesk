/**
 * Demo data for the review UI. The images in public/demo/ are copies of SYNTHETIC screenshots from
 * eval/synthetic/images (generated, fake). All submitter names, handles and times are invented.
 */
export interface DemoSubmission {
  id: string;
  src: string;
  name: string;
  handle: string;
  submittedAt: string; // ISO time
}

export interface DemoPair {
  id: string;
  label: string;
  a: DemoSubmission;
  b: DemoSubmission;
}

const s = (id: string, name: string, handle: string, submittedAt: string): DemoSubmission => ({
  id,
  src: `/demo/pairs/${id}.jpg`,
  name,
  handle,
  submittedAt,
});

export const DEMO_PAIRS: DemoPair[] = [
  {
    id: "p03v08~a",
    label: "Cropped + WhatsApp-compressed copy",
    a: s("p03v08", "Demo Ada Okafor", "@demo_ada", "2026-12-15T09:12:00Z"),
    b: s("p03v08_a", "Demo Ben Lindqvist", "@demo_benl", "2026-12-15T11:47:00Z"),
  },
  {
    id: "p00v02~b",
    label: "Re-rendered copy (counts changed)",
    a: s("p00v02", "Demo Chi Nwosu", "@demo_chi", "2026-12-14T16:03:00Z"),
    b: s("p00v02_b", "Demo Dana Reyes", "@demo_dana_r", "2026-12-14T15:58:00Z"),
  },
  {
    id: "p05v01~a",
    label: "Cropped + re-saved JPEG copy",
    a: s("p05v01", "Demo Eli Tanaka", "@demo_eli", "2026-12-16T08:30:00Z"),
    b: s("p05v01_a", "Demo Fola Adeyemi", "@demo_fola", "2026-12-16T10:05:00Z"),
  },
  {
    id: "p01v06~a",
    label: "Screenshot-of-screenshot + WhatsApp copy",
    a: s("p01v06", "Demo Gita Rao", "@demo_gita", "2026-12-13T19:20:00Z"),
    b: s("p01v06_a", "Demo Hugo Martin", "@demo_hugo", "2026-12-13T21:41:00Z"),
  },
  {
    id: "p00v02|p00v10",
    label: "Same post, two different viewers",
    a: s("p00v02", "Demo Chi Nwosu", "@demo_chi", "2026-12-14T16:03:00Z"),
    b: s("p00v10", "Demo Ivo Petrov", "@demo_ivo", "2026-12-14T17:25:00Z"),
  },
  {
    id: "p00v02|p01v05",
    label: "Different posts (control)",
    a: s("p00v02", "Demo Chi Nwosu", "@demo_chi", "2026-12-14T16:03:00Z"),
    b: s("p01v05", "Demo Jae Kim", "@demo_jae", "2026-12-15T07:44:00Z"),
  },
];

export const DEFAULT_PAIR_ID = DEMO_PAIRS[0]!.id;
