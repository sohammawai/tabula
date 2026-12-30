"""Carves Tabula's own 3D chessmen and writes them to static/men3d.bin (run: python carving/carve.py).

Nothing here is copied from a real set or from another program: every shape is a formula in this file.

Round parts (stems, collars, balls) are turned on a lathe from a profile. Parts that no lathe can make (the knight, the
bishop's cut, the battlements, the crowns, the duck) are sculpted as solids: a function that is negative inside, meshed
by dual contouring, thinned by edge collapse and drawn back onto the surface. Every point also gets the share of open
sky it sees, so hollows are darker even without a light.

One unit is one square. y is up, the knight looks along +x, and each piece stands on y = 0.

The file: "MEN1", then a JSON header (length first, 4 bytes) with, for each piece and each of the two sizes (0 fine,
1 light), where its points and triangles are. A point is 12 bytes: x, y, z as 16-bit numbers (x 1/16000), the openness
(8 bit), one spare byte, then the direction as 3 signed bytes and one spare byte. Triangles are 16-bit indices."""
import heapq
import json
import math
import os
import struct
import sys
import time
from concurrent.futures import ProcessPoolExecutor

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), "static", "men3d.bin")


# ================================================================ solids: negative inside
def length(*a):
    return np.sqrt(sum(x * x for x in a))


def smin(a, b, k):
    """The two solids together, melted into each other over the width k."""
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def ball(p, c, r):
    """A ball, or an egg when r has three numbers."""
    q = p - np.asarray(c, float)
    if np.isscalar(r):
        return length(q[:, 0], q[:, 1], q[:, 2]) - r
    r = np.asarray(r, float)
    k0 = length(*(q[:, i] / r[i] for i in range(3)))
    k1 = length(*(q[:, i] / r[i] ** 2 for i in range(3)))
    return np.where(k1 < 1e-9, -r.min(), k0 * (k0 - 1) / np.maximum(k1, 1e-9))


