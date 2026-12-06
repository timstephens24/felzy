# AGENTS.md

## Project overview

Felzy is a media client for Plex, Jellyfin, and Emby. The Android app uses Kotlin, Compose, and mpv. Read [README.md](README.md) for the product overview and [CONTRIBUTING.md](CONTRIBUTING.md) for reporting issues and contributing.

This file is the shared guide for coding agents. [CLAUDE.md](CLAUDE.md) imports it and [Copilot's instructions](.github/copilot-instructions.md) point here. Load this file into the task context when your tool does not discover it automatically.

## Working rules

* Start with the task, linked issue, and open PRs. Search open and closed issues before proposing a new one. Coordinate overlapping work in the issue or a draft PR.
* Branch from `main` in a fork or topic branch. Use a separate checkout or worktree when working alongside another task. Check `git status` and preserve changes already in progress.
* State the exact behavior you're changing and how you'll verify it. Make the smallest complete change and reuse existing code where it fits. Keep unrelated refactors, formatting, dependency upgrades, and UI changes in separate PRs.
* Explain why a fix requires a shared component or broader behavior change and get agreement before expanding the scope. Update documentation when the change affects documented behavior or commands.

## Commands

Run these from the repository root using the Gradle wrapper. On Windows PowerShell, replace `./gradlew` with `.\gradlew.bat`. Android tasks require an installed Android SDK. See [Build and test](CONTRIBUTING.md#build-and-test) for setup and APK output.

| Task | Command |
| --- | --- |
| Build the debug Android APK | `./gradlew :app-android:assembleDebug` |
| Run shared or Compose tests | `./gradlew :shared:jvmTest :ui-compose:jvmTest` |
| Run Android app and playback-engine unit tests | `./gradlew :app-android:testDebugUnitTest :mpv-android:testDebugUnitTest` |
| Run Android lint | `./gradlew :app-android:lintDebug` |
| Check shared database migrations | `./gradlew :shared:verifyCommonMainPlezyDatabaseMigration` |
| Check bundled license texts | `./gradlew :shared:licenseTest` |

See the [CI workflow](.github/workflows/ci.yml) for Java versions, platform-specific commands, and the wider validation matrix.

## Project structure

| Path | Responsibility |
| --- | --- |
| `shared/` | Models, settings, server clients, playback policy, and shared tests |
| `shared/i18n/` | Localized strings |
| `ui-compose/` | Shared Android and desktop UI and UI tests |
| `android/app/` | Android app, platform integration, and packaging |
| `android/mpv/` | Android playback engine and native bridge |
| `desktop/` | Desktop application and playback integration |
| `apple/` | Apple platform code |
| `licenses/` | Bundled third-party notices |
| `.github/workflows/` | CI and release automation |

## Code and docs conventions

* Follow the surrounding Kotlin and Compose conventions. Reuse existing settings, server, playback, and UI patterns.
* Put shared behavior in `shared/` and platform-specific code in the platform module that owns it. Keep user-facing text in the existing localization system.
* Preserve ordinary playback and existing behavior outside the requested change. Retain third-party notices, license texts, and source provenance when changing native dependencies.
* Keep documentation practical. Use repository-relative links and commands contributors can run with a normal checkout.

## Testing and validation

* Choose the checks that cover the change and run `git diff --check`. Review the final diff and make sure each changed file supports the stated goal.
* For UI changes, verify the affected layouts and input methods. For playback changes, record the device, Felzy build, media format, and observed behavior when testing on hardware. A compile or unit test alone cannot verify hardware playback.
* Confirm new doc links, paths, and commands against the repo. Report checks that passed, checks that failed, and checks you could not run.

## Pull request guidance

* Open contributor PRs against `main`. Use the [PR template](.github/pull_request_template.md) to link the issue, explain what changed and why, and report verification and AI assistance.
* Record overlap or dependencies early. For a handoff, include the branch or commit, checks run, remaining work, and device testing still needed. If GitHub access is unavailable, ask for the issue or PR context and report what you could check.

## Boundaries

* Agents can edit the files needed for the task, run relevant local checks, and prepare a patch or PR summary. Ask before posting to GitHub or pushing under the contributor's account unless they already authorized the action.
* Maintainers control merges, branch protection, release tags, signing, publishing, and store submissions. Get maintainer approval before changing release workflows or packaging.
* Use only devices, servers, and accounts authorized for the task. Keep signing keys, credentials, private server addresses, personal logs, and internal release procedures outside the repo and PRs. Use debug builds and sanitized test data for contributor checks.
