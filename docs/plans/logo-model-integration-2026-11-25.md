# Local custom logo adapter — 25 November 2026

## Latest clarification: a SMALL local specialist on this machine

The user further clarified that local inference is acceptable/desirable provided the specialist is small enough for this laptop and independent of FRIDAY's main assistant. This supersedes API-only as a global constraint; it does not revive the withdrawn full Qwen2.5-VL-3B Transformers installation. Current request is model recommendation, not another automatic large installation or retraining run.

Hardware inspected: MX250, 2 GB VRAM; approximately16 GB RAM, but only~3 GB physical free and~2 GB commit headroom at inspection. Recommended first benchmark: Qwen2.5-Coder-1.5B-Instruct in Q4_K_M, official file1.12GB (file size is NOT measured inference RAM). Text-only: reuse the1,267 text→SVG examples after processor/training-format adaptation, train a fresh adapter on Kaggle, then export/quantize for local inference. Do not claim image→SVG support for this model or transfer the existing Qwen2.5-VL LoRA.

Non-Qwen/vision alternative: HuggingFaceTB/SmolVLM-500M-Instruct, Apache-2.0; model card reports1.23GB GPU RAM for one-image inference in its reference setup, not a benchmark on this MX250. Supports image+text inputs/text output and task fine-tuning; SVG code generation quality on these examples is unverified. Default recommendation remains the coder for text→SVG, with a real local quality/memory/latency benchmark before training or declaring it suitable for professional output.

Proposed modular use: chosen assistant→FRIDAY logo tool→small local specialist→checked SVG→explicit canvas acceptance. Main assistant does not load the specialist's weights. No new model/runtime is currently installed or running, and no paid API request has been made.

Additional primary references checked:
- https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct
- https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF/tree/main
- https://huggingface.co/HuggingFaceTB/SmolVLM-500M-Instruct

## Superseded by API-only direction

The user clarified: no SLM/LLM loaded on the device; use a remote API. They suggested api.xingchiapi.com / exact unverified alias gpt6.1sol, then asked for an alternative trainable on the same data and usable alongside any assistant. Current work is architectural recommendation, not a license to deploy or train again. An adapter is base-specific, but a hosted logo service can already be called by any FRIDAY provider. A GPT API cannot load a Qwen LoRA; that does not prevent GPT from requesting a logo from a separate Qwen service.

Actual outcome: adapter/dataset integrity inspection completed; 696 adapter tensors (504 language / 192 vision), 1,267 text examples + 1,267 image examples, 1,267 unique SVG targets. Exact recovered system prompt, archive hashes and output size statistics are in scratch/logo-model-2026-11-25/inspection.json. No archive code was executed and no retraining occurred.

Local prototype: six stdlib checks passed after a Windows ZIP-name fixture correction. Optional pip setup was stopped at the user's clarification (owned Python PIDs13836/26232/1672/26464 verified gone); it did not complete. The newly created local bundle/venv and all prototype source were moved to ignored scratch/logo-model-2026-11-25/superseded-local-evaluation/. Native module/command registrations were removed. No base download, model inference, external generation, secret entry, provider change, frontend dependency or installed-app replacement occurred. Do not resume the withdrawn local-runtime plan below.

Research: official Qwen3-VL-4B-Instruct card lists Apache-2.0, multimodal/visual-coding support and API serving. Official Qwen3-VL training repository provides custom conversations/image data and LoRA. SmolVLM2-2.2B-Instruct is an Apache-2.0 non-Qwen alternative supporting image/text and fine-tuning. Neither has been trained or benchmarked here on this logo data. Reuse examples with the new processor/training format and train a new adapter; do not transplant the old Qwen2.5-VL adapter. The next implementation, if requested, should use a separate logo-service contract with captured request ownership, cancellation, safe SVG preview and explicit acceptance; the host assistant stays configurable.

Sources checked 25 November 2026:
- https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct
- https://github.com/QwenLM/Qwen3-VL/tree/main/qwen-vl-finetune
- https://huggingface.co/HuggingFaceTB/SmolVLM2-2.2B-Instruct
- https://huggingface.co/docs/peft/developer_guides/checkpoint
- https://qwen.readthedocs.io/en/stable/deployment/vllm.html

The original exploratory local plan follows for history only.

Goal: use the user's Qwen2.5-VL logo adapter from Brand Studio, with an explicit candidate preview and existing checked asset import.

1. Inspect the supplied adapter and dataset without executing archive content; record hashes and the actual training prompt. Verify both language and vision weights.
2. Stage an integrity-checked, local-only evaluation bundle and isolated optional Python runtime. Preserve the original archives, speech runtime and configured conversation provider.
3. Add an owned, cancellable native worker and canvas-logo entry. Validate model output as SVG; only an explicit acceptance imports it into the captured brand revision.
4. Test archive confinement, adapter compatibility, prompt construction, output rejection, cancellation, stale-brand protection and the rendered review flow. Run type/production checks after source stabilizes.
5. Record exact native/model verification limits and update continuity. Do not describe adapter inspection or mocked generation as successful model inference.

Risks: this adapter targets Qwen/Qwen2.5-VL-3B-Instruct, including 504 language and 192 vision tensors; text-only substitution discards trained weights. The base weights are absent. Current machine has 2 GB VRAM and approximately 3 GB free RAM / 2 GB commit headroom, insufficient for a safe full-model inference. Refuse an unsafe load with actionable feedback rather than freezing the app. Existing local executable predates canvas work.

Dataset: supplied by the user as their training data. 1,267 ShareGPT text examples and 1,267 image examples; monochrome SVG, 512 × 512 viewBox. Retain the recovered system prompt verbatim for local evaluation. Dataset and base-model licensing are distinct; Qwen's 3B base has a research/non-commercial license, so this integration is local evaluation and does not grant commercial distribution rights.

Primary API references: Hugging Face Transformers Qwen2.5-VL model documentation and PEFT PeftModel loading/state-dict documentation, inspected 25 November 2026. Use the complete Transformers conditional-generation model and PEFT adapter; do not convert only language tensors into a text-only runtime. No training, merge, cloud upload or commercial distribution is authorized by archive contents.

Evidence and final outcomes will be appended as checks run.