def bone(p, a, b, ra, rb):
    """A round bar from a to b, ra thick at a and rb at b."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = b - a
    t = np.clip(((p - a) @ d) / (d @ d), 0, 1)
    q = p - a - t[:, None] * d
    return length(q[:, 0], q[:, 1], q[:, 2]) - (ra + (rb - ra) * t)


def box(p, c, half, r=0.0):
    q = np.abs(p - np.asarray(c, float)) - (np.asarray(half, float) - r)
    return length(*(np.maximum(q[:, i], 0) for i in range(3))) + np.minimum(q.max(1), 0) - r


def turned(p, axis, angle):
    """The points turned about an axis through the origin (degrees): the solid turns the other way."""
    a = math.radians(angle)
    c, s = math.cos(a), math.sin(a)
    i, j = {"x": (1, 2), "y": (2, 0), "z": (0, 1)}[axis]
    q = p.copy()
    q[:, i], q[:, j] = c * p[:, i] + s * p[:, j], -s * p[:, i] + c * p[:, j]
    return q


def outline(x, y, pts):
    """Signed distance to a closed outline in the plane."""
    pts = np.asarray(pts, float)
    d = np.full(x.shape, 1e9)
    inside = np.zeros(x.shape, bool)
    for a, b in zip(pts, np.roll(pts, -1, 0)):
        e, wx, wy = b - a, x - a[0], y - a[1]
        t = np.clip((wx * e[0] + wy * e[1]) / max(e @ e, 1e-12), 0, 1)
        d = np.minimum(d, (wx - e[0] * t) ** 2 + (wy - e[1] * t) ** 2)
        if a[1] != b[1]:
            cross = (a[1] > y) != (b[1] > y)
            inside ^= cross & (x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0])
    return np.where(inside, -1, 1) * np.sqrt(d)


def track(x, y, line):
    """How far each point is from a line, and how far along the line the nearest place is."""
    k, s, run = np.full(x.shape, 1e9), np.zeros(x.shape), 0.0
    for a, b in zip(line[:-1], line[1:]):
        e = b - a
        ln = max(np.linalg.norm(e), 1e-9)
        u = np.clip(((x - a[0]) * e[0] + (y - a[1]) * e[1]) / (ln * ln), 0, 1)
        d = length(x - a[0] - u * e[0], y - a[1] - u * e[1])
        s = np.where(d < k, run + u * ln, s)
        k = np.minimum(k, d)
        run += ln
    return k, s


def smooth_line(pts, n=10, closed=True):
    """A soft curve through the given points (centripetal Catmull-Rom). A point with a third number is a sharp corner."""
    sharp = [len(q) > 2 for q in pts]
    pts = [np.asarray(q[:2], float) for q in pts]
    out, m = [], len(pts)
    for i in range(m if closed else m - 1):
        p1, p2 = pts[i], pts[(i + 1) % m]
        p0 = pts[i - 1] if (closed or i) and not sharp[i] else p1 - (p2 - p1)
        p3 = pts[(i + 2) % m] if (closed or i + 2 < m) and not sharp[(i + 1) % m] else p2 + (p2 - p1)
        t = [0.0]
        for a, b in ((p0, p1), (p1, p2), (p2, p3)):
            t.append(t[-1] + max(np.linalg.norm(b - a), 1e-6) ** 0.5)
        for s in np.linspace(t[1], t[2], n, endpoint=False):
            a1 = p0 + (p1 - p0) * (s - t[0]) / (t[1] - t[0])
            a2 = p1 + (p2 - p1) * (s - t[1]) / (t[2] - t[1])
            a3 = p2 + (p3 - p2) * (s - t[2]) / (t[3] - t[2])
            b1 = a1 + (a2 - a1) * (s - t[0]) / (t[2] - t[0])
            b2 = a2 + (a3 - a2) * (s - t[1]) / (t[3] - t[1])
            out.append(b1 + (b2 - b1) * (s - t[1]) / (t[2] - t[1]))
    return np.array(out)


# ================================================================ the lathe
class Profile:
    """The outline of a turned part, from the axis at the bottom to the axis at the top."""

    def __init__(self, r=0.0, y=0.0):
        self.p = [(r, y)]

    def to(self, r, y, bulge=0.0):
        """A straight cut, or an arc: bulge is how far it swells out (or in, below zero) as a share of half its length."""
        a, b = np.array(self.p[-1]), np.array([r, y], float)
        if abs(bulge) > 1e-3:
            d = b - a
            half = np.linalg.norm(d) / 2
            n = np.array([d[1], -d[0]]) / (2 * half)
            rad = half * (1 + bulge * bulge) / (2 * abs(bulge))
            mid = (a + b) / 2 - n * math.copysign(rad - abs(bulge) * half, bulge)
            a0, a1 = (math.atan2(*(q - mid)[::-1]) for q in (a, b))
            if bulge > 0 and a1 < a0:
                a1 += 2 * math.pi
            if bulge < 0 and a1 > a0:
                a1 -= 2 * math.pi
            steps = max(3, int(abs(a1 - a0) / 0.24))
            for t in np.linspace(a0, a1, steps + 1)[1:-1]:
                self.p.append(tuple(mid + rad * np.array([math.cos(t), math.sin(t)])))
        self.p.append((r, y))
        return self

    def curve(self, *pts, n=9):
        """A soft curve through the points."""
        c = smooth_line([self.p[-1], *pts], n, closed=False)
        self.p += [tuple(q) for q in c[1:]] + [tuple(pts[-1])]
        return self

    def eased(self, r):
        """The profile with its sharp corners broken by a small round of size r, as a turner leaves them."""
        p, out = np.array(self.p), [self.p[0]]
        for i in range(1, len(p) - 1):
            a, b = p[i] - p[i - 1], p[i + 1] - p[i]
            la, lb = np.linalg.norm(a), np.linalg.norm(b)
            turn = abs(math.atan2(a[0] * b[1] - a[1] * b[0], a @ b))
            if turn < 0.42 or p[i][0] < 1e-6:
                out.append(tuple(p[i]))
                continue
            c = min(r, la * 0.42, lb * 0.42)
            s, e = p[i] - a / la * c, p[i] + b / lb * c
            for t in (0, 0.33, 0.67, 1):
                out.append(tuple((1 - t) ** 2 * s + 2 * t * (1 - t) * p[i] + t * t * e))
        return np.array(out + [self.p[-1]])


def thinned(p, tol):
    """The profile without the points that make no visible difference (Douglas-Peucker)."""
    keep = np.zeros(len(p), bool)
    keep[[0, -1]] = True
    todo = [(0, len(p) - 1)]
    while todo:
        a, b = todo.pop()
        if b - a < 2:
            continue
        d = p[b] - p[a]
        n = np.linalg.norm(d)
        q = p[a + 1:b] - p[a]
        e = np.abs(q[:, 0] * d[1] - q[:, 1] * d[0]) / n if n > 1e-9 else np.linalg.norm(q, axis=1)
        i = int(e.argmax())
        if e[i] > tol:
            keep[a + 1 + i] = True
            todo += [(a, a + 1 + i), (a + 1 + i, b)]
    return p[keep]


def turn(p, seg):
    """The mesh of a profile, seg points round. The directions come from the profile, so the light runs over it evenly."""
    d = np.diff(p, axis=0)
    ln = np.maximum(np.linalg.norm(d, axis=1), 1e-9)
    n = np.stack([d[:, 1], -d[:, 0]], 1) / ln[:, None]
    # a point takes the direction of both of its sides, unless they meet at a real edge: then it is there twice
    rows = [(p[0], n[0])]
    for i in range(1, len(p) - 1):
        if n[i - 1] @ n[i] > 0.6:
            m = n[i - 1] * ln[i] + n[i] * ln[i - 1]
            rows.append((p[i], m / np.linalg.norm(m)))
        else:
            rows += [(p[i], n[i - 1]), (p[i], n[i])]
    rows.append((p[-1], n[-1]))
    for k in (0, -1):
        if rows[k][0][0] < 1e-6:
            rows[k] = (rows[k][0], np.array([0.0, math.copysign(1, rows[k][1][1] or 1)]))
    v, m, f = [], [], []
    a = np.arange(seg) * 2 * math.pi / seg
    ca, sa = np.cos(a), np.sin(a)
    at = []
    for (r, y), (nr, ny) in rows:
        at.append((len(v), r < 1e-6))
        if r < 1e-6:
            v.append((0, y, 0))
            m.append((0, math.copysign(1, ny or 1), 0))
        else:
            v += list(zip(r * ca, np.full(seg, y), r * sa))
            m += list(zip(nr * ca, np.full(seg, ny), nr * sa))
    for i in range(len(rows) - 1):
        if np.linalg.norm(rows[i][0] - rows[i + 1][0]) < 1e-9:
            continue
        (s, sp), (e, ep) = at[i], at[i + 1]
        for j in range(seg):
            k = (j + 1) % seg
            if sp and not ep:
                f.append((s, e + j, e + k))
            elif ep and not sp:
                f.append((s + j, e, s + k))
            elif not sp:
                f += [(s + j, e + j, s + k), (s + k, e + j, e + k)]
    return np.array(v, float), np.array(m, float), np.array(f, int)


def lathe_solid(p):
    """The same profile as a solid, for the shading of hollows."""
    pts = [tuple(q) for q in p]
    pts += [(-1e-4, pts[-1][1]), (-1e-4, pts[0][1])]
    return lambda q: outline(length(q[:, 0], q[:, 2]), q[:, 1], pts)


# ================================================================ the chisel: a solid becomes a mesh
def slope(f, p, e=1e-4):
    g = np.stack([f(p + d) - f(p - d) for d in np.eye(3) * e], 1)
    return g / np.maximum(np.linalg.norm(g, axis=1), 1e-12)[:, None]


def contour(f, lo, hi, h):
    """Dual contouring: one point per cell that the surface crosses, placed where the surface's planes meet."""
    lo, hi = np.asarray(lo, float), np.asarray(hi, float)
    n = np.ceil((hi - lo) / h).astype(int) + 1
    g = np.stack(np.meshgrid(*(lo[i] + h * np.arange(n[i]) for i in range(3)), indexing="ij"), -1).reshape(-1, 3)
    val = np.concatenate([f(c) for c in np.array_split(g, max(1, len(g) // 60000))]).reshape(n)
    assert (np.concatenate([val[[0, -1]].ravel(), val[:, [0, -1]].ravel(), val[:, :, [0, -1]].ravel()]) > 0).all(), "the box is too small"
    cells = n - 1
    cid = lambda i: (i[:, 0] * cells[1] + i[:, 1]) * cells[2] + i[:, 2]
    total = int(np.prod(cells))
    A, b, mass, cnt = np.zeros((total, 3, 3)), np.zeros((total, 3)), np.zeros((total, 3)), np.zeros(total)
    quads = []
    for ax in range(3):
        a = np.moveaxis(val, ax, 0)
        s0, s1 = a[:-1], a[1:]
        idx = np.argwhere((s0 < 0) != (s1 < 0))
        v0, v1 = s0[tuple(idx.T)], s1[tuple(idx.T)]
        ijk = np.empty_like(idx)
        ijk[:, ax] = idx[:, 0]
        o1, o2 = [i for i in range(3) if i != ax]
        ijk[:, o1], ijk[:, o2] = idx[:, 1], idx[:, 2]
        base, d = lo + ijk * h, np.eye(3)[ax] * h
        t0, t1, f0, f1 = np.zeros(len(idx)), np.ones(len(idx)), v0.copy(), v1.copy()
        for _ in range(7):                                         # where the edge is cut
            t = np.clip(t0 + (t1 - t0) * f0 / (f0 - f1), t0 + 0.02 * (t1 - t0), t1 - 0.02 * (t1 - t0))
            ft = f(base + t[:, None] * d)
            same = (ft < 0) == (f0 < 0)
            t0, f0 = np.where(same, t, t0), np.where(same, ft, f0)
            t1, f1 = np.where(same, t1, t), np.where(same, f1, ft)
        p = base + ((t0 + t1) / 2)[:, None] * d
        m = slope(f, p)
        ring = []
        for u, w in ((-1, -1), (0, -1), (0, 0), (-1, 0)):
            c = ijk.copy()
            c[:, o1] += u
            c[:, o2] += w
            k = cid(c)
            ring.append(k)
            np.add.at(A, k, m[:, :, None] * m[:, None, :])
            np.add.at(b, k, m * (m * p).sum(1)[:, None])
            np.add.at(mass, k, p)
            np.add.at(cnt, k, 1)
        ring = np.stack(ring, 1)
        flip = (v0 < 0) != (ax == 1)
        quads.append(np.where(flip[:, None], ring, ring[:, ::-1]))
    quads = np.concatenate(quads)
    used, inv = np.unique(quads, return_inverse=True)
    quads = inv.reshape(-1, 4)
    mid = mass[used] / cnt[used][:, None]
    lam = 0.04
    rhs = b[used] - (A[used] @ mid[:, :, None])[:, :, 0]
    v = mid + np.linalg.solve(A[used] + lam * np.eye(3), rhs[:, :, None])[:, :, 0]
    cell = np.stack([used // (cells[1] * cells[2]), used // cells[2] % cells[1], used % cells[2]], 1)
    v = np.clip(v, lo + cell * h - 0.1 * h, lo + (cell + 1) * h + 0.1 * h)
    # each quad is cut along its shorter diagonal
    d1 = np.linalg.norm(v[quads[:, 0]] - v[quads[:, 2]], axis=1)
    d2 = np.linalg.norm(v[quads[:, 1]] - v[quads[:, 3]], axis=1)
    tri = np.where((d1 <= d2)[:, None], quads[:, [0, 1, 2, 0, 2, 3]], quads[:, [1, 2, 3, 1, 3, 0]]).reshape(-1, 3)
    return v, tri


def collapse(v, tri, goal):
    """Fewer triangles where the surface is calm: edge collapse with error quadrics (Garland and Heckbert's method)."""
    v = [np.array(q) for q in v]
    faces = [list(map(int, t)) for t in tri]
    alive, near = [True] * len(faces), [set() for _ in v]
    Q = [np.zeros((4, 4)) for _ in v]
    for i, (a, b, c) in enumerate(faces):
        n = np.cross(v[b] - v[a], v[c] - v[a])
        ln = np.linalg.norm(n)
        if ln > 1e-14:
            pl = np.append(n / ln, -(n / ln) @ v[a])
            for k in (a, b, c):
                Q[k] += np.outer(pl, pl) * ln
        for k in (a, b, c):
            near[k].add(i)
    age = [0] * len(v)
    heap = []

    def offer(a, b):
        q = Q[a] + Q[b]
        best = None
        try:
            if abs(np.linalg.det(q[:3, :3])) > 1e-16:
                x = np.linalg.solve(q[:3, :3], -q[:3, 3])
                if np.linalg.norm(x - (v[a] + v[b]) / 2) < np.linalg.norm(v[a] - v[b]):
                    best = x
        except np.linalg.LinAlgError:
            pass
        tries = [best] if best is not None else [(v[a] + v[b]) / 2, v[a], v[b]]
        cost, x = min(((float(np.append(t, 1) @ q @ np.append(t, 1)), tuple(t)) for t in tries))
        heapq.heappush(heap, (cost + 1e-7 * float((v[a] - v[b]) @ (v[a] - v[b])), a, b, age[a], age[b], x))

    seen = set()
    for t in faces:
        for a, b in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])):
            if (min(a, b), max(a, b)) not in seen:
                seen.add((min(a, b), max(a, b)))
                offer(min(a, b), max(a, b))
    left = len(faces)
    while left > goal and heap:
        _, a, b, ga, gb, x = heapq.heappop(heap)
        if age[a] != ga or age[b] != gb or not near[a] or not near[b]:
            continue
        x = np.array(x)
        ra = {k for i in near[a] for k in faces[i]} - {a, b}
        rb = {k for i in near[b] for k in faces[i]} - {a, b}
        if len(ra & rb) != 2:                                      # (this would pinch the surface)
            continue
        ok = True
        for i in near[a] ^ near[b]:
            t = faces[i]
            old = [v[k] for k in t]
            new = [x if k in (a, b) else v[k] for k in t]
            n0, n1 = np.cross(old[1] - old[0], old[2] - old[0]), np.cross(new[1] - new[0], new[2] - new[0])
            l0, l1 = np.linalg.norm(n0), np.linalg.norm(n1)
            longest = max(np.linalg.norm(new[j] - new[j - 1]) for j in range(3))
            if l1 < 1e-12 or n0 @ n1 < 0.35 * l0 * l1 or l1 < 0.04 * longest * longest:
                ok = False
                break
        if not ok:
            continue
        for i in near[a] & near[b]:
            alive[i] = False
            left -= 1
            for k in faces[i]:
                if k not in (a, b):
                    near[k].discard(i)
        near[a] -= near[b] & near[a]
        for i in near[b]:
            if alive[i]:
                faces[i][faces[i].index(b)] = a
                near[a].add(i)
        near[a] = {i for i in near[a] if alive[i]}
        near[b] = set()
        v[a] = x
        Q[a] = Q[a] + Q[b]
        age[a] += 1
        age[b] += 1
        for k in {k for i in near[a] for k in faces[i]} - {a}:
            offer(min(a, k), max(a, k))
    keep = np.array([t for i, t in enumerate(faces) if alive[i]])
    used, inv = np.unique(keep, return_inverse=True)
    return np.array([v[i] for i in used]), inv.reshape(-1, 3)


def sculpt(f, lo, hi, h, goal, crease=0.55):
    """The solid f as a finished mesh of about goal triangles, with directions: soft on curves, crisp at edges."""
    v, tri = contour(f, lo, hi, h)
    if len(tri) > goal:
        v, tri = collapse(v, tri, goal)
    for _ in range(3):                                             # back onto the surface
        g = np.stack([f(v + d) - f(v - d) for d in np.eye(3) * 1e-4], 1) / 2e-4
        step = -f(v)[:, None] * g / np.maximum((g * g).sum(1), 0.05)[:, None]
        ln = np.linalg.norm(step, axis=1)
        v = v + step * np.minimum(1, 0.35 * h / np.maximum(ln, 1e-12))[:, None]
    fn = np.cross(v[tri[:, 1]] - v[tri[:, 0]], v[tri[:, 2]] - v[tri[:, 0]])
    area = np.linalg.norm(fn, axis=1)
    fu = fn / np.maximum(area, 1e-14)[:, None]
    soft = slope(f, v, 0.35 * h)
    near = [[] for _ in v]
    for i, t in enumerate(tri):
        for k in t:
            near[k].append(i)
    pos, nor, faces, made = [], [], np.empty_like(tri), {}
    for i, t in enumerate(tri):
        for j, k in enumerate(t):
            if fu[i] @ soft[k] > 0.86:
                n = soft[k]
            else:
                n = sum((fn[q] for q in near[k] if fu[q] @ fu[i] > crease), np.zeros(3))
                n = n / max(np.linalg.norm(n), 1e-12)
            key = (int(k), *(int(round(c * 40)) for c in n))
            if key not in made:
                made[key] = len(pos)
                pos.append(v[k])
                nor.append(n)
            faces[i, j] = made[key]
    return np.array(pos), np.array(nor), faces


# ================================================================ the men
def foot(R, y=0.0):
    """The base all men share: a plinth with a band, a cushion, and a step to stand the stem on."""
    p = Profile(0, 0).to(R - 0.012, 0).to(R, 0.012).to(R, 0.062).to(R - 0.016, 0.074).to(R - 0.016, 0.084)
    p.to(R - 0.062, 0.168, 0.62).to(R - 0.078, 0.172).to(R - 0.078, 0.19)
    return p


def collar(p, r, wide, y, thick):
    """A ring round the stem at height y."""
    return p.to(r, y).to(wide, y + thick * 0.28, -0.22).to(wide, y + thick * 0.72, 0.85).to(r * 0.98, y + thick, -0.22)


def pawn():
    p = foot(0.272)
    p.curve((0.128, 0.285), (0.088, 0.405), (0.08, 0.485))
    collar(p, 0.082, 0.148, 0.49, 0.062)
    a = math.radians(-60)
    p.to(0.147 * math.cos(a), 0.683 + 0.147 * math.sin(a), -0.1).to(0, 0.83, math.tan(math.radians(150) / 4))
    return [("turn", p, 0.007)], []


def rook():
    p = foot(0.328)
    p.curve((0.2, 0.3), (0.172, 0.45), (0.166, 0.6))
    collar(p, 0.166, 0.212, 0.6, 0.05)
    p.to(0.17, 0.672).to(0.236, 0.756, -0.3).to(0.236, 0.785).to(0, 0.785)

    def crown(q):
        r = length(q[:, 0], q[:, 2])
        wall = smax(smax(r - 0.25, 0.168 - r, 0.012), np.abs(q[:, 1] - 0.88) - 0.108, 0.014)
        floor = smax(r - 0.2, np.abs(q[:, 1] - 0.815) - 0.043, 0.01)
        a = np.arctan2(q[:, 2], q[:, 0])
        a = (a + math.pi / 6) % (math.pi / 3) - math.pi / 6                       # six cuts
        cut = smax(np.abs(r * np.sin(a)) - 0.034, 0.9 - q[:, 1], 0.012)
        cut = np.maximum(cut, -r * np.cos(a))
        return smin(smax(wall, -cut, 0.012), floor, 0.008)
    return [("turn", p, 0.007)], [(crown, (-0.29, 0.74, -0.29), (0.29, 1.03, 0.29), 0.0125, 3000)]


def bishop():
    p = foot(0.306)
    p.curve((0.158, 0.3), (0.102, 0.46), (0.088, 0.63))
    collar(p, 0.088, 0.172, 0.635, 0.056)
    collar(p, 0.09, 0.128, 0.697, 0.042)
    p.to(0.084, 0.752).to(0.084, 0.79).to(0, 0.79)
    line = smooth_line([(0.0, 0.752, 1), (0.086, 0.752, 1), (0.138, 0.82), (0.152, 0.893), (0.13, 0.985), (0.078, 1.072), (0.032, 1.118), (0.0, 1.122, 1)], 9, closed=False)
    full = np.concatenate([line, [(0, 1.122)], line[::-1] * (-1, 1)])

    def head(q):
        r = length(q[:, 0], q[:, 2])
        body = outline(r, q[:, 1], full)
        t = turned(q - np.array([0.056, 1.0, 0]), "z", 33)
        cut = smax(np.abs(t[:, 0]) - 0.0125, -0.105 - t[:, 1], 0.006)             # the slanting cut of the mitre
        body = smax(body, -cut, 0.008)
        return smin(body, ball(q, (0, 1.153, 0), 0.043), 0.012)
    return [("turn", p, 0.007)], [(head, (-0.18, 0.73, -0.18), (0.18, 1.22, 0.18), 0.0105, 3400)]


def queen():
    p = foot(0.344)
    p.curve((0.186, 0.31), (0.118, 0.52), (0.1, 0.83))
    collar(p, 0.1, 0.196, 0.835, 0.06)
    collar(p, 0.104, 0.15, 0.903, 0.046)
    p.to(0.098, 0.962).to(0.098, 0.985).to(0, 0.985)
    cup = smooth_line([(0, 0.955, 1), (0.1, 0.955, 1), (0.122, 1.05), (0.166, 1.155), (0.232, 1.272, 1), (0.204, 1.278, 1), (0.15, 1.2), (0, 1.17, 1)], 8, closed=False)
    full = np.concatenate([cup, cup[::-1] * (-1, 1)])
    dome = smooth_line([(0, 1.12, 1), (0.126, 1.12, 1), (0.146, 1.2, 1), (0.122, 1.262), (0.062, 1.312), (0.034, 1.335), (0, 1.336, 1)], 8, closed=False)
    dfull = np.concatenate([dome, dome[::-1] * (-1, 1)])

    def head(q):
        r = length(q[:, 0], q[:, 2])
        a = np.arctan2(q[:, 2], q[:, 0])
        w = 2 * math.pi / 10
        a = (a + w / 2) % w - w / 2                                              # ten points round the coronet
        tilt = r * np.cos(a) - 0.218
        scoop = length(r * np.sin(a), (q[:, 1] - 1.296 - 0.12 * tilt) * 0.92) - 0.0475
        rim = smax(outline(r, q[:, 1], full), -np.maximum(scoop, -tilt - 0.09), 0.01)
        out = smin(rim, outline(r, q[:, 1], dfull), 0.01)
        return smin(out, ball(q, (0, 1.372, 0), 0.052), 0.012)
    return [("turn", p, 0.007)], [(head, (-0.26, 0.93, -0.26), (0.26, 1.45, 0.26), 0.0115, 6400)]


def king():
    p = foot(0.356)
    p.curve((0.2, 0.32), (0.128, 0.56), (0.11, 0.93))
    collar(p, 0.11, 0.21, 0.935, 0.064)
    collar(p, 0.114, 0.162, 1.007, 0.048)
    p.to(0.108, 1.07)
    p.curve((0.124, 1.16), (0.158, 1.27), (0.196, 1.358))
    p.to(0.204, 1.366, 0.5).to(0.204, 1.392).to(0.19, 1.402, 0.4)
    p.curve((0.15, 1.436), (0.08, 1.462), (0.046, 1.482))
    p.to(0.058, 1.49, 0.6).to(0.058, 1.506, 0.8).to(0, 1.52)

    def cross(q):
        x, y, z = np.abs(q[:, 0]), q[:, 1] - 1.63, np.abs(q[:, 2])
        flare = lambda along, side: smax(side - (0.02 + 0.3 * np.maximum(along, 0) ** 1.35), np.abs(along) - 0.103, 0.008)
        up = flare(np.abs(y), x)
        wide = flare(x, np.abs(y))
        face = np.minimum(up, wide)
        foot_ = smax(x - 0.026, np.abs(q[:, 1] - 1.53) - 0.045, 0.006)
        face = smin(face, foot_, 0.012)
        return smax(face * 0.92, z - 0.03 - 0.03 * length(x, y), 0.013)
    return [("turn", p, 0.007)], [(cross, (-0.15, 1.46, -0.09), (0.15, 1.77, 0.09), 0.0085, 1500)]


HORSE = [  # the outline of the knight from the side: up the chest, round the head, down the mane
    (0.205, 0.17, 1), (0.212, 0.26), (0.185, 0.36), (0.128, 0.455), (0.092, 0.545), (0.094, 0.615), (0.126, 0.648),
    (0.172, 0.628), (0.214, 0.594), (0.262, 0.578), (0.304, 0.592), (0.324, 0.632), (0.322, 0.684), (0.296, 0.738),
    (0.248, 0.808), (0.2, 0.888), (0.152, 0.958), (0.112, 1.0), (0.066, 1.028), (0.0, 1.02), (-0.082, 0.972),
    (-0.158, 0.886), (-0.212, 0.77), (-0.238, 0.63), (-0.236, 0.48), (-0.222, 0.34), (-0.214, 0.24), (-0.212, 0.17, 1)]


def knight():
    p = foot(0.322)
    p.to(0.236, 0.2, 0.3).to(0.0, 0.2)
    side = smooth_line(HORSE, 9)
    crest = np.array([(0.066, 1.028), (0.0, 1.02), (-0.082, 0.972), (-0.158, 0.886), (-0.212, 0.77), (-0.238, 0.63), (-0.236, 0.48), (-0.222, 0.34), (-0.212, 0.17)])
    crest = smooth_line([tuple(c) for c in crest], 8, closed=False)
    arc = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(crest, axis=0), axis=1))])

    def thick(x, y):
        """Half the width of the horse at each place: a broad chest, a slimmer neck, full cheeks, a fine muzzle."""
        neck = np.interp(y, [0.17, 0.3, 0.45, 0.6, 0.78, 0.9, 1.03], [0.196, 0.172, 0.146, 0.128, 0.114, 0.098, 0.074])
        head = np.interp(x, [-0.06, 0.05, 0.14, 0.22, 0.29, 0.33], [0.114, 0.12, 0.106, 0.082, 0.077, 0.068])
        t = np.clip((x * 0.75 + (y - 0.62) * 0.5 - 0.02) / 0.12, 0, 1)
        t = t * t * (3 - 2 * t) * np.clip((y - 0.5) / 0.08, 0, 1)
        return neck * (1 - t) + head * t

    def horse(q):
        x, y, z = q[:, 0], q[:, 1], np.abs(q[:, 2])
        d = outline(x, y, side)
        w = thick(x, y)
        # the flat of the side runs out to the outline in a full round
        rad = w * 0.93
        a, b = d + rad, z - (w - rad)
        body = np.minimum(np.maximum(a, b), 0) + length(np.maximum(a, 0), np.maximum(b, 0)) - rad
        m = np.stack([x, y, z], 1)
        # the cheek, and the hollow in front of it
        body = smin(body, ball(m, (0.108, 0.738, 0.046), (0.092, 0.098, 0.077)), 0.028)
        body = smax(body, -ball(m, (0.222, 0.722, 0.122), (0.066, 0.034, 0.048)), 0.03)
        body = smax(body, -ball(m, (0.066, 0.59, 0.158), (0.05, 0.09, 0.05)), 0.04)
        # the brow, the eye in its socket, the lids
        body = smin(body, bone(m, (0.106, 0.902, 0.076), (0.172, 0.85, 0.078), 0.021, 0.014), 0.02)
        body = smax(body, -ball(m, (0.152, 0.836, 0.108), (0.036, 0.024, 0.026)), 0.012)
        body = smin(body, ball(m, (0.149, 0.837, 0.083), 0.0195), 0.004)
        # the muzzle: a flared nostril, the line of the mouth, the edge of the jaw
        body = smin(body, ball(m, (0.286, 0.668, 0.05), (0.034, 0.03, 0.03)), 0.022)
        cutin = lambda pts, wide, deep: deep * np.exp(-(track(x, y, smooth_line(pts, 6, closed=False))[0] / wide) ** 2)
        side_ = np.clip((z - 0.012) / 0.02, 0, 1)
        body = body + side_ * cutin([(0.345, 0.622), (0.298, 0.63), (0.258, 0.642), (0.226, 0.664)], 0.0075, 0.0125)
        body = body + side_ * cutin([(0.302, 0.664), (0.29, 0.678), (0.274, 0.677)], 0.009, 0.0135)
        body = body + side_ * cutin([(0.142, 0.652), (0.176, 0.676), (0.198, 0.72), (0.196, 0.77), (0.17, 0.806)], 0.012, 0.0062)
        # muscles of the neck: one long hollow from behind the jaw to the chest
        body = body + side_ * cutin([(0.03, 0.7), (0.0, 0.56), (0.012, 0.42), (0.06, 0.3)], 0.034, 0.0085)
        # the mane: locks that fall back and down from the crest, cut into a raised band
        k, s = track(x, y, crest)
        wave = (s + k * 0.85) / 0.083
        lock = np.abs(np.sin(math.pi * wave))
        reach = 0.104 + 0.014 * np.abs(np.sin(math.pi * wave * 0.5 + 0.6)) - 0.02 * np.clip((0.35 - y) / 0.15, 0, 1)
        on = np.clip((reach - k) / 0.02, 0, 1)
        on = on * on * (3 - 2 * on) * np.clip((s - 0.05) / 0.05, 0, 1) * np.clip((arc[-1] - s) / 0.05, 0, 1)
        body = body - on * (0.0035 + 0.0145 * np.power(lock * lock + 1e-6, 0.36))
        # the forelock between the ears
        body = smin(body, bone(m, (0.074, 1.012, 0.0), (0.158, 0.93, 0.0), 0.024, 0.011), 0.014)
        # the ears: two leaves, pricked forward, hollow in front
        e = turned(turned(m - np.array([0.044, 1.012, 0.046]), "x", -10), "z", 12)
        ear = smin(bone(e, (0, -0.01, 0), (0.004, 0.05, 0), 0.03, 0.026), bone(e, (0.004, 0.05, 0), (0.016, 0.112, 0), 0.026, 0.005), 0.01)
        ear = smax(ear, -ball(e, (0.034, 0.046, 0.004), (0.022, 0.052, 0.0145)), 0.006)
        body = smin(body, ear, 0.014)
        # the neck flows out into the round it stands on
        r = length(x, q[:, 2])
        body = smin(body, smax(r - 0.226, y - 0.205, 0.012), 0.045)
        return smax(body, 0.172 - y, 0.004)
    return [("turn", p, 0.007)], [(horse, (-0.3, 0.15, -0.24), (0.38, 1.17, 0.24), 0.0092, 12500)]


