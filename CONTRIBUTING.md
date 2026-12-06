# Contributing to Felzy

## Start here

1. Read [README.md](README.md) for an overview. If you use a coding agent, have it read [AGENTS.md](AGENTS.md) before it starts. For local tools that need explicit context, attach that file to the task.
2. Search [open and closed issues](https://github.com/timstephens24/felzy/issues?q=is%3Aissue) and check open pull requests for overlapping work. Add new details to a matching open issue. If a closed issue still affects the current version, open a new issue and link the earlier report.
3. Create a topic branch from `main` in your fork or checkout. Record what you plan to change on the issue or in a draft PR. Open your pull request against `main`.

## Reporting bugs

For playback issues, include the device and firmware, Felzy version and build, media profile and container, selected audio format, and HDMI setup when relevant. Describe what you expected, what happened, and how to reproduce it. Keep copyrighted test media, access tokens, and private server details out of the report.

## What good contributions look like

* Give each PR one goal. Describe the specific behavior it changes and keep the patch as small as possible while fully fixing the problem.
* Follow the surrounding code style and reuse existing patterns where they fit. Update the docs when user behavior, commands, or paths change.
* Preserve ordinary playback on supported devices. Keep third-party copyright notices, license texts, and source provenance when changing dependencies.

## What to avoid

* Unrelated refactors, formatting, dependency upgrades, and UI changes. Open a separate PR for each independent change.
* Examples or instructions that refer to tools or paths the repository does not provide.
* Duplicating shared agent rules across tool-specific files. Keep [AGENTS.md](AGENTS.md) as the shared guide.

## If you change the structure

Update links, commands, and examples affected by files you add, move, or remove. Check the module map in [AGENTS.md](AGENTS.md#project-structure). For agent instruction changes, check that Claude and Copilot still point to the shared guide.

## Build and test

Use the Gradle wrapper with an installed Android SDK. From the repository root:

```sh
./gradlew :app-android:assembleDebug
```

On Windows PowerShell:

```powershell
.\gradlew.bat :app-android:assembleDebug
```

The debug APK is written under `android/app/build/outputs/apk/debug/`. See [Commands](AGENTS.md#commands) for relevant test and lint tasks.

## Validation checklist

* Review the diff and run `git diff --check`. Confirm that every changed file contributes to the PR's goal.
* Run checks relevant to the change. Test affected playback behavior on the relevant hardware when available. Record what still needs testing.
* Check links, file references, and command examples against the current repository.

## Pull request checklist

* Link the issue and explain what changed and why.
* List the checks you ran and their results, including any playback or device testing still needed.
* Note related PRs, dependencies, or follow-up work. For AI-assisted contributions, identify the tool and model if known and review and verify the resulting code before submitting.
* Use the [PR template](.github/pull_request_template.md) to capture those details.

## Large changes

Open an issue first if a change affects several areas, restructures a module, or changes a shared API. Explain why the wider scope is needed and agree on the approach before starting it.
