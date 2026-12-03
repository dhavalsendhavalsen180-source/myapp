
import os
import json
import time
import eventlet

# Project root directory
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

EDITOR_TEMP_DIR = os.path.join(BASE_DIR, "static", "editor_temp")
QUEUE_FILE = os.path.join(BASE_DIR, "editor_temp_cleanup.json")

_lock = eventlet.semaphore.Semaphore(1)
_worker_started = False


def _read_queue():
    try:
        with open(QUEUE_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)

        if isinstance(data, list):
            return data

        return None

    except FileNotFoundError:
        return []

    except Exception as e:
        print("Editor cleanup queue read error:", e)
        return None


def _write_queue(items):
    temp_file = QUEUE_FILE + ".tmp"

    with open(temp_file, "w", encoding="utf-8") as f:
        json.dump(items, f)

    os.replace(temp_file, QUEUE_FILE)


def schedule_editor_temp_cleanup(filename):
    if not filename or os.path.basename(filename) != filename:
        return False

    try:
        with _lock:
            items = _read_queue()

            if items is None:
                return False

            items = [
                item for item in items
                if isinstance(item, dict)
                and item.get("filename") != filename
            ]

            items.append({
                "filename": filename,
                "delete_at": time.time() + 300
            })

            _write_queue(items)

        start_editor_temp_cleanup_worker()
        return True

    except Exception as e:
        print("Editor cleanup schedule error:", e)
        return False


def _cleanup_worker():
    while True:
        try:
            with _lock:
                items = _read_queue()

                if items is not None:
                    remaining = []
                    now = time.time()

                    for item in items:
                        if not isinstance(item, dict):
                            continue

                        filename = item.get("filename")
                        delete_at = item.get("delete_at")

                        if (
                            not isinstance(filename, str)
                            or not filename
                            or os.path.basename(filename) != filename
                            or not isinstance(delete_at, (int, float))
                        ):
                            continue

                        if delete_at <= now:
                            file_path = os.path.abspath(
                                os.path.join(EDITOR_TEMP_DIR, filename)
                            )

                            if (
                                os.path.dirname(file_path)
                                == os.path.abspath(EDITOR_TEMP_DIR)
                            ):
                                if os.path.isfile(file_path):
                                    os.remove(file_path)
                        else:
                            remaining.append(item)

                    _write_queue(remaining)

        except Exception as e:
            print("Editor cleanup worker error:", e)

        eventlet.sleep(10)


def start_editor_temp_cleanup_worker():
    global _worker_started

    with _lock:
        if _worker_started:
            return

        _worker_started = True
        eventlet.spawn(_cleanup_worker)
