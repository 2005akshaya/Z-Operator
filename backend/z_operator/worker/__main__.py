"""Module entry point for `python -m z_operator.worker`."""
from __future__ import annotations

import sys

from z_operator.worker.cli import main

if __name__ == "__main__":
    sys.exit(main())
