#!/usr/bin/env python3
"""Image-matching features: pHash, dHash and ORB feature matching with a homography check.

Works on any pair of images (synthetic or real).
"""
import numpy as np
import cv2
import imagehash
from PIL import Image


def features(im):
    im = im.convert("RGB")
    g = cv2.cvtColor(np.array(im), cv2.COLOR_RGB2GRAY)
    kp, des = cv2.ORB_create(nfeatures=1500).detectAndCompute(g, None)
    return dict(
        phash=imagehash.phash(im, hash_size=8),
        dhash=imagehash.dhash(im, hash_size=8),
        kp=np.float32([k.pt for k in kp]) if kp else np.zeros((0, 2), np.float32),
        des=des,
        size=im.size,
        gray=g,
    )


def orb_match(A, B):
    """Return (good_matches, ransac_inliers). Inliers = matches consistent with one crop/scale/shift."""
    if A["des"] is None or B["des"] is None or len(A["des"]) < 2 or len(B["des"]) < 2:
        return 0, 0
    bf = cv2.BFMatcher(cv2.NORM_HAMMING)
    ms = bf.knnMatch(A["des"], B["des"], k=2)
    good = [p[0] for p in ms if len(p) == 2 and p[0].distance < 0.75 * p[1].distance]
    inl = 0
    if len(good) >= 4:
        src = np.float32([A["kp"][g.queryIdx] for g in good]).reshape(-1, 1, 2)
        dst = np.float32([B["kp"][g.trainIdx] for g in good]).reshape(-1, 1, 2)
        H, mask = cv2.findHomography(src, dst, cv2.RANSAC, 5.0)
        inl = int(mask.sum()) if mask is not None else 0
    return len(good), inl


def orb_match_content(A, B, top=0.13, bottom=0.88):
    """Like orb_match, but ignore keypoints in the status bar / app header (top) and nav bar (bottom).

    Those fixed UI parts are identical across different screenshots from the same app and phone,
    so they create false matches. Bands are relative to each image's own height.
    """
    def keep(F):
        h = F["size"][1]
        if F["des"] is None:
            return F
        idx = [i for i, (x, y) in enumerate(F["kp"]) if top * h <= y <= bottom * h]
        return dict(F, kp=F["kp"][idx] if idx else np.zeros((0, 2), np.float32),
                    des=F["des"][idx] if idx else None)
    return orb_match(keep(A), keep(B))


def pair_metrics(A, B):
    good, inl = orb_match(A, B)
    _, cinl = orb_match_content(A, B)
    return dict(phash=int(A["phash"] - B["phash"]), dhash=int(A["dhash"] - B["dhash"]), orb_good=good, orb_inl=inl, orb_cinl=cinl)