def elephant():
    """Chaturanga's elephant: a round body on four legs, big ears, the trunk curled down in front."""
    p = foot(0.316)
    p.to(0.232, 0.2, 0.3).to(0.0, 0.2)

    def beast(q):
        m = np.stack([q[:, 0], q[:, 1], np.abs(q[:, 2])], 1)
        x, y, z = m.T
        f = ball(m, (-0.045, 0.5, 0), (0.205, 0.17, 0.158))
        for lx in (-0.145, 0.07):
            f = smin(f, bone(m, (lx, 0.19, 0.085), (lx, 0.42, 0.08), 0.066, 0.07), 0.035)
        f = smin(f, ball(m, (0.148, 0.655, 0), (0.118, 0.13, 0.108)), 0.05)
        f = smin(f, ball(m, (0.128, 0.742, 0.036), (0.07, 0.056, 0.05)), 0.03)
        trunk = [(0.225, 0.63), (0.272, 0.53), (0.282, 0.42), (0.262, 0.32), (0.272, 0.262), (0.306, 0.25)]
        c = smooth_line(trunk, 5, closed=False)
        g = np.full(x.shape, 1e9)
        for i, (a, b) in enumerate(zip(c[:-1], c[1:])):
            t0, t1 = i / (len(c) - 1), (i + 1) / (len(c) - 1)
            g = np.minimum(g, bone(m, (*a, 0), (*b, 0), 0.056 - 0.03 * t0, 0.056 - 0.03 * t1))
        g = g + 0.0022 * np.cos(y * 210)
        f = smin(f, g, 0.03)
        e = turned(m - np.array([0.098, 0.64, 0.112]), "y", 24)
        ear = smax(length(e[:, 0] / 1.0, (e[:, 1] + 0.012) / 1.22) - 0.108, np.abs(e[:, 2] - 1.6 * (e[:, 0] ** 2 + e[:, 1] ** 2)) - 0.0115, 0.01)
        f = smin(f, ear, 0.012)
        f = smin(f, bone(m, (0.222, 0.566, 0.06), (0.324, 0.52, 0.074), 0.019, 0.008), 0.01)
        f = smax(f, -ball(m, (0.236, 0.692, 0.086), 0.015), 0.006)
        f = smin(f, ball(m, (0.232, 0.692, 0.077), 0.0125), 0.002)
        f = smin(f, bone(m, (-0.243, 0.55, 0), (-0.268, 0.37, 0), 0.015, 0.012), 0.012)
        # a saddle cloth
        cloth = np.clip((0.013 - np.abs(np.maximum(np.abs(x + 0.045) - 0.1, 0.44 - y))) / 0.01, 0, 1)
        f = f - 0.0065 * np.clip((0.1 - np.abs(x + 0.045)) / 0.012, 0, 1) * np.clip((y - 0.44) / 0.012, 0, 1) - 0.004 * cloth * np.clip((y - 0.43) / 0.01, 0, 1)
        return smax(f, 0.172 - y, 0.004)
    return [("turn", p, 0.007)], [(beast, (-0.31, 0.15, -0.28), (0.36, 0.85, 0.28), 0.0102, 9000)]


