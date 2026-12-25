#!/usr/bin/env python3
"""Wait for T3 runs and their background work to settle without writing to the live database."""
import argparse
from contextlib import closing
from pathlib import Path
import sqlite3
import time

TERMINAL = ('completed', 'failed', 'cancelled', 'interrupted', 'rolled_back')

# Commands and subagents outlive their run, and a restart kills them. PR watches survive one.
BACKGROUND_WORK = """
SELECT count(*) FROM orchestration_v2_projection_provider_threads AS thread,
  json_each(thread.payload_json, '$.pendingBackgroundTasks') AS task
WHERE json_extract(task.value, '$.taskId') NOT LIKE 'pull-request-watch:%'
"""

def active_work(database):
    with closing(sqlite3.connect(database.resolve().as_uri() + '?mode=ro', uri=True, timeout=5)) as conn:
        conn.execute('PRAGMA query_only=ON')
        runs = conn.execute(
            'SELECT count(*) FROM orchestration_v2_projection_runs WHERE status NOT IN (?,?,?,?,?)',
            TERMINAL,
        ).fetchone()[0]
        return runs, conn.execute(BACKGROUND_WORK).fetchone()[0]

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('database', type=Path)
    parser.add_argument('--quiet-seconds', type=float, default=30)
    args = parser.parse_args()
    quiet_since = None
    last_count = None
    last_error = None
    while True:
        try:
            count = active_work(args.database)
        except sqlite3.Error as error:
            # A failed read cannot establish that agents are idle.
            quiet_since = None
            last_count = None
            if str(error) != last_error:
                print(f'Cannot read T3 agent activity; waiting: {error}', flush=True)
                last_error = str(error)
            time.sleep(10)
            continue
        if last_error is not None:
            print('T3 agent activity database is readable again.', flush=True)
            last_error = None
        if count != last_count:
            print(f'Waiting for T3 agents to become idle: {count[0]} active runs, {count[1]} background tasks', flush=True)
            last_count = count
        if any(count):
            quiet_since = None
        elif quiet_since is None:
            quiet_since = time.monotonic()
        if quiet_since is not None and time.monotonic() - quiet_since >= args.quiet_seconds:
            return
        time.sleep(10)

if __name__ == '__main__':
    main()
