# B12 progress
- done: ai/eval/eval_hidden.py · ai/loadgen/loadgen.py · ai/loadgen/failover.py · dashboard/{index.html,server.py,remote_agent.py,capture.py,README.md}
- checks: py_compile OK · loadgen --self-test OK · failover --self-test OK · eval_hidden --dry-run OK · benchmark + failover end-to-end against the local SSE mock OK
- not done: no visual check of the dashboard (no browser in this container) · nothing run against real vLLM/NGINX
