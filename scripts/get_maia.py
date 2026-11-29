"""
Download Maia's nine human-move networks (1100-1900, about 1.3 MB each) into models/maia/.
They power analysis' "Move for a rating" (engine/maia.py). Maia: github.com/CSSLab/maia-chess, GPL-3.0.

  python scripts/get_maia.py
"""
import os
import sys
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engine import maia                                   # noqa: E402


def main():
    os.makedirs(maia.DIR, exist_ok=True)
    for r in maia.RATINGS:
        dst = maia.path_for(r)
        if os.path.exists(dst):
            print(f"maia-{r}: already there")
            continue
        tmp = dst + ".part"
        urllib.request.urlretrieve(maia.URL.format(r), tmp)
        maia.Net(tmp)                                     # check it reads before keeping it
        os.replace(tmp, dst)
        print(f"maia-{r}: {os.path.getsize(dst) // 1024} KB")


if __name__ == "__main__":
    main()
