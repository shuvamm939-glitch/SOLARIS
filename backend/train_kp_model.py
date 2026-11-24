"""CLI trainer: python -m backend.train_kp_model [--refresh-history]."""

import argparse
import json
import sys

from backend.kp_model import train_model


def main() -> int:
    parser = argparse.ArgumentParser(description="Train and validate the SOLARIS 3-hour Kp model from GFZ history.")
    parser.add_argument("--refresh-history", action="store_true", help="Download the GFZ archive even if a local copy is recent.")
    args = parser.parse_args()
    try:
        result = train_model(force_download=args.refresh_history, progress=lambda message: print(message, flush=True))
    except Exception as exc:
        print(f"Training failed: {exc}", file=sys.stderr)
        return 1
    print(json.dumps({key: value for key, value in result.items() if key != "coefficients"}, indent=2))
    return 0 if result["activated"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
