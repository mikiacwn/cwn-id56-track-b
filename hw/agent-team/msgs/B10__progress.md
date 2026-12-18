## B10 progress
- read docs/board/answer.py · plan: ai/train/{common.py,prepare_data.py,train_lora.py,prompt.md} + ai/eval/eval_val.py
- done: common.py · prepare_data.py · prompt.md · train_lora.py · ai/eval/eval_val.py
- py_compile OK · all 3 --dry-run OK (no torch import) · eval_val end-to-end vs fake server OK
- train_lora full flow tested on CPU with tiny random Qwen3-VL (transformers 5.x): train → time-stop → val → save → select → tar → model-card OK · DDP path not tested (no GPU)