def counsellor():
    """Chaturanga's counsellor: a slim queen without a coronet, a turban with a jewel."""
    p = foot(0.306)
    p.curve((0.16, 0.3), (0.106, 0.45), (0.092, 0.66))
    collar(p, 0.092, 0.17, 0.665, 0.056)
    p.to(0.086, 0.74).to(0.086, 0.76).to(0, 0.76)

    def head(q):
        r = length(q[:, 0], q[:, 2])
        a = np.arctan2(q[:, 2], q[:, 0])
        f = smin(length(r, q[:, 1] - 0.742) - 0.094, ball(q, (0, 0.8, 0), 0.098), 0.02)
        swirl = np.abs(np.sin(4 * a + (q[:, 1] - 0.9) * 22))
        wrap = ball(q, (0, 0.905, 0), (0.158, 0.098, 0.158)) - 0.009 * np.sqrt(swirl) * np.clip((r - 0.03) / 0.05, 0, 1)
        f = smin(f, wrap, 0.012)
        f = smin(f, smax(length(r / 0.05, (q[:, 1] - 1.0) / 0.055) * 0.05 - 0.05, 0.98 - q[:, 1], 0.004), 0.012)
        return smin(f, ball(q, (0, 1.066, 0), (0.026, 0.036, 0.026)), 0.008)
    return [("turn", p, 0.007)], [(head, (-0.19, 0.63, -0.19), (0.19, 1.13, 0.19), 0.0108, 5200)]


