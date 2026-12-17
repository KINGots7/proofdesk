"""Spatial spread of content-area ORB inliers: how many of 10 horizontal strips of the content area contain a match."""
import numpy as np, cv2

def inlier_points(A, B, top=0.13, bottom=0.88):
    h1, h2 = A["size"][1], B["size"][1]
    ia = [i for i, (x, y) in enumerate(A["kp"]) if top * h1 <= y <= bottom * h1]
    ib = [i for i, (x, y) in enumerate(B["kp"]) if top * h2 <= y <= bottom * h2]
    if len(ia) < 2 or len(ib) < 2:
        return np.zeros((0, 2)), 0
    bf = cv2.BFMatcher(cv2.NORM_HAMMING)
    ms = bf.knnMatch(A["des"][ia], B["des"][ib], k=2)
    good = [p[0] for p in ms if len(p) == 2 and p[0].distance < 0.75 * p[1].distance]
    if len(good) < 4:
        return np.zeros((0, 2)), len(good)
    src = np.float32([A["kp"][ia[g.queryIdx]] for g in good]).reshape(-1, 1, 2)
    dst = np.float32([B["kp"][ib[g.trainIdx]] for g in good]).reshape(-1, 1, 2)
    H, mask = cv2.findHomography(src, dst, cv2.RANSAC, 5.0)
    if mask is None:
        return np.zeros((0, 2)), len(good)
    pts = np.float32([A["kp"][ia[g.queryIdx]] for g, m in zip(good, mask.ravel()) if m]).reshape(-1, 2)
    return pts, len(pts)

def strips(pts, size, top=0.13, bottom=0.88, n=10):
    if len(pts) == 0:
        return 0
    ys = pts[:, 1] / size[1]
    idx = np.clip(((ys - top) / (bottom - top) * n).astype(int), 0, n - 1)
    return int(len(set(idx.tolist())))
