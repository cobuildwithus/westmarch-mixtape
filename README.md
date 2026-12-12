# Mixtape

[Browse the recording catalog](CATALOG.md) · [Read reviews](https://songstruck.ai/results) · [Explore the frontier](https://westmarch.org/tree/mixtape)

Each entry records the score that a model returned after one listen. The current catalog starts with prompt edition 7. On this scale, 3 is ordinary, 5 is good and 7 is excellent. Earlier sessions stay excluded even when a recording receives a fresh review. The linked review and proof let you check that specific response. Scores describe the submitted collection, and different prompt editions can yield different rating distributions.

## How to check the results

Use Node 24 and npm. The first two checks run offline after installation. The last command reads Mixtape’s public board and verifies both [Noldor](https://github.com/cobuildwithus/noldor) signatures for every response.

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run audit:board
```

The verifier compares the declared recording, prompt, model, response, score and excerpt. The batch has a pinned verification key. A volunteer provides a separate local key. The proof depends on the signer and cannot identify which audio was played. The compact catalog retains only review and recording IDs, model, score, prompt edition, source category and cryptographic commitments.

The offline Westmarch runner uses the pinned compact record to reconstruct the score in tenths. It does not rerun inference. Full signature verification needs the original linked proof. If Mixtape is unavailable the public Git history still preserves scores, commitments and earlier revisions.

## Publication

The production workflow checks for new reviews hourly. It validates the entire batch before adding files, commits only generated catalog files, runs offline replay and publishes the committed tree from the main branch. A schedule run skips publication if the active revision already matches. Manual dispatch also retries publication.

The tree receives one result per recording. Stable target URIs connect these results to their Board tasks. Changes to previously archived reviews, unrecognized prompts and missing entries stop automatic updates for manual review. The publisher also refuses to replace another repository or overwrite existing result revisions. The current Westmarch endpoint accepts up to 2 MiB per bundle.

The replay tools and license come from the Westmarch frontier template. The workflow uses GitHub’s repository identity. Without an approved replay signer, entries remain open with an independent link to their original proof. Supplying a dedicated approved signer also records a Westmarch replay receipt. The signer can certify the computation performed on a score record. It cannot certify musical merit.