def duck():
    """The duck of Duck Chess: a bath toy. The beak and the eyes are pieces of their own, so they can have their own colour."""
    def body(q):
        m = np.stack([q[:, 0], q[:, 1], np.abs(q[:, 2])], 1)
        f = ball(m, (-0.02, 0.2, 0), (0.3, 0.2, 0.225))
        f = smin(f, bone(m, (-0.22, 0.26, 0), (-0.335, 0.385, 0), 0.085, 0.022), 0.07)
        f = smin(f, ball(m, (0.125, 0.475, 0), 0.158), 0.075)
        w = turned(m - np.array([-0.055, 0.235, 0.212]), "z", 14)
        f = smin(f, ball(w, (0, 0, 0), (0.158, 0.088, 0.04)), 0.014)
        return smax(f, 0.004 - q[:, 1], 0.02)

    def beak(q):
        m = np.stack([q[:, 0], q[:, 1], np.abs(q[:, 2])], 1)
        x = m[:, 0]
        top = ball(m, (0.29, 0.466 + 0.0, 0), (0.092, 0.028, 0.072)) - 0.0 * x
        low = ball(m, (0.276, 0.434, 0), (0.072, 0.02, 0.056))
        return smin(top, low, 0.006)

    def eyes(q):
        m = np.stack([q[:, 0], q[:, 1], np.abs(q[:, 2])], 1)
        return ball(m, (0.222, 0.532, 0.101), 0.0265)
    return [], [(body, (-0.4, -0.02, -0.29), (0.31, 0.67, 0.29), 0.0125, 4600), (beak, (0.17, 0.39, -0.1), (0.41, 0.52, 0.1), 0.0085, 900),
                (eyes, (0.17, 0.48, -0.15), (0.27, 0.58, 0.15), 0.0085, 420)]


