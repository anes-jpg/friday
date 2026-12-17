# ADR 045: isolated local Qwen2.5-VL logo adapter evaluation

Status: WITHDRAWN — superseded by the user's API-only instruction, 25 November 2026. Retained only as a decision-history record. No local-model integration remains in app source.

The user clarified that inference is remote, then asked for a provider-independent model recommendation. The local pip process was stopped before installation completed; the staged bundle/venv and prototype scripts were moved into ignored scratch/logo-model-2026-11-25/superseded-local-evaluation/. No base weights were downloaded and no model was loaded. Nothing below is the current implementation plan.

The supplied LoRA changes both vision and language layers of Qwen2.5-VL-3B-Instruct. Use the full conditional-generation architecture with PEFT, preserving all 696 adapter tensors. Do not silently change the base, drop the vision adapter, use a remote provider or manufacture fallback artwork.

The optional inference runtime is separate from local speech: Python venv, CPU PyTorch, Transformers, PEFT, Accelerate, Pillow and safetensors. Exact versions and hashes are recorded by the provisioning script. These are optional local model dependencies, not frontend dependencies or changes to the conversation provider. A missing runtime/base or insufficient memory is a visible setup error. No automatic package/model download occurs at app startup or when opening a canvas.

The app embeds the repository-owned Python worker, invokes it without a shell, passes bounded JSON on stdin and receives bounded JSON on stdout. One owned job runs at a time, with deadline/cancellation/process cleanup. Evaluation reads local model weights only, disables remote code and telemetry, and does not train or execute archive Python files. Large weights and user datasets stay outside source/dist. Candidate SVG is parsed/sanitized and rendered as an image; existing artwork changes only through an explicit acceptance and the existing rollback-capable captured-brand asset importer.

The base's research license is retained with local weights. This decision does not authorize commercial redistribution of Qwen weights or infer training-data rights from archive metadata. A commercially licensed compatible base or appropriate permission is a separate release requirement.
