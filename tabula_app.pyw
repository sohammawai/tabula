"""Tabula as a desktop app: see desktop/app.py. The desktop shortcut starts this file."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from desktop.app import main   # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