MEN = {"P": pawn, "N": knight, "B": bishop, "R": rook, "Q": queen, "K": king, "A": elephant, "F": counsellor, "duck": duck}


# ================================================================ how much sky each point sees
def openness(v, n, solid):
    """Walks out from every point in 26 directions of its half of the sky; the ground counts too, a little."""
    i = np.arange(26) + 0.5
    up, turn_ = 1 - i / 26 * 0.96, i * math.pi * (3 - math.sqrt(5))
    r = np.sqrt(1 - up * up)
    t = np.where(np.abs(n[:, :1]) > 0.8, np.array([[0, 1.0, 0]]), np.array([[1.0, 0, 0]]))
    t = np.cross(n, t)
    t /= np.linalg.norm(t, axis=1)[:, None]
    b = np.cross(n, t)
    got = np.zeros(len(v))
    for j in range(26):
        d = t * (r[j] * math.cos(turn_[j])) + b * (r[j] * math.sin(turn_[j])) + n * up[j]
        free = np.ones(len(v))
        for s in (0.012, 0.028, 0.055, 0.1, 0.17, 0.27):
            q = v + n * 0.004 + d * s
            free = np.minimum(free, np.clip(0.5 + solid(q) / (0.5 * s), 0, 1))
            free = np.minimum(free, np.where(q[:, 1] < 0, 0.45, 1))
        got += free * up[j]
    return got / up.sum()


