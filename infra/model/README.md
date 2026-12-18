# Pinned local embedding model (Sprint 3, S2-amendment e5-base/768)

Production embeddings use the local ONNX model `intfloat/multilingual-e5-base`
(768 dimensions). The API and worker share one image; the model and tokenizer
are baked into that image at build time, so runtime never downloads from
Hugging Face.

## Artifact

- Model identity: `intfloat/multilingual-e5-base`, 768 dimensions.
- Artifact repository: pinned in `infra/model/e5-base.lock`
  (`Xenova/multilingual-e5-base` — ONNX export of the same model; confirmed by
  the user).
- Immutable revision (commit SHA): `1ec9243030a27d1a115d5c340572074c125b58b2`.
- Verified file metadata at that revision (Hugging Face API `?blobs=true`):
  - `onnx/model_quantized.onnx` (**selected**): sha256
    `df7a9a29309e3ad491e1783adf8baee710262cc06079c7cbab63c630277fac94`,
    size 278,647,662 bytes; VPS benchmark: image 1912 MiB, peak RSS 642 MB,
    passage p50 305 ms.
  - fp32 `onnx/model.onnx` (historical, not used): sha256
    `84a4d426f7e87a6bf5bf195f0bae2c4a7d15f675b23ca96f42fab8326d7a77aa`,
    size 1,110,059,084 bytes; VPS benchmark: image 3134 MiB, peak RSS 1982 MB,
    passage p50 658 ms.
  - `tokenizer.json`: sha256
    `62c24cdc13d4c9952d63718d6c9fa4c287974249e16b7ade6d5a85e7bbb75626`,
    size 17,082,660 bytes.
- Format selected by the user after VPS measurement: **quantized**
  (`onnx/model_quantized.onnx`); the fp32 option is kept only as history.
  Quality sanity on one pair showed quantized relevant > unrelated; a full
  quality evaluation was not performed.
- Runtime path: `/app/models/multilingual-e5-base`
  (`EMBEDDING_MODEL_PATH`); the local provider finds
  `onnx/model_quantized.onnx` (or the manifest) and `tokenizer.json`.
- Runtime env `EMBEDDING_MODEL_REVISION` must equal `E5_ARTIFACT_REVISION`,
  `EMBEDDING_MODEL_FILE` must equal `E5_MODEL_FILE`
  (`onnx/model_quantized.onnx`), and `EMBEDDING_MODEL_SHA256` must equal
  `E5_MODEL_SHA256` (`df7a9a29...7fac94`). Compose passes
  `EMBEDDING_MODEL_FILE` only to api/worker; the observer service does not get it.
  The app also accepts `manifest.json`'s `file` field as a fallback.
- The build also writes `SHA256SUMS` (all downloaded files), `manifest.json`
  (`model`, `revision`, `sha256`, `dimensions`, `file` = the quantized file;
  used by app readiness) and `artifact.lock` (copy of the public lock metadata).

## One-time pin procedure (operator with network access to Hugging Face)

The repository does not contain the binary artifact. The image build verifies
the model file against `E5_MODEL_SHA256`; a missing/mismatched pin fails the
build.

1. The lock file is already filled for the selected format:
   `E5_ARTIFACT_REVISION=1ec9243030a27d1a115d5c340572074c125b58b2`,
   `E5_MODEL_FILE=onnx/model_quantized.onnx`,
   `E5_MODEL_SHA256=df7a9a29309e3ad491e1783adf8baee710262cc06079c7cbab63c630277fac94`,
   `E5_FILES="config.json tokenizer.json tokenizer_config.json special_tokens_map.json onnx/model_quantized.onnx"`.
   The fp32 option is retained above only as history. The values were verified
   from the HF API and can be re-derived for a future model change by
   downloading files to a temporary directory:

   ```bash
   E5_PRINT_MODEL_SHA_ONLY=1 bash infra/model/fetch-e5-base.sh \
     infra/model/e5-base.lock /tmp/e5-base
   ```

   (The print mode needs `E5_MODEL_FILE`/`E5_FILES` set for the chosen format;
   it prints the SHA-256 of that model file.)
2. On the VPS, set the same value into `EMBEDDING_MODEL_SHA256` and the
   revision into `EMBEDDING_MODEL_REVISION` in `/opt/reels-factory/.env`
   (root-only), with `EMBEDDING_MODEL_PATH=/app/models/multilingual-e5-base`.
   Never put `.env` values into the repository, CI or reports.

The API/worker image build (`infra/Dockerfile.api`) re-downloads the artifact at
the pinned revision, computes the model-file SHA-256, compares it with
`E5_MODEL_SHA256`, and fails the build on any mismatch. The deploy agent runs
`infra/scripts/verify-embedding-model.sh` in the new image before switching,
and the app readiness check loads the model, verifies 768 dimensions and the
checksum/revision (the local provider reads `manifest.json` and
`EMBEDDING_MODEL_SHA256`).

## Why not model files in git

The artifact is ~0.3–1.2 GB depending on the chosen ONNX export/quantization.
Committing it would bloat the repository and the build context. The lock file
plus immutable revision and model checksum gives a deterministic build artifact
without storing binaries in git. Estimate and measure image size / RAM / CPU /
latency on the VPS before acceptance (S2-amendment §5).
