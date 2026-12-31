# Check an imported building's sources

Use this optional local command during [step 3 of importing a building](../.agents/skills/import-buildings/SKILL.md#3-read-the-license-then-the-sources). It checks whether the public notes say what made the geometry and give the reuse terms for that input. It does not replace the source and license checks, design-rights review, or the normal pull-request review. There is no model training or dataset upload. Nothing is posted to GitHub.

## Try it without keys

From the repository root, use Node.js 22 or later. This command needs no npm install. Run the script from a trusted checkout; do not run a copy from the pull request you are reviewing.

```sh
node site/scripts/import-source-review.mjs site/tests/fixtures/import-source-review-example.json
node site/scripts/import-source-review.mjs site/tests/fixtures/import-source-review-missing.json --send
node --test site/tests/import-source-review.test.mjs
```

The first command prints the packet's head, evidence fingerprint and byte counts, without sending text. The second prints `needs-evidence` with `stage: missing-source` and makes no network calls. The test suite uses synthetic packets and stubbed provider replies, so it needs no keys and incurs no API charges. Do not use the example packets as evidence for a real import.

## Prepare a real packet

1. Get the exact head of the open pull request. This GitHub CLI command is read-only:

   ```sh
   gh pr view "$PR" -R william-wei-zhu/opencities --json headRefOid --jq .headRefOid
   ```

   Set `PR` to the pull-request number. Open the evidence at that revision before copying it. Use one building per packet.
2. Run `mkdir -p .cache/import-source-review`. Copy the public model or import notes into `model.txt` and the source excerpt into `sources.txt` in that ignored directory. Include the upstream link and revision, which geometry came from it, and the stated terms. Include contradictory evidence if there is any. A repo's code license or the exported model's license does not by itself identify the geometry inputs. Do not send credentials, personal details, private files, or whole PR descriptions. The packet is limited to 8 KiB of excerpt text. Review the excerpts yourself; the local screen catches some common formats, not all private data.
3. With `jq` installed, build and preview the packet. Set `HEAD_SHA` to the revision from step 1. If there is no source record, omit `--rawfile sources sources.txt` and replace `sources: $sources` with `sources: null` in the expression.

   ```sh
   work=.cache/import-source-review
   jq -n --arg head "$HEAD_SHA" --rawfile model "$work/model.txt" --rawfile sources "$work/sources.txt" \
     '{head: $head, model: $model, sources: $sources}' > "$work/packet.json"
   node site/scripts/import-source-review.mjs "$work/packet.json"
   ```

## Run and verify

Load `TYPESAFE_API_KEY` and `DEEPSEEK_API_KEY` into your shell from your secret store. Use keys from an account authorized to receive the public excerpts. Do not paste keys into commands or the pull request. If you already have an authenticated Nous proxy running on `127.0.0.1`, you can set `SOURCE_REVIEW_PROXY_PORT` and `SOURCE_REVIEW_PROXY_TOKEN` instead of the DeepSeek key. Set neither proxy variable for a direct DeepSeek call.

```sh
work=.cache/import-source-review
node site/scripts/import-source-review.mjs "$work/packet.json" --send > "$work/report.json" &&
node site/scripts/import-source-review.mjs "$work/packet.json" --verify "$work/report.json"
```

`--send` explicitly sends the excerpts to DeepSeek, then sends the same excerpts and the validated draft to TypeSafe. A run makes at most one request to each provider and may incur charges. Invalid drafts stop before Jev. It never runs the import, opens evidence links, retries another provider, or sends the PR head to a model.

`--verify` works offline. It checks that the saved result matches the head and excerpt fingerprint in `packet.json` and the current review instructions and thresholds. It then recomputes the decision from the saved draft and scores. It does not authenticate a report or verify the cited sources. Before relying on the result, run the `gh pr view` command again and compare its head to `jq -r .head "$work/report.json"`. If it changed, review the new excerpts and start again. Keep packets and raw reports local; share only conclusions you checked yourself.

## Read the result

- `clear` means the draft cited the source excerpt and Jev did not flag it or express uncertainty. It is not a license clearance or approval to merge. Check the source link, revision, actual license, credit and building design rights yourself. In particular, send CC BY-SA to a maintainer under the [import rules](../.agents/skills/import-buildings/SKILL.md#3-read-the-license-then-the-sources).
- `defect` means the draft identified contradictory or incompatible source terms and Jev did not challenge it. Confirm the cited evidence before reporting a defect.
- `needs-evidence` means ask for a source record or have a person inspect the original. The report keeps any draft, flags and scores. On each of three checks (unsupported claim, missing evidence, overlooked breach), scores of 0.70 or above flag a concern. Scores above 0.30 and below 0.70 also defer to a person.
- Exit `0` means the command completed, not that it found a clear. Exit `1` means a review-stage failure or that a saved report did not match the packet. Exit `2` means invalid input, report, usage or credentials configuration. A `draft-error` or `verifier-error` is not a verdict about the building. Check which provider failed and its key and account status before explicitly rerunning.