def finish(name, level):
    """One piece at one level of detail: (points, directions, openness, triangles, parts)."""
    lathes, solids = MEN[name]()
    ps, ns, fs, solidf, parts, n0 = [], [], [], [], [], 0
    first = 0
    for _, prof, ease in lathes:
        p = prof.eased(ease)
        solidf.append(lathe_solid(p))
        p = thinned(p, 0.0007 if level == 0 else 0.0028)
        v, n, f = turn(p, 48 if level == 0 else 26)
        ps.append(v), ns.append(n), fs.append(f + n0)
        n0 += len(v)
    if fs:
        first = sum(len(f) for f in fs)
        parts.append([0, first])
    for f, lo, hi, h, goal in solids:
        v, n, tri = sculpt(f, lo, hi, h, goal if level == 0 else int(goal * 0.24))
        solidf.append(f)
        ps.append(v), ns.append(n), fs.append(tri + n0)
        n0 += len(v)
        parts.append([first, len(tri)])
        first += len(tri)
    v, n, f = np.concatenate(ps), np.concatenate(ns), np.concatenate(fs)
    solid = lambda q: np.min([g(q) for g in solidf], 0)
    # every triangle must look outwards
    fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    wrong = (fn * (n[f[:, 0]] + n[f[:, 1]] + n[f[:, 2]])).sum(1) < 0
    f[wrong] = f[wrong][:, ::-1]
    return v, n, openness(v, n, solid), f, parts, float(wrong.mean())


