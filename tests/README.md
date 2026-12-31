# Regression tests

Browser tests that load the real site pages with a fake, in-memory Firebase
(see `helpers/harness.js`), so they never touch the real Firebase project.

Requirements: Node 18+ and Playwright with Chromium (`npm i -g playwright`,
then `npx playwright install chromium`).

Run from the repository root:

```
NODE_PATH=$(npm root -g) node tests/timer-default.test.js
NODE_PATH=$(npm root -g) node tests/streak-sync.test.js
NODE_PATH=$(npm root -g) node tests/play-button-tap.test.js
NODE_PATH=$(npm root -g) node tests/timer-clock-touch.test.js
NODE_PATH=$(npm root -g) node tests/leaderboard-escaping.test.js
NODE_PATH=$(npm root -g) node tests/leaderboard-visibility.test.js
NODE_PATH=$(npm root -g) node tests/account-email.test.js
NODE_PATH=$(npm root -g) node tests/email-confirmation.test.js
NODE_PATH=$(npm root -g) node tests/username-login-private.test.js
NODE_PATH=$(npm root -g) node tests/session-ended.test.js
NODE_PATH=$(npm root -g) node tests/feedback-messages.test.js
NODE_PATH=$(npm root -g) node tests/past-leaderboards-puzzles.test.js
NODE_PATH=$(npm root -g) node tests/leaderboard-replay.test.js
NODE_PATH=$(npm root -g) node tests/archive-baseline.test.js
NODE_PATH=$(npm root -g) node tests/guest-transfer.test.js
NODE_PATH=$(npm root -g) node tests/share-modal.test.js
NODE_PATH=$(npm root -g) node tests/howto-onboarding.test.js
NODE_PATH=$(npm root -g) node tests/menus-and-login.test.js
NODE_PATH=$(npm root -g) node tests/account-formats.test.js
NODE_PATH=$(npm root -g) node tests/past-leaderboards-paging.test.js
NODE_PATH=$(npm root -g) node tests/delete-account.test.js
NODE_PATH=$(npm root -g) node tests/share-modal-navigation.test.js
NODE_PATH=$(npm root -g) node tests/static-pages.test.js
NODE_PATH=$(npm root -g) node tests/post-solve.test.js
```

Each file prints PASS/FAIL per case and exits non-zero if any case fails.

This folder is for the testing repository only; it is not part of
production releases.
