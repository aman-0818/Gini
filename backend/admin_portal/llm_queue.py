import queue
import threading
from django.conf import settings


class QueueTask:
    def __init__(self, func, args, kwargs):
        self.func = func
        self.args = args
        self.kwargs = kwargs
        self.event = threading.Event()
        self.result = None
        self.error = None

    def run(self):
        try:
            self.result = self.func(*self.args, **self.kwargs)
        except Exception as exc:
            self.error = exc
        finally:
            self.event.set()


class LLMRequestQueue:
    def __init__(self):
        # Enforce a sensible minimum concurrency so requests don't serialize
        # even if an environment override sets a very low value.
        configured = getattr(settings, 'QUEUE_CONCURRENCY', 5)
        self.concurrency = max(5, int(configured or 0))
        # Respect configured max size; default to 100 if not set
        configured_max = getattr(settings, 'QUEUE_MAX_SIZE', None)
        if configured_max is None:
            self.max_size = 100
        else:
            # allow 0 (unlimited) or any positive int
            self.max_size = int(configured_max)
        self.queue = queue.Queue(maxsize=self.max_size or 0)
        self._started = False
        self._lock = threading.Lock()

    def _start_workers(self):
        with self._lock:
            if self._started or self.concurrency <= 0:
                return
            for _ in range(self.concurrency):
                worker = threading.Thread(target=self._worker, daemon=True)
                worker.start()
            self._started = True

    def _worker(self):
        while True:
            task = self.queue.get()
            task.run()
            self.queue.task_done()

    def submit(self, func, *args, **kwargs):
        if self.concurrency <= 0:
            return func(*args, **kwargs)

        self._start_workers()
        task = QueueTask(func, args, kwargs)
        if self.max_size and self.queue.full():
            raise RuntimeError('LLM request queue is full')
        self.queue.put(task)
        # Wait for task with timeout (150s for large models like llama3)
        if not task.event.wait(timeout=150):
            raise RuntimeError('LLM request timed out after 150 seconds')
        if task.error:
            raise task.error
        return task.result


llm_request_queue = LLMRequestQueue()