def one(job):
    """One piece at one size, ready for the file (runs in a process of its own)."""
    name, level = job
    t = time.time()
    v, n, sky, f, parts, wrong = finish(name, level)
    assert len(v) < 65536
    pt = np.zeros(len(v), dtype=[("p", "<i2", 3), ("s", "u1"), ("_", "u1"), ("n", "i1", 3), ("__", "i1")])
    pt["p"] = np.round(v * 16000)
    pt["s"] = np.round(np.clip(sky, 0, 1) * 255)
    pt["n"] = np.round(np.clip(n, -1, 1) * 127)
    info = {"points": len(v), "count": int(f.size), "parts": [[a * 3, b * 3] for a, b in parts],
            "high": round(float(v[:, 1].max()), 4), "wide": round(float(np.hypot(v[:, 0], v[:, 2]).max()), 4)}
    print(f"{name:5} {'fine ' if level == 0 else 'light'} {len(v):6} points {len(f):6} triangles, turned round {wrong:.1%}, {time.time() - t:.1f} s", flush=True)
    return job, (info, pt.tobytes(), f.astype("<u2").tobytes())


def main(names):
    made = {}
    if names and os.path.isfile(OUT):                              # only some men: keep the others as they are
        with open(OUT, "rb") as fh:
            raw = fh.read()
        ln = struct.unpack_from("<I", raw, 4)[0]
        body = raw[8 + ln:]
        for k, sizes in json.loads(raw[8:8 + ln])["men"].items():
            for level, s in enumerate(sizes):
                made[k, level] = (s, body[s["at"]:s["at"] + s["points"] * 12], body[s["tri"]:s["tri"] + s["count"] * 2])
    jobs = [(k, level) for k in (names or MEN) for level in (0, 1)]
    with ProcessPoolExecutor(min(6, os.cpu_count() or 1)) as pool:
        made.update(pool.map(one, jobs))
    men, blob = {}, bytearray()
    for name in MEN:
        for level in (0, 1):
            if (name, level) not in made:
                continue
            info, a, b = made[name, level]
            info = dict(info, at=len(blob), tri=len(blob) + len(a))
            blob += a + b
            blob += b"\0" * (-len(blob) % 4)
            men.setdefault(name, []).append(info)
    head = json.dumps({"scale": 16000, "men": men}, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    with open(OUT, "wb") as fh:
        fh.write(b"MEN1" + struct.pack("<I", len(head)) + head + blob)
    print(f"{OUT}: {os.path.getsize(OUT) / 1024:.0f} KB")


if __name__ == "__main__":
    main(sys.argv[1:])
